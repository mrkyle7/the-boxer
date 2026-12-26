// Two phones in a room, connected straight to each other over the Wi-Fi they
// share (WebRTC), so a fight between them needn't go to the server and back.
// The server introduces them ('pair', then 'peer' messages passed on). The
// room's host leads: it runs the fight (ahead.js) and sends the other the
// picture of it, tick by tick; the other sends what it presses.
//
// Only addresses on the same network are ever tried, and only those are told
// to the other phone. If it can't be done, or it's slow, the fight runs on the
// server as any other does.
(function () {
  'use strict';

  const QUICK = 40; // ms there and back: more than this and it isn't worth it
  const KEEP = 12; // ticks a happening is repeated for, in case a message is lost

  let send = () => {}; // to the server
  let hear = () => {}; // from the other phone, about the fight
  let changed = () => {};
  let link = null; // { pc, lead, keys, news, timer, trips, heard, up, early }

  const near = (address) => /^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|f[cd][0-9a-f]{2}:|fe80:)/i.test(address) || /\.local$/i.test(address);
  /** The address in a candidate: "candidate:<id> <part> <protocol> <priority> <address> <port> ..." */
  const addressIn = (candidate) => String(candidate || '').split(' ')[4] || '';

  function up(on) {
    if (!link || link.up === on) return;
    link.up = on;
    if (link.lead || !on) send({ t: 'direct', on });
    changed();
  }

  function stop() {
    if (!link) return;
    const { pc, timer } = link;
    clearInterval(timer);
    link = null;
    pc.close();
    changed();
  }

  function trip() {
    if (!link || !link.trips.length) return null;
    return link.trips.slice().sort((a, b) => a - b)[Math.floor(link.trips.length / 2)];
  }

  function say(channel, message) {
    if (!channel || channel.readyState !== 'open' || channel.bufferedAmount > 64000) return;
    try { channel.send(JSON.stringify(message)); } catch { /* it's closing */ }
  }

  function listen(mine, channel) {
    mine[channel.label] = channel;
    channel.onmessage = (e) => {
      if (link !== mine) return;
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      mine.heard = performance.now();
      if (m.ping !== undefined) say(mine.news, { pong: m.ping });
      else if (m.pong !== undefined) {
        mine.trips.push(Math.max(0, Math.round(performance.now() - m.pong)));
        if (mine.trips.length > 9) mine.trips.shift();
      } else hear(m);
    };
    channel.onclose = () => { if (link === mine) up(false); };
  }

  /** The server says who's in the room: another phone to connect to, or not. */
  function pair({ lead, off }) {
    stop();
    if (off || !window.RTCPeerConnection) return;
    const pc = new RTCPeerConnection();
    const mine = link = { pc, lead, keys: null, news: null, trips: [], heard: 0, up: false, early: [], timer: 0 };
    pc.onicecandidate = (e) => {
      if (link === mine && e.candidate && near(addressIn(e.candidate.candidate))) send({ t: 'peer', candidate: e.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => { if (link === mine && pc.connectionState === 'failed') up(false); };
    pc.ondatachannel = (e) => { if (link === mine) listen(mine, e.channel); };
    mine.timer = setInterval(() => {
      const now = performance.now();
      say(mine.news, { ping: now });
      const quick = mine.trips.length >= 4 && trip() <= QUICK && now - mine.heard < 2000;
      if (mine.up ? now - mine.heard > 2000 : quick) up(!mine.up);
    }, 300);
    if (!lead) return;
    listen(mine, pc.createDataChannel('keys'));
    // The next tick's news is better than the last one's again.
    listen(mine, pc.createDataChannel('news', { ordered: false, maxRetransmits: 0 }));
    pc.createOffer().then((offer) => pc.setLocalDescription(offer))
      .then(() => { if (link === mine) introduce(mine); })
      .catch(() => {});
  }

  /** The offer or answer, without the addresses: they go one by one, once looked at. */
  function introduce(mine) {
    const { type, sdp } = mine.pc.localDescription;
    send({ t: 'peer', sdp: { type, sdp: sdp.split('\r\n').filter((line) => !line.startsWith('a=candidate')).join('\r\n') } });
  }

  function signal({ sdp, candidate }) {
    const mine = link;
    if (!mine) return;
    if (candidate) {
      if (!near(addressIn(candidate.candidate))) return;
      if (mine.early) mine.early.push(candidate);
      else mine.pc.addIceCandidate(candidate).catch(() => {});
      return;
    }
    if (!sdp || sdp.type !== (mine.lead ? 'answer' : 'offer')) return;
    mine.pc.setRemoteDescription(sdp).then(async () => {
      mine.early.forEach((c) => mine.pc.addIceCandidate(c).catch(() => {}));
      mine.early = null;
      if (mine.lead) return;
      await mine.pc.setLocalDescription(await mine.pc.createAnswer());
      if (link === mine) introduce(mine);
    }).catch(() => {});
  }

  /**
   * Sends the fight, tick by tick, to the other phone. What's happened
   * (a punch landing, say) goes several times over, as messages can get lost.
   */
  function teller(id) {
    let recent = [];
    return (s, events) => {
      if (events.length) recent.push([s.tick, events]);
      recent = recent.filter(([tick]) => tick > s.tick - KEEP);
      if (link) say(link.news, { id, s, e: recent });
    };
  }
  /** The other end: each picture once and in order, with what's new in it. */
  function hearer(id, show) {
    let shown = -1;
    let happened = -1;
    return (m) => {
      if (m.id !== id || !m.s || !(m.s.tick > shown)) return;
      shown = m.s.tick;
      const fresh = m.e.filter(([tick]) => tick > happened);
      if (fresh.length) happened = fresh[fresh.length - 1][0];
      show(m.s, fresh.flatMap(([, events]) => events));
    };
  }

  window.BoxerPeer = {
    pair,
    signal,
    stop,
    teller,
    hearer,
    /** Whether the two are connected, and quickly enough to fight over. */
    up: () => Boolean(link && link.up),
    /** There and back, in ms. */
    trip,
    /** Something pressed, to the phone running the fight. */
    press(id, msg) { if (link) say(link.keys, { id, press: msg }); },
    listen(on) { ({ send, hear, changed } = on); },
  };
}());
