// Friends in a room, with their phones connected straight to each other over
// the Wi-Fi they share (WebRTC), so a game between them needn't go to the
// server and back. The room's host leads: every other phone connects to the
// host's, which runs the game (ahead.js) and sends the others the picture of
// it, tick by tick; they send what they press. The server introduces them
// ('pair' says who to connect to, then 'peer' messages are passed on), and
// says when everyone's connected ('direct').
//
// Only addresses on the same network are ever tried, and only those are told
// to the other phones. If it can't be done, or it's slow, the game runs on the
// server as any other does.
(function () {
  'use strict';

  const QUICK = 40; // ms there and back: more than this and it isn't worth it
  const KEEP = 12; // ticks a happening is repeated for, in case a message is lost

  let send = () => {}; // to the server
  let changed = () => {}; // everyone's connected, or not any more
  const links = new Map(); // the other phone's id → its link
  let lead = false; // whether this is the host's phone
  let told = false; // whether the server's been told everyone's connected
  let wait = 0; // not before this, after losing somebody
  let slow = false; // this device can't run a game for the others
  let all = false; // the server says everyone's connected
  let game = null; // the one being played this way

  const near = (address) => /^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|f[cd][0-9a-f]{2}:|fe80:)/i.test(address) || /\.local$/i.test(address);
  /** The address in a candidate: "candidate:<id> <part> <protocol> <priority> <address> <port> ..." */
  const addressIn = (candidate) => String(candidate || '').split(' ')[4] || '';

  const middle = (list) => list.slice().sort((a, b) => a - b)[Math.floor(list.length / 2)];
  /** There and back, in ms: the slowest of them. */
  function trip() {
    let most = null;
    for (const { trips } of links.values()) if (trips.length) most = Math.max(most || 0, middle(trips));
    return most;
  }

  /** Tells the server when everyone's connected (the host's phone), or somebody's been lost. */
  function settle() {
    const every = links.size > 0 && [...links.values()].every((l) => l.up);
    if (lead && every && !told && !slow && performance.now() > wait) {
      told = true;
      send({ t: 'direct', on: true, with: [...links.keys()] });
    } else if (told && [...links.values()].some((l) => !l.up && performance.now() - l.down > 1000)) {
      lost(); // (not at once: they may only have left the room, which the server's about to say)
    }
  }
  function lost() {
    told = false;
    send({ t: 'direct', on: false });
  }

  function say(channel, text) {
    if (!channel || channel.readyState !== 'open' || channel.bufferedAmount > 64000) return;
    try { channel.send(text); } catch { /* it's closing */ }
  }

  function setUp(link, on) {
    if (link.up === on) return;
    link.up = on;
    if (!on) link.down = performance.now();
    if (!on && !lead) lost();
    settle();
  }

  function close(link) {
    clearInterval(link.timer);
    links.delete(link.id);
    link.pc.close();
  }

  function listen(link, channel) {
    link[channel.label] = channel;
    channel.onmessage = (e) => {
      if (links.get(link.id) !== link) return;
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      link.heard = performance.now();
      if (m.ping !== undefined) say(link.news, JSON.stringify({ pong: m.ping }));
      else if (m.pong !== undefined) {
        link.trips.push(Math.max(0, Math.round(performance.now() - m.pong)));
        if (link.trips.length > 9) link.trips.shift();
      } else if (game && game.id === m.id) game.hear(m, link.id);
    };
    channel.onclose = () => { if (links.get(link.id) === link) setUp(link, false); };
  }

  function connect(id) {
    const pc = new RTCPeerConnection();
    const link = { id, pc, keys: null, news: null, trips: [], heard: 0, up: false, down: 0, early: [], timer: 0 };
    links.set(id, link);
    const mine = () => links.get(id) === link;
    pc.onicecandidate = (e) => {
      if (mine() && e.candidate && near(addressIn(e.candidate.candidate))) send({ t: 'peer', to: id, candidate: e.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => { if (mine() && pc.connectionState === 'failed') setUp(link, false); };
    pc.ondatachannel = (e) => { if (mine()) listen(link, e.channel); };
    link.timer = setInterval(() => {
      const now = performance.now();
      say(link.news, JSON.stringify({ ping: now }));
      const quick = link.trips.length >= 4 && middle(link.trips) <= QUICK && now - link.heard < 2000;
      if (link.up ? now - link.heard > 2000 : quick) setUp(link, !link.up);
      settle();
    }, 300);
    if (!lead) return;
    listen(link, pc.createDataChannel('keys'));
    // The next tick's news is better than the last one's again.
    listen(link, pc.createDataChannel('news', { ordered: false, maxRetransmits: 0 }));
    pc.createOffer().then((offer) => pc.setLocalDescription(offer))
      .then(() => { if (mine()) introduce(link); })
      .catch(() => {});
  }

  /** The server says whose phones to connect to: the host's, or everyone's if this is the host's. */
  function pair({ lead: leading, to }) {
    const ids = Array.isArray(to) && window.RTCPeerConnection ? to : [];
    if (lead !== !!leading) for (const link of [...links.values()]) close(link);
    lead = !!leading;
    for (const link of [...links.values()]) if (!ids.includes(link.id)) close(link);
    if (ids.some((id) => !links.has(id))) { told = false; wait = 0; }
    for (const id of ids) if (!links.has(id)) connect(id);
    settle();
  }
  function stop() {
    for (const link of [...links.values()]) close(link);
    told = false;
    game = null;
    direct({ on: false });
  }
  function direct({ on }) {
    if (all && !on) wait = performance.now() + 5000;
    all = !!on;
    if (!on) told = false;
    // The host's phone can hear this one, but not the other way about?
    if (on && !lead && [...links.values()].some((l) => performance.now() - l.heard > 2000)) lost();
    changed();
  }

  /** The offer or answer, without the addresses: they go one by one, once looked at. */
  function introduce(link) {
    const { type, sdp } = link.pc.localDescription;
    send({ t: 'peer', to: link.id, sdp: { type, sdp: sdp.split('\r\n').filter((line) => !line.startsWith('a=candidate')).join('\r\n') } });
  }

  function signal({ from, sdp, candidate }) {
    const link = links.get(from);
    if (!link) return;
    if (candidate) {
      if (!near(addressIn(candidate.candidate))) return;
      if (link.early) link.early.push(candidate);
      else link.pc.addIceCandidate(candidate).catch(() => {});
      return;
    }
    if (!sdp || sdp.type !== (lead ? 'answer' : 'offer')) return;
    link.pc.setRemoteDescription(sdp).then(async () => {
      link.early.forEach((c) => link.pc.addIceCandidate(c).catch(() => {}));
      link.early = null;
      if (lead) return;
      await link.pc.setLocalDescription(await link.pc.createAnswer());
      if (links.get(from) === link) introduce(link);
    }).catch(() => {});
  }

  /**
   * Sends the game, tick by tick, to the other phones. What's happened (a
   * punch landing, say) goes several times over, as messages can get lost.
   */
  function teller(id) {
    let recent = [];
    return (s, events) => {
      if (events.length) recent.push([s.tick, events]);
      recent = recent.filter(([tick]) => tick > s.tick - KEEP);
      if (!links.size) return;
      const text = JSON.stringify({ id, s, e: recent });
      for (const link of links.values()) say(link.news, text);
    };
  }
  /** The other end: each picture once and in order, with what's new in it. */
  function hearer(show) {
    let shown = -1;
    let happened = -1;
    return (m) => {
      if (!m.s || !(m.s.tick > shown)) return;
      shown = m.s.tick;
      const fresh = m.e.filter(([tick]) => tick > happened);
      if (fresh.length) happened = fresh[fresh.length - 1][0];
      show(m.s, fresh.flatMap(([, events]) => events));
    };
  }

  /**
   * A game that isn't run by the server, from its 'start' message: run here
   * (playing alone on a TV, or this is the host's phone), or on the host's.
   * Null if the server's running it. Screens call run() every picture and
   * press() for what's pressed; show(state, events) gives them each tick.
   */
  function play({ sim, msg, show: draw, held, waiting }) {
    game = null;
    const options = msg.direct || msg.ahead;
    if (!options || window.BoxerTv) return null;
    const id = options.seed;
    const show = (s, events) => { draw(s, events); window.BoxerCast.state(s, events); };
    if (msg.you !== options.lead) {
      let begun = false;
      const press = (m) => { for (const link of links.values()) say(link.keys, JSON.stringify({ id, press: m })); };
      game = {
        id,
        press,
        hear: hearer((s, events) => {
          // Keys already down when it started: the host's phone may not have been ready to hear.
          if (!begun) press({ t: 'input', ...held });
          begun = true;
          show(s, events);
        }),
        run() {},
        catchUp() {},
        gone() {},
      };
      return game;
    }
    const g = sim.createGame(msg.names, options);
    const bots = (options.bots || []).map((level) => level && window.BoxerBot.createBot(level, g.random));
    const tellOthers = msg.direct ? teller(id) : () => {};
    const ahead = window.BoxerAhead.create({
      sim,
      g,
      tell: send,
      waiting,
      before() { bots.forEach((bot, i) => { if (bot) window.BoxerBot.botTick(g, i, bot); }); },
      show(s, events) { show(s, events); tellOthers(s, events); },
      slow: msg.direct ? () => { slow = true; if (links.size) lost(); } : null,
    });
    const PRESSES = ['input', 'action', 'type'];
    game = {
      id,
      press: (m) => ahead.press(m, msg.you),
      hear(m, from) {
        const seat = (options.ids || []).indexOf(from);
        if (seat >= 0 && m.press && PRESSES.includes(m.press.t)) ahead.press(m.press, seat);
      },
      run: ahead.run,
      catchUp: ahead.catchUp,
      /** Somebody's left: they're out of the game from this tick. */
      gone: (seat) => ahead.press({ t: 'gone' }, seat),
    };
    return game;
  }

  window.BoxerPeer = {
    pair, signal, stop, direct, play, trip,
    /** Whether everyone in the room is connected this way. */
    up: () => all,
    listen(on) { ({ send, changed } = on); },
  };
}());
