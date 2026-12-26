(function () {
  'use strict';

  const G = window.BoxerGame;
  const FX = window.BoxerFx;
  // The canvas is 1000 x 560, except for the ring on a phone: held upright it
  // gets a tall layout so the ring can fill the width, and held sideways a
  // short one so the ring can fill the height (see chooseLayout).
  const WIDE = { w: 1000, h: 560 };
  const TALL = { w: 600, h: 800 };
  const SHORT = { w: 860, h: 600 };
  let W = WIDE.w;
  let H = WIDE.h;
  const FLOOR = 486;

  const $ = (id) => document.getElementById(id);
  const canvas = $('canvas');
  // Swapped for the adventure canvas while it borrows drawFighter (BoxerArt).
  let ctx = canvas.getContext('2d');

  const PALETTE = [
    { glove: '#e03a3e', gloveDark: '#9e1e24', trunks: '#c9262c', trim: '#ffffff', skin: '#e0ac86', skinDark: '#b98262', hair: '#2a1a12', name: '#ff6f73' },
    { glove: '#2f76e8', gloveDark: '#1a4396', trunks: '#2463cc', trim: '#f4c542', skin: '#8d5a3b', skinDark: '#6a4028', hair: '#151010', name: '#79a8ff' },
    { glove: '#2fae5b', gloveDark: '#1b6e38', trunks: '#23914b', trim: '#ffffff', skin: '#c68a5e', skinDark: '#9c6a44', hair: '#3a2414', name: '#6fdc93' },
    { glove: '#f0b429', gloveDark: '#a87a10', trunks: '#d99a17', trim: '#1a1a1a', skin: '#f1c7a0', skinDark: '#c99a74', hair: '#6b3b16', name: '#ffd36a' },
  ];

  // ---- Storage (optional convenience only) ------------------------------------

  function load(key) { try { return localStorage.getItem(key); } catch { return null; } }
  function save(key, value) { try { localStorage.setItem(key, value); } catch { /* ignore */ } }
  // A guest's own random id, kept in this browser: what their saved adventure is under.
  function guestId() {
    let id = load('boxer-guest');
    if (!id || !/^[A-Za-z0-9-]{16,64}$/.test(id)) {
      id = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
      save('boxer-guest', id);
    }
    return id;
  }

  // ---- Screens ---------------------------------------------------------------

  function show(id) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
  }

  // ---- Network ---------------------------------------------------------------

  let ws = null;
  let queue = [];
  let rtt = null;
  let pingId = 0;
  const pings = new Map();
  const params = new URLSearchParams(location.search);
  const TV = window.BoxerCast; // this phone's TV, if it's casting (cast.js)
  const onTv = window.BoxerTv; // this page is the TV (tv.js): it only watches
  let pendingJoin = (params.get('room') || '').toUpperCase().slice(0, 4);

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}`);
    ws.addEventListener('open', () => {
      if (onTv) { onTv.open((msg) => ws.send(JSON.stringify(msg))); return; }
      send({ t: 'hello', name: playerName(), guest: guestId() });
      if (TV.connected()) send({ t: 'tv' });
      queue.forEach(send);
      queue = [];
      if (pendingJoin) {
        $('code').value = pendingJoin;
        send({ t: 'join', code: pendingJoin });
        pendingJoin = '';
      }
    });
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      onMessage(msg);
    });
    ws.addEventListener('close', () => {
      if (onTv) { onTv.close(); setTimeout(connect, 2000); return; }
      TV.playing(false);
      Peer.stop();
      direct = null;
      const inFight = $('fight').classList.contains('active');
      const waiting = $('waiting').classList.contains('active');
      const AV = window.BoxerAdventureView;
      if (AV && AV.active()) {
        AV.showNotice('Lost connection to the server.');
      } else if (inFight || waiting) {
        show('fight');
        showNotice('Lost connection to the server.');
      } else {
        $('lobby-error').textContent = 'Lost connection to the server. Retrying…';
      }
      setTimeout(connect, 2000);
    });
  }

  function send(msg) {
    if (onTv) return;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    else queue.push(msg);
  }

  setInterval(() => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const id = ++pingId;
    pings.set(id, performance.now());
    send({ t: 'ping', id });
  }, 2000);

  // ---- Match state -----------------------------------------------------------

  let me = 0;
  let names = ['', ''];
  /** Whether to call this one "you": not on a TV that several of the players are looking at. */
  const isYou = (i) => i === me && !shared();
  const shared = () => (onTv ? onTv.shared() : TV.shared());
  // 'side' for two fighters, 'ring' (seen from above) for three or four.
  let mode = 'side';
  let scenery = 'ring'; // where this fight is: 'ring' or an adventure setting (venues.js)
  let snap = null;
  let snapAt = 0;
  let display = null;
  let lastPhase = null;
  let roomCode = '';

  // A fight between two phones on the same Wi-Fi (peer.js): the host's phone
  // runs it (ahead.js), and the other watches and presses over their link.
  const Peer = window.BoxerPeer;
  let direct = null; // { id, ahead, hear } during one
  Peer.listen({
    send: (msg) => send(msg),
    hear(m) {
      if (!direct || m.id !== direct.id) return;
      if (direct.hear) direct.hear(m);
      else if (m.press) direct.ahead.press(m.press, 1 - me);
    },
    changed() { $('room-direct').hidden = !Peer.up(); },
  });
  function startDirect(msg) {
    direct = null;
    if (!msg.direct || onTv) return;
    const id = msg.direct.seed;
    if (me !== 0) {
      let begun = false;
      direct = {
        id,
        hear: Peer.hearer(id, (s, events) => {
          // Keys already down when it started: the other phone may not have been ready to hear.
          if (!begun) press({ t: 'input', ...held });
          begun = true;
          onState(s, events);
        }),
      };
      return;
    }
    const tellOther = Peer.teller(id);
    const ahead = window.BoxerAhead.create({
      sim: G,
      g: G.createGame(names, msg.direct),
      tell: (news) => send(news),
      show(s, events) { onState(s, events); tellOther(s, events); },
    });
    direct = { id, ahead };
  }
  /** How long a press takes to get to the fight and back, for the corner of the picture. */
  const delay = () => (direct ? `${Peer.trip() || 0} ms, same WiFi` : `${rtt} ms`);
  /** Something pressed or let go in a fight: to wherever it's being run. */
  function press(msg) {
    if (!direct) send(msg);
    else if (direct.ahead) direct.ahead.press(msg, me);
    else Peer.press(direct.id, msg);
  }

  function onMessage(msg) {
    if (onTv && onTv.message(msg)) return;
    if (msg.t === 'tvKey') { TV.watch(msg.key); return; }
    if (msg.t === 'onTv') { TV.playing(msg.on); return; }
    if (msg.t === 'tvPace') { TV.pace(msg); return; }
    if (msg.t === 'pair') { Peer.pair(msg); return; }
    if (msg.t === 'peer') { Peer.signal(msg); return; }
    // Adventure mode has its own screen (adventure-client.js).
    if (msg.t === 'start' && msg.mode === 'adventure') { snap = null; display = null; showKeyboard(false); }
    const AV = window.BoxerAdventureView;
    if (AV && AV.handle(msg)) return;
    switch (msg.t) {
      case 'waiting': {
        roomCode = msg.code;
        $('waiting-title').textContent = 'Looking for an opponent';
        $('share').hidden = true;
        $('room-players').hidden = true;
        $('room-note').textContent = '';
        $('start').hidden = true;
        $('add-bot').hidden = true;
        $('venue-room').hidden = true;
        show('waiting');
        break;
      }
      case 'room':
        showRoom(msg);
        break;
      case 'start':
        me = msg.you;
        names = msg.names;
        mode = msg.mode === 'ring' ? 'ring' : 'side';
        scenery = VENUE_NAMES.includes(msg.venue) ? msg.venue : 'ring';
        document.body.classList.toggle('ring', mode === 'ring');
        document.body.classList.toggle('flat', mode === 'ring' && scenery !== 'ring');
        roomCode = msg.code;
        pausable = !!msg.pausable;
        $('paused').hidden = true;
        $('fight-pause').hidden = !pausable;
        snap = null;
        display = null;
        lastPhase = null;
        clearEffects();
        held.aim = 'head';
        syncTouch();
        $('result').hidden = true;
        $('notice').hidden = true;
        $('rematch').disabled = false;
        $('rematch-note').textContent = '';
        startDirect(msg);
        show('fight');
        // Keys already down only get sent when they change: say so now.
        if (['left', 'right', 'up', 'down', 'block'].some((k) => held[k])) press({ t: 'input', ...held });
        history.replaceState(null, '', location.pathname);
        break;
      case 'state':
        // (One can still be on its way after you've left, even from an adventure.)
        // (Fought between two phones, only how it ended comes from the server.)
        if (direct && msg.s.phase !== 'matchEnd') break;
        if ($('fight').classList.contains('active') && msg.s.fighters) onState(msg.s, msg.e || []);
        break;
      case 'takeOver': // the two phones have lost each other, so it's the server's fight now
        direct = null;
        press({ t: 'input', ...held });
        break;
      case 'rematchRequested':
        $('rematch-note').textContent = msg.waitingFor && msg.waitingFor.length > 1
          ? `${msg.name} wants a rematch. Waiting for ${listNames(msg.waitingFor)}.`
          : `${msg.name} wants a rematch.`;
        break;
      case 'rematchWaiting':
        $('rematch-note').textContent = `Waiting for ${listNames(msg.waitingFor)}…`;
        break;
      case 'playerLeft':
        if (snap && snap.phase !== 'matchEnd') announce(`${msg.name} left`, 90, '#ffffff', 'The rest fight on');
        else $('rematch-note').textContent = `${msg.name} left the ring.`;
        break;
      case 'opponentLeft':
        direct = null;
        showNotice(names.length > 2
          ? 'Everyone else has left the ring.'
          : `${msg.name || names[1 - me] || 'Your opponent'} left the ring.`);
        break;
      case 'error':
        show('lobby');
        $('lobby-error').textContent = msg.msg;
        break;
      case 'pong': {
        const sent = pings.get(msg.id);
        if (sent) { rtt = Math.round(performance.now() - sent); pings.delete(msg.id); }
        break;
      }
    }
  }

  function listNames(list) {
    if (list.length <= 1) return list.join('');
    return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
  }

  const BOT_LEVELS = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };

  /** A private room before the fight: who's in, and the host's Start button. */
  function showRoom(msg) {
    roomCode = msg.code;
    const hostIndex = msg.hostIndex || 0;
    const bots = msg.bots || [];
    const host = msg.players[hostIndex];
    $('waiting-title').textContent = msg.host ? 'Your ring is ready' : `${host}'s ring`;
    $('share').hidden = false;
    $('room-code').textContent = msg.code;
    $('share-link').value = `${location.origin}${location.pathname}?room=${msg.code}`;
    const list = $('room-players');
    list.textContent = '';
    for (let i = 0; i < msg.max; i++) {
      const li = document.createElement('li');
      if (i < msg.players.length) {
        const dot = document.createElement('span');
        dot.className = 'swatch';
        dot.style.background = PALETTE[i].glove;
        const name = document.createElement('span');
        name.textContent = msg.players[i] + (i === msg.you ? ' (you)' : '');
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = i === hostIndex ? 'Host' : bots[i] ? `Bot · ${BOT_LEVELS[bots[i]]}` : '';
        li.append(dot, name, tag);
        if (bots[i] && msg.host) {
          // The host can take a bot back out.
          const x = document.createElement('button');
          x.className = 'remove-bot';
          x.textContent = '✕';
          x.setAttribute('aria-label', `Remove ${msg.players[i]}`);
          x.addEventListener('click', () => send({ t: 'removeBot', index: i }));
          li.append(x);
        }
      } else {
        li.className = 'empty';
        li.textContent = msg.kind === 'adventure' ? 'Open spot' : 'Open corner';
      }
      list.append(li);
    }
    list.hidden = false;
    const n = msg.players.length;
    const adv = msg.kind === 'adventure';
    $('venue-room').hidden = adv;
    if (!adv) {
      $('venues-room').classList.toggle('locked', !msg.host);
      $('venues-room').querySelectorAll('button').forEach((b) => { b.disabled = !msg.host; });
      setVenueButtons(msg.venue || 'ring', 'venues-room');
    }
    if (msg.kind === 'adventure') {
      $('waiting-title').textContent = msg.versus
        ? (msg.host ? 'Your Rivals adventure is ready' : `${host}'s Rivals adventure`)
        : msg.host ? 'Your adventure is ready' : `${host}'s adventure`;
      const LV = window.BoxerAdventure && window.BoxerAdventure.LEVELS[msg.level || 0];
      const from = LV ? ` Starting at level ${(msg.level || 0) + 1}: ${LV.name}.` : '';
      const rules = msg.versus ? 'You can hit each other as well as the creatures. ' : '';
      $('room-note').textContent = rules + (msg.host
        ? `Send the link to up to three friends to play together. Start when everyone is in.${from}`
        : `${n} in the team. Waiting for ${host} to start.${from}`);
      $('start').textContent = 'Start the adventure';
      $('start').hidden = !msg.host;
      $('start').disabled = false;
      $('add-bot').hidden = true;
      show('waiting');
      return;
    }
    $('start').textContent = 'Start the fight';
    const view = n > 2 ? `${n} fighters: free-for-all in the ring.` : n === 2 ? 'Two fighters: one on one.' : '';
    if (msg.host) {
      $('room-note').textContent = n < 2
        ? 'Send the link to one, two or three friends, or add a bot. Start when everyone is in.'
        : `${view} Start when everyone is in.`;
    } else {
      $('room-note').textContent = `${view} Waiting for ${host} to start.`;
    }
    $('start').hidden = !msg.host;
    $('start').disabled = n < 2;
    $('add-bot').hidden = !msg.host || n >= msg.max;
    show('waiting');
  }

  function onState(s, events) {
    snap = s;
    snapAt = performance.now();
    if (!display) {
      display = s.fighters.map((f) => ({ x: f.x, y: f.y || 0, z: f.z || 0, angle: f.angle || 0, hpTrail: f.hp }));
    }
    for (const e of events) onEvent(e);
    if (s.phase !== lastPhase) {
      if (s.phase === 'countdown') announce(`Round ${s.round}`, 80, '#ffffff');
      if (s.phase === 'matchEnd') {
        $('fight-pause').hidden = true;
        $('paused').hidden = true;
        setTimeout(showResult, 900);
      }
      lastPhase = s.phase;
    }
  }

  function showNotice(text) {
    $('result').hidden = true;
    $('notice-text').textContent = text;
    $('notice').hidden = false;
  }

  function showResult() {
    if (!snap || snap.phase !== 'matchEnd') return;
    const w = snap.winner;
    $('result-title').textContent = w === null ? 'Split decision: draw'
      : isYou(w) ? 'You win' : `${snap.fighters[w].name} wins`;
    const fs = snap.fighters;
    const head = $('stat-head');
    head.textContent = '';
    head.append(document.createElement('th'));
    fs.forEach((f, i) => {
      const th = document.createElement('th');
      th.textContent = f.name + (isYou(i) ? ' (you)' : '');
      th.style.color = PALETTE[i].name;
      head.append(th);
    });
    const acc = (f) => (f.stats.thrown ? `${Math.round((f.stats.landed / f.stats.thrown) * 100)}%` : '–');
    const row = (label, fn) => [label, ...fs.map(fn)];
    const rows = [
      row('Rounds won', (f) => f.roundsWon),
      row('Punches thrown', (f) => f.stats.thrown),
      row('Clean hits', (f) => f.stats.landed),
      row('Accuracy', acc),
      row('Blocked', (f) => f.stats.blocked),
      row('Damage dealt', (f) => f.stats.damage),
    ];
    const body = $('stat-body');
    body.textContent = '';
    for (const r of rows) {
      const tr = document.createElement('tr');
      for (const cell of r) {
        const td = document.createElement('td');
        td.textContent = cell;
        tr.appendChild(td);
      }
      body.appendChild(tr);
    }
    $('result').hidden = false;
  }

  // ---- Effects ---------------------------------------------------------------

  const effects = [];
  const texts = [];
  let banner = null;
  const bursts = [];
  let shake = 0;
  let flash = 0;
  /** Everything passing across the picture, gone: a new match, or it's being shown on a TV instead. */
  function clearEffects() {
    for (const list of [effects, texts, bursts, slams, bolts, rays, slashes, swooshes, warps, bats, hearts]) list.length = 0;
    banner = null;
    shake = 0;
    flash = 0;
  }

  // Hit-stop: a heavy blow holds the picture still for a moment. Only the
  // picture: the fight itself, and what you press, carry on underneath.
  let stopSnap = null;
  let stopUntil = 0;
  function hitStop(ms) {
    const now = performance.now();
    if (FX.calm() || now < stopUntil + 250) return;
    stopSnap = snap;
    stopUntil = now + ms;
  }

  function announce(text, life, color, sub) {
    banner = { text, sub: sub || '', life, max: life, color };
  }

  function targetPos(i, height) {
    const f = snap.fighters[i];
    if (flatScene()) {
      const d = display ? display[i] : f;
      const g = groundOf(d);
      return { x: g.x + facingOf(f, d) * 6 * g.s, y: g.y - ((d.z || 0) + (height === 'body' ? 150 : 222)) * g.s };
    }
    if (mode === 'ring') {
      const d = display ? display[i] : f;
      const p = toScreen(d.x, d.y);
      return { x: p.x, y: p.y - (height === 'body' ? 4 : 12) };
    }
    const x = display ? display[i].x : f.x;
    const z = display ? display[i].z || 0 : 0;
    return { x: x + f.facing * 6, y: FLOOR - z - (height === 'body' ? 150 : 222) };
  }

  function sparks(x, y, color, count, speed) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.4 + Math.random());
      effects.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1, life: 18 + Math.random() * 10, color });
    }
  }

  function floatText(x, y, text, color, size) {
    if (text === '-0') return; // during Edward's secret pause hits do nothing, quietly
    const scale = mode === 'ring' ? 0.7 : 1;
    texts.push({ x, y: y + 24, text: text.toUpperCase(), color, size: Math.round((size || 22) * scale), age: 0, life: 58 });
  }

  /** What a blow looks like: a burst the way it was going, a squashed fighter, and a held picture if it's a big one. */
  function impact(e, attacker, x, y) {
    if (e.type === 'hit' && !e.damage) return;
    const now = performance.now();
    const from = targetPos(attacker, e.height);
    const to = targetPos(e.target, e.height);
    const ring = mode === 'ring';
    const dir = attacker === e.target ? -Math.PI / 2
      : ring && !flatScene() ? Math.atan2(to.y - from.y, to.x - from.x)
        : (to.x >= from.x ? 0 : Math.PI) + (e.height === 'body' ? 0.12 : -0.18) * (to.x >= from.x ? 1 : -1);
    const heavy = e.type === 'guardbreak' || e.move === 'kick' || e.counter || e.damage >= 14;
    const size = (heavy ? 34 : 21) * (ring && !flatScene() ? 0.55 : flatScene() ? 0.8 : 1);
    FX.burst(bursts, x, y, dir, size, e.type === 'guardbreak' ? '#8fc0ff' : e.counter || heavy ? '#ffb52e' : '#ffe27a', now);
    const d = display && display[e.target];
    if (d) FX.squash(d, heavy ? 0.13 : 0.07, now);
    if (heavy && e.height === 'head') {
      shake = Math.max(shake, 9);
      hitStop(e.damage >= 14 || e.counter ? 95 : 65);
    }
    if (!ring && d) pluckRopes(d.x, heavy ? 7 : 2.5);
  }

  function onEvent(e) {
    if (e.type === 'fight') {
      announce('Fight!', 55, '#f4c542');
      sound.bell();
      return;
    }
    if (e.type === 'roundEnd') {
      const ko = snap.fighters.some((f) => f.hp <= 0);
      const who = e.winner === null ? 'Even round' : `${snap.fighters[e.winner].name} takes round ${e.round}`;
      announce(ko ? 'K.O.' : 'Time', 170, ko ? '#ff4a4f' : '#ffffff', who);
      sound.bell();
      return;
    }
    if (e.type === 'matchEnd') return;

    if (e.type === 'left') return;
    if (e.type === 'theme') {
      if (e.theme === 'india') {
        announce('Chak de India!', 90, '#ff9933', 'Dosas incoming');
        sound.raga();
      } else {
        announce('USA! USA!', 90, '#ffffff', 'Hotdogs incoming');
        sound.fanfare();
      }
      flash = Math.max(flash, 0.3);
      return;
    }
    if (e.type === 'hotdogDrop') {
      sound.whoosh();
      return;
    }
    if (e.type === 'hotdogCaught') {
      const p = targetPos(e.target, 'head');
      for (let k = 0; k < 8; k++) {
        hearts.push({ x: p.x + (Math.random() - 0.5) * 60, y: p.y + 10, vy: -1 - Math.random() * 1.5,
          s: 0.6 + Math.random() * 0.6, life: 50 + Math.random() * 20 });
      }
      sparks(p.x, p.y, '#ffd31a', 20, 5);
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 110), (e.kind === 'dosa' ? 'Dosa!' : 'Hotdog!') + (e.heal > 0 ? ` +${e.heal}` : ''), '#ffd31a', 32);
      sound.chomp();
      return;
    }
    if (e.type === 'hotdogSplat') {
      const p = hotdogSpot(e);
      sparks(p.x, p.y, '#d4281d', 22, 6);
      sparks(p.x, p.y, '#ffd31a', 12, 5);
      floatText(p.x, p.y - (mode === 'ring' ? 30 : 60), 'Splat!', '#d4281d', 28);
      sound.block();
      return;
    }
    // Edward's pause is a secret: only Edward hears it start and stop.
    if (e.type === 'edward') {
      if (e.attacker === me) {
        secretPauseUntil = performance.now() + 3000;
        sound.tapeStop();
      }
      return;
    }
    if (e.type === 'unpause') {
      if (e.attacker === me) {
        secretPauseUntil = 0;
        sound.tapeStart();
      }
      return;
    }
    if (e.type === 'fart') {
      const p = targetPos(e.attacker, 'body');
      floatText(p.x, p.y - (mode === 'ring' ? 50 : 120), 'Pfffrrrt!', '#a4c639', 34);
      sound.fart();
      return;
    }
    if (e.type === 'gassed') {
      const p = targetPos(e.target, 'head');
      for (let k = 0; k < 18; k++) {
        const a = Math.random() * Math.PI * 2;
        effects.push({ x: p.x, y: p.y, vx: Math.cos(a) * 2, vy: Math.sin(a) * 2 - 1, life: 30, color: Math.random() < 0.5 ? '#a4c639' : '#6d8a1a' });
      }
      floatText(p.x, p.y - (mode === 'ring' ? 50 : 80), e.already ? 'Phew!' : 'Poisoned!', '#a4c639', 30);
      sound.block();
      return;
    }
    if (e.type === 'poison') {
      const p = targetPos(e.target, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 30 : 50), `Poison -${e.damage}`, '#a4c639', 24);
      sparks(p.x, p.y, '#a4c639', 10, 3);
      return;
    }
    if (e.type === 'cloudGone') return;
    if (e.type === 'water') {
      sound.splash();
      // On a phone: the letter pad comes up by itself, ready to type.
      if (touchScreen.matches && snap.fighters[me] && snap.fighters[me].state !== 'ko') showKeyboard(true);
      return;
    }
    if (e.type === 'boat') {
      const p = targetPos(e.target, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 110), 'Got the boat!', '#c8823c', 32);
      sound.horn();
      return;
    }
    if (e.type === 'swim') {
      const p = targetPos(e.target, 'body');
      for (let k = 0; k < 10; k++) effects.push({ x: p.x + (Math.random() - 0.5) * 50, y: waterLine(p.y), vx: (Math.random() - 0.5) * 3, vy: -3 - Math.random() * 2, life: 20, color: '#bfeaff' });
      return;
    }
    if (e.type === 'sank') {
      const p = targetPos(e.target, 'head');
      for (let k = 0; k < 20; k++) effects.push({ x: p.x + (Math.random() - 0.5) * 30, y: p.y, vx: (Math.random() - 0.5), vy: -1.5 - Math.random() * 2, life: 40, color: '#e6fbff' });
      floatText(p.x, p.y - 60, 'Glug glug!', '#38b6ff', 32);
      sound.splash();
      return;
    }
    if (e.type === 'waterEnd') {
      announce('Drained!', 40, '#ffffff');
      return;
    }
    if (e.type === 'dance') {
      const p = targetPos(e.attacker, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 50 : 80), 'Dance off!', '#ff5fa2', 32);
      sound.disco();
      return;
    }
    if (e.type === 'cartwheel') {
      const p = targetPos(e.attacker, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 50 : 80), 'Cartwheel!', '#ff9a3c', 32);
      sound.whoosh();
      return;
    }
    if (e.type === 'teleport') {
      const ring = mode === 'ring';
      const from = ring ? toScreen(e.from.x, e.from.y) : { x: e.from.x, y: FLOOR - 120 };
      const to = targetPos(e.attacker, 'body');
      sparks(from.x, from.y, '#b388ff', 26, 6);
      sparks(to.x, to.y, '#b388ff', 26, 6);
      sparks(to.x, to.y, '#ffffff', 12, 4);
      warps.push({ x: from.x, y: from.y, life: 20 }, { x: to.x, y: to.y, life: 20 });
      floatText(to.x, to.y - (ring ? 60 : 130), 'Blink!', '#b388ff', 30);
      sound.blink();
      if (display && display[e.attacker]) { display[e.attacker].x = e.to.x; display[e.attacker].y = e.to.y; }
      return;
    }
    if (e.type === 'daddy') {
      const p = targetPos(e.target, 'body');
      sparks(p.x, p.y + (mode === 'ring' ? 0 : 90), '#ffd23f', 24, 6);
      floatText(p.x, p.y - (mode === 'ring' ? 50 : 110), 'Fast shoes!', '#ff5a36', 32);
      sound.whoosh();
      return;
    }
    if (e.type === 'grandpaCharge') {
      const p = targetPos(e.attacker, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 50 : 80), 'Chaaarge!', '#c9a46a', 32);
      sound.whoosh();
      return;
    }
    if (e.type === 'grandpaKick') {
      const p = targetPos(e.attacker, 'body');
      sparks(p.x, p.y + (mode === 'ring' ? 0 : 80), '#c9a46a', 14, 5); // dust off the skid
      return;
    }
    if (e.type === 'grandpa') {
      const p = targetPos(e.target, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 50 : 80), 'Grandpa speed!', '#c9a46a', 30);
      sound.whoosh();
      return;
    }
    if (e.type === 'jay') {
      const p = targetPos(e.target, 'body');
      for (let k = 0; k < 6; k++) bats.push({ x: p.x, y: p.y, a: Math.random() * Math.PI * 2, r: 20, life: 70 + k * 6 });
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 150), 'Vampire!', '#ff2a3a', 34);
      sound.organ();
      return;
    }
    if (e.type === 'mummy') {
      const p = targetPos(e.target, 'body');
      for (let k = 0; k < 10; k++) hearts.push({ x: p.x + (Math.random() - 0.5) * 80, y: p.y, vy: -1 - Math.random() * 1.5, life: 60 + k * 4, s: 0.8 + Math.random() * 0.6 });
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 150), 'Mummy loves you!', '#ff6fb1', 32);
      sound.tinkle();
      return;
    }
    if (e.type === 'cuddle') {
      const p = targetPos(e.target, 'body');
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        hearts.push({ x: p.x + Math.cos(a) * 30, y: p.y + Math.sin(a) * 30, vy: -1.2, life: 50, s: 0.9 });
      }
      const top = targetPos(e.target, 'head');
      floatText(top.x, top.y - (mode === 'ring' ? 60 : 95), 'Cuddle!', '#ff6fb1', 32);
      sound.organ();
      return;
    }
    if (e.type === 'loveSpent') {
      const p = targetPos(e.target, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 70 : 140), 'All cuddled out!', '#ff6fb1', 26);
      return;
    }
    if (e.type === 'cuddleHeal') {
      const p = targetPos(e.target, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 40 : 70), `+${e.heal}`, '#ff6fb1', 26);
      return;
    }
    if (e.type === 'drain') {
      const to = targetPos(e.target, 'head');
      const victim = snap.fighters.findIndex((f, i) => i !== e.target && f.state === 'hitstun');
      if (victim >= 0) bloodStream(targetPos(victim, 'head'), to);
      floatText(to.x, to.y - (mode === 'ring' ? 40 : 70), `+${e.heal}`, '#ff4a5a', 26);
      return;
    }
    if (e.type === 'ludo') {
      const p = targetPos(e.target, 'head');
      sparks(p.x, p.y, '#e6f0ff', 26, 6);
      sparks(p.x, p.y, '#e6b422', 12, 5);
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 110), 'En garde!', '#cfd8e3', 34);
      sound.clang();
      return;
    }
    if (e.type === 'tony') {
      const p = targetPos(e.target, 'head');
      sparks(p.x, p.y, '#f4ead2', 24, 6);
      sparks(p.x, p.y, '#2a2a2a', 14, 5);
      shake = Math.max(shake, 6);
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 110), `${CHESS_NAMES[e.piece]}!`, '#f4ead2', 34);
      sound.slam();
      return;
    }
    if (e.type === 'promote') {
      const p = targetPos(e.target, 'head');
      sparks(p.x, p.y, '#f4c542', 30, 7);
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 110), 'Promoted to Queen!', '#f4c542', 30);
      sound.fanfare();
      return;
    }
    if (e.type === 'bless') {
      const p = targetPos(e.target, 'head');
      sparks(p.x, p.y, '#fff6c9', 10, 4);
      floatText(p.x, p.y - (mode === 'ring' ? 40 : 70), `+${e.heal}`, '#fff6c9', 24);
      return;
    }
    if (e.type === 'leo') {
      const p = targetPos(e.target, 'head');
      sparks(p.x, p.y, '#ffb13b', 30, 7);
      shake = Math.max(shake, 10);
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 110), 'Roar!', '#ffb13b', 38);
      sound.roar();
      return;
    }
    if (e.type === 'daniel') {
      const p = targetPos(e.target, 'body');
      sparks(p.x, p.y, '#b6e24a', 28, 7);
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 150), 'Spiky!', '#b6e24a', 34);
      sound.spikes();
      return;
    }
    if (e.type === 'spiked') {
      if (display && display[e.attacker]) display[e.attacker].spikedAt = performance.now();
      const p = targetPos(e.target, 'head');
      sparks(p.x, p.y, '#ff4a4f', 18, 6);
      sparks(p.x, p.y, '#b6e24a', 10, 5);
      shake = Math.max(shake, 7);
      floatText(p.x, p.y - (mode === 'ring' ? 30 : 50), `Ouch! -${e.damage}`, '#b6e24a', 28);
      sound.hit(0.7);
      return;
    }
    if (e.type === 'blake') {
      const p = targetPos(e.target, 'head');
      sparks(p.x, p.y, '#3fae4a', 26, 6);
      sparks(p.x, p.y, '#ff8a1e', 14, 5);
      shake = Math.max(shake, 8);
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 120), 'Here be dragons!', '#3fae4a', 32);
      sound.roar();
      return;
    }
    if (e.type === 'breathe') {
      sound.whoosh();
      return;
    }
    if (e.type === 'onFire') {
      const p = targetPos(e.target, 'body');
      sparks(p.x, p.y, '#ff8a1e', 24, 6);
      floatText(p.x, p.y - (mode === 'ring' ? 70 : 150), 'On fire!', '#ff8a1e', 32);
      return;
    }
    if (e.type === 'burn') {
      const p = targetPos(e.target, 'head');
      floatText(p.x + 20, p.y - (mode === 'ring' ? 24 : 40), `-${e.damage}`, '#ff8a1e', 18);
      return;
    }
    if (e.type === 'hit' && e.move === 'fire') return; // the fire says it all
    if (e.type === 'lizzie') {
      const p = targetPos(e.attacker, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 110), 'Ruck and roll!', '#7fe07f', 30);
      sound.whoosh();
      return;
    }
    if (e.type === 'shoulderSmash') {
      const p = targetPos(e.target, 'body');
      sparks(p.x, p.y, '#ffffff', 30, 8);
      sparks(p.x, p.y, '#7fe07f', 14, 6);
      shake = Math.max(shake, 18);
      floatText(p.x, p.y - (mode === 'ring' ? 70 : 150), 'SHOULDER SMASH!', '#7fe07f', 34);
      sound.slam();
      return;
    }
    if (e.type === 'smashMiss') {
      const p = targetPos(e.attacker, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 50 : 90), 'Missed!', '#cccccc', 24);
      return;
    }
    if (e.type === 'simon') {
      const p = targetPos(e.target, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 110), 'What a moustache!', '#c98a4a', 30);
      sound.fanfare();
      return;
    }
    if (e.type === 'moustacheKO') {
      const p = targetPos(e.target, 'head');
      sparks(p.x, p.y, '#f4c542', 40, 9);
      shake = Math.max(shake, 20);
      floatText(p.x, p.y - (mode === 'ring' ? 70 : 150), 'MOUSTACHE KO!', '#f4c542', 40);
      sound.slam();
      return;
    }
    if (e.type === 'nap') {
      const p = targetPos(e.target, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 110), 'Sleepy...', '#c9d6ff', 30);
      return;
    }
    if (e.type === 'wake') {
      const p = targetPos(e.target, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 50 : 90), 'Huh? Awake!', '#c9d6ff', 24);
      return;
    }
    if (e.type === 'briony') {
      const p = targetPos(e.attacker, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 110), 'Send in the clown!', '#ff3b5c', 30);
      sound.fanfare();
      return;
    }
    if (e.type === 'pieThrow') {
      sound.whoosh();
      return;
    }
    if (e.type === 'pieHit') {
      const p = targetPos(e.target, 'head');
      const col = PIE_COLOURS[e.flavour] || PIE_COLOURS.raspberry;
      sparks(p.x, p.y, col.fill, 26, 6);
      sparks(p.x, p.y, '#fff8e7', 14, 5);
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 110), e.flavour === 'blueberry' ? 'Blueberry face!' : 'Raspberry face!', col.text, 30);
      sound.splash();
      return;
    }
    if (e.type === 'pieBlocked') {
      const p = targetPos(e.target, 'head');
      const col = PIE_COLOURS[e.flavour] || PIE_COLOURS.raspberry;
      sparks(p.x, p.y, col.fill, 14, 4);
      floatText(p.x, p.y - (mode === 'ring' ? 50 : 90), 'Pie blocked!', '#fff8e7', 24);
      return;
    }
    if (e.type === 'pieMiss') {
      const p = mode === 'ring' ? toScreen(e.x, e.y) : { x: e.x, y: FLOOR - 10 };
      sparks(p.x, p.y, (PIE_COLOURS[e.flavour] || PIE_COLOURS.raspberry).fill, 12, 3);
      return;
    }
    if (e.type === 'clownDrop') {
      const p = targetPos(e.attacker, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 50 : 90), 'Dropped the balls!', '#ffd23f', 24);
      return;
    }
    if (e.type === 'clownBow') {
      const p = targetPos(e.attacker, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 50 : 90), 'Ta-da!', '#ffd23f', 26);
      return;
    }
    if (e.type === 'paul') {
      const p = targetPos(e.attacker, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 110), 'Time for a lullaby...', '#b9a6ff', 28);
      sound.lullaby();
      return;
    }
    if (e.type === 'lullaby') {
      for (const i of e.targets) {
        const p = targetPos(i, 'head');
        floatText(p.x, p.y - (mode === 'ring' ? 60 : 110), 'Fast asleep!', '#c9d6ff', 30);
      }
      return;
    }
    if (e.type === 'pianoStop') {
      const p = targetPos(e.attacker, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 50 : 90), 'Bum note!', '#b9a6ff', 24);
      return;
    }
    if (e.type === 'super') {
      const p = targetPos(e.target, 'head');
      sparks(p.x, p.y, '#ffd23f', 40, 8);
      sparks(p.x, p.y, '#ffffff', 20, 6);
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 110), 'Practically perfect!', '#ffd23f', 28);
      announce('Invincible!', 90, '#ffd23f', `${snap.fighters[e.target].name}, for two rounds`);
      sound.fanfare();
      return;
    }
    if (e.type === 'bear') {
      const p = targetPos(e.attacker, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 110), 'Honey!', '#f5b415', 32);
      sound.whoosh();
      return;
    }
    if (e.type === 'honeyHit') {
      const p = targetPos(e.target, 'body');
      sparks(p.x, p.y, '#f5b415', 26, 6);
      sparks(p.x, p.y, '#ffe08a', 12, 4);
      floatText(p.x, p.y - (mode === 'ring' ? 70 : 150), 'Sticky!', '#f5b415', 34);
      sound.splash();
      return;
    }
    if (e.type === 'honeyMiss') {
      const p = mode === 'ring' ? toScreen(e.x, e.y) : { x: e.x, y: FLOOR - 10 };
      sparks(p.x, p.y, '#f5b415', 12, 3); // splat on the floor
      return;
    }
    if (e.type === 'priya') {
      const p = targetPos(e.attacker, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 110), 'Freeze ray!', '#7ff3ff', 32);
      sound.pew();
      return;
    }
    if (e.type === 'rayFreeze') {
      const p = targetPos(e.target, 'body');
      sparks(p.x, p.y, '#e6fdff', 30, 7);
      sparks(p.x, p.y, '#7ff3ff', 16, 5);
      shake = Math.max(shake, 8);
      floatText(p.x, p.y - (mode === 'ring' ? 70 : 150), 'Frozen!', '#7ff3ff', 34);
      sound.tinkle();
      return;
    }
    if (e.type === 'rayBlocked') {
      const p = targetPos(e.target, 'head');
      sparks(p.x, p.y + 20, '#e6fdff', 22, 6);
      floatText(p.x, p.y - (mode === 'ring' ? 50 : 70), 'Blocked!', '#9cc4ff', 28);
      sound.block();
      return;
    }
    if (e.type === 'rayFizzle') {
      const p = mode === 'ring' ? toScreen(e.x, e.y) : { x: e.x, y: FLOOR - 160 };
      sparks(p.x, p.y, '#e6fdff', 10, 3);
      return;
    }
    if (e.type === 'shree') {
      const p = targetPos(e.attacker, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 110), "Shree's fist!", '#ff6b4a', 32);
      sound.whoosh();
      return;
    }
    if (e.type === 'shreeSlam') {
      const p = fistSpot(e.x, e.y);
      slams.push({ x: e.x, y: e.y, life: SLAM_LIFE });
      shake = Math.max(shake, 18);
      crowdHype = 1;
      sparks(p.x, p.y, '#ff6b4a', 30, 8);
      sound.slam();
      floatText(p.x, p.y - (mode === 'ring' ? 70 : 300), e.hits.length ? 'Bullseye!' : 'Missed!', '#ff6b4a', 30);
      return;
    }
    if (e.type === 'shreeCancel') {
      const p = targetPos(e.attacker, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 50 : 80), 'Lost the fist!', '#cfd6e4', 24);
      return;
    }
    if (e.type === 'shaan') {
      const from = targetPos(e.attacker, 'body');
      const to = targetPos(e.target, 'body');
      rays.push({ x0: from.x, y0: from.y, x1: to.x, y1: to.y, life: 24 });
      sparks(to.x, to.y, '#ff6ad5', 24, 6);
      floatText(to.x, to.y - (mode === 'ring' ? 60 : 140), e.unbig ? 'Back to normal!' : 'Shrunk!', '#ff6ad5', 32);
      sound.shrink();
      return;
    }
    if (e.type === 'parimal') {
      const p = targetPos(e.attacker, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 110), 'Beep beep!', '#ffffff', 34);
      sound.horn();
      return;
    }
    if (e.type === 'carHit') {
      const p = targetPos(e.target, 'body');
      sparks(p.x, p.y, '#ffffff', 26, 9);
      sparks(p.x, p.y, '#ff4a4f', 18, 7);
      shake = Math.max(shake, 20);
      crowdHype = 1;
      floatText(p.x, p.y - (mode === 'ring' ? 80 : 160), 'Crash!', '#ff4a4f', 36);
      sound.slam();
      return;
    }
    if (e.type === 'carStop') {
      const p = targetPos(e.attacker, 'body');
      puff(p.x, p.y, false);
      sound.screech();
      return;
    }
    if (e.type === 'harrison') {
      onSurprise(e);
      return;
    }
    if (e.type === 'hurt') {
      const p = targetPos(e.target, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 24 : 40), `-${e.damage}`, '#ffffff', 30);
      return;
    }
    if (e.type === 'jemini') {
      const p = targetPos(e.target, 'body');
      sparks(p.x, p.y, '#6ff2b6', 30, 7);
      sparks(p.x, p.y, '#ffffff', 14, 5);
      shake = Math.max(shake, 8);
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 150), 'Jemini!', '#6ff2b6', 34);
      sound.grow();
      return;
    }
    if (e.type === 'kyle') {
      const p = targetPos(e.target, 'body');
      puff(p.x, p.y, true);
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 150), e.target === me ? 'Invisible!' : 'Poof!', '#b5ecff', 32);
      sound.poof();
      return;
    }
    if (e.type === 'leapfrog') {
      const p = targetPos(e.attacker, 'head');
      floatText(p.x, p.y - 120, 'Leapfrog!', '#7fe0ff', 30);
      sound.whoosh();
      return;
    }
    if (e.type === 'clinchBreak') {
      const p = targetPos(e.target, 'body');
      sparks(p.x, p.y, '#ffffff', 18, 6);
      shake = Math.max(shake, 10);
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 150), 'Break free!', '#ffd23f', 30);
      sound.slam();
      return;
    }
    if (e.type === 'stuck') {
      // Kyle came back inside someone, and got thrown out of them.
      const p = targetPos(e.target, 'body');
      sparks(p.x, p.y, '#b5ecff', 22, 6);
      shake = Math.max(shake, 8);
      floatText(p.x, p.y - (mode === 'ring' ? 60 : 150), 'Stuck inside!', '#b5ecff', 30);
      sound.slam();
      return;
    }
    if (e.type === 'vault') {
      const p = targetPos(e.attacker, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 50 : 70), 'Luna vault!', PALETTE[e.attacker].name, 30);
      sound.whoosh();
      return;
    }
    if (e.type === 'flip') {
      const p = targetPos(e.attacker, 'head');
      floatText(p.x, p.y - (mode === 'ring' ? 50 : 70), 'Zeffen flip!', PALETTE[e.attacker].name, 30);
      sound.whoosh();
      return;
    }
    if (e.type === 'fistWarn') {
      sound.whoosh();
      return;
    }
    if (e.type === 'fist') {
      const p = fistSpot(e.x, e.y);
      slams.push({ x: e.x, y: e.y, life: SLAM_LIFE });
      shake = Math.max(shake, 18);
      crowdHype = 1;
      sparks(p.x, p.y, '#f4c542', 30, 8);
      sound.slam();
      const up = mode === 'ring' ? 0.6 : 1;
      for (const i of e.hits) {
        const t = targetPos(i, 'head');
        floatText(t.x, t.y - 40 * up, `-${e.damage}`, '#ffffff', 32);
      }
      floatText(p.x, p.y - (mode === 'ring' ? 70 : 300), e.hits.length ? 'Giant fist!' : 'Missed!', '#f4c542', 30);
      return;
    }
    // The ring from above is smaller: labels float closer, and smaller.
    const up = mode === 'ring' ? 0.6 : 1;
    const p = targetPos(e.target, e.height);
    let attacker = e.attacker !== undefined ? e.attacker : 1 - e.target;
    // Knocked out by nobody (sank, poison) in the ring: no "other one" to point at.
    if (!snap.fighters[attacker]) attacker = e.target;
    let hx = p.x;
    if (mode === 'ring') {
      // Sparks on the side the blow came from.
      const a = targetPos(attacker, e.height);
      const d = Math.hypot(a.x - p.x, a.y - p.y) || 1;
      hx = p.x + ((a.x - p.x) / d) * 10;
    } else {
      hx = p.x - snap.fighters[attacker].facing * 18;
    }
    if (e.type === 'hit' || e.type === 'guardbreak') impact(e, attacker, hx, p.y);
    if (e.type === 'hit' && e.move === 'vault') {
      sparks(hx, p.y, '#c8a2ff', 30, 8);
      sparks(hx, p.y, '#ffffff', 12, 5);
      shake = Math.max(shake, 16);
      floatText(p.x, p.y - 40 * up, `-${e.damage}`, '#ffffff', 32);
      floatText(p.x, p.y - 76 * up, 'In the back!', '#c8a2ff', 28);
      sound.slam();
      return;
    }
    if (e.type === 'hit' && e.move === 'flip') {
      sparks(hx, p.y, '#f4c542', 36, 9);
      sparks(hx, p.y, '#ffffff', 16, 6);
      shake = Math.max(shake, 20);
      flash = Math.max(flash, 0.5);
      // The second hit's numbers go beside the first's.
      const sx = e.second ? p.x + 70 * up : p.x;
      floatText(sx, p.y - 40 * up, `-${e.damage}`, '#ffffff', 34);
      floatText(sx, p.y - 76 * up, e.second ? 'x2!' : 'Zeffen!', '#f4c542', 30);
      sound.slam();
      return;
    }
    if (e.type === 'hit' && (e.move === 'dance' || e.move === 'cartwheel')) {
      const dance = e.move === 'dance';
      sparks(hx, p.y, dance ? '#ff5fa2' : '#ff9a3c', 26, 7);
      sparks(hx, p.y, '#ffffff', 10, 5);
      shake = Math.max(shake, 14);
      floatText(p.x, p.y - 40 * up, `-${e.damage}`, '#ffffff', 30);
      floatText(p.x, p.y - 74 * up, dance ? 'Bump!' : 'Wheee!', dance ? '#ff5fa2' : '#ff9a3c', 28);
      sound.slam();
      return;
    }
    if (e.type === 'hit' && e.move === 'punch' && snap.fighters[attacker] && snap.fighters[attacker].sword) {
      // A bright arc where the blade went through.
      swooshes.push({ x: hx, y: p.y, r: mode === 'ring' ? 30 : 70, life: 16, dir: hx < targetPos(attacker, 'head').x ? -1 : 1 });
      sparks(hx, p.y, '#e6f0ff', 16, 6);
      shake = Math.max(shake, 8);
      floatText(p.x, p.y - 40 * up, `-${e.damage}`, '#ffffff', 26);
      floatText(p.x, p.y - 82 * up, 'Slash!', '#cfd8e3', 24);
      sound.clang();
      return;
    }
    if (e.type === 'hit' && snap.fighters[attacker] && snap.fighters[attacker].piece === 'knight' && e.wrongGuard) {
      sparks(hx, p.y, '#f4ead2', 14, 5);
      shake = Math.max(shake, 6);
      floatText(p.x, p.y - 40 * up, `-${e.damage}`, '#ffffff', 24);
      floatText(p.x, p.y - 82 * up, 'Over the guard!', '#f4ead2', 22);
      sound.hit(0.7);
      return;
    }
    if (e.type === 'hit' && snap.fighters[e.target] && snap.fighters[e.target].piece === 'king' && e.damage === 0) {
      sparks(hx, p.y, '#f4c542', 10, 4);
      floatText(p.x, p.y - 60 * up, 'Can\'t take the king!', '#f4c542', 22);
      sound.block();
      return;
    }
    if (e.type === 'hit' && snap.fighters[attacker] && snap.fighters[attacker].lion) {
      slashes.push({ x: hx, y: p.y, len: mode === 'ring' ? 40 : 70, life: 22 });
      sparks(hx, p.y, '#ffb13b', 14, 5);
      shake = Math.max(shake, 7);
      floatText(p.x, p.y - 40 * up, `-${e.damage}`, '#ffffff', 26);
      floatText(p.x, p.y - 82 * up, 'Swipe!', '#ffb13b', 24);
      sound.hit(0.8);
      return;
    }
    if (e.type === 'hit') {
      const heavy = e.move === 'kick';
      sparks(hx, p.y, e.counter ? '#f4c542' : '#ffffff', heavy ? 18 : 9, heavy ? 6 : 4);
      shake = Math.max(shake, (heavy ? 8 : 3) + (e.height === 'head' ? 2 : 0) + (e.counter ? 4 : 0));
      floatText(p.x, p.y - 40 * up, `-${e.damage}`, '#ffffff', heavy ? 28 : 20);
      const label = e.counter ? 'Counter!' : e.wrongGuard ? 'Wrong guard!' : e.height === 'head' ? 'Head!' : 'Tummy!';
      floatText(p.x, p.y - 82 * up, label, e.counter || e.wrongGuard ? '#f4c542' : '#ffffff', 22);
      sound.hit(heavy ? 1 : 0.55);
    } else if (e.type === 'block') {
      sparks(hx, p.y + 14, '#9cc4ff', 6, 3);
      floatText(p.x, p.y - 40 * up, 'Blocked', '#9cc4ff', 18);
      sound.block();
    } else if (e.type === 'guardbreak') {
      sparks(hx, p.y + 10, '#f4c542', 22, 7);
      shake = Math.max(shake, 9);
      floatText(p.x, p.y - 60 * up, 'Guard break!', '#f4c542', 28);
      sound.hit(0.9);
    } else if (e.type === 'ko') {
      shake = 16;
      flash = 1;
      sparks(p.x, p.y, '#ffffff', 34, 9);
    }
  }

  // ---- Sound -----------------------------------------------------------------

  const sound = (() => {
    let ac = null;
    let muted = load('boxer-muted') === '1';
    function ctxOk() {
      if (muted || (TV.showing() && !TV.streaming())) return null; // the TV makes the noise
      if (!ac) {
        try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; }
      }
      if (ac.state === 'suspended') ac.resume();
      return ac;
    }
    function noise(a, dur, freq, gain) {
      const buf = a.createBuffer(1, Math.floor(a.sampleRate * dur), a.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2;
      const src = a.createBufferSource();
      src.buffer = buf;
      const f = a.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = freq;
      const g = a.createGain();
      g.gain.value = gain;
      src.connect(f).connect(g).connect(TV.speaker(a));
      src.start();
    }
    function tone(a, freq, dur, gain, type, endFreq) {
      const o = a.createOscillator();
      const g = a.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, a.currentTime);
      if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, a.currentTime + dur);
      g.gain.setValueAtTime(gain, a.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur);
      o.connect(g).connect(TV.speaker(a));
      o.start();
      o.stop(a.currentTime + dur);
    }
    return {
      unlock() { ctxOk(); },
      /** The audio itself, for sending to a TV (made when it's first asked for). */
      context() {
        if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* none */ } }
        return ac;
      },
      toggle() { muted = !muted; save('boxer-muted', muted ? '1' : '0'); return muted; },
      get muted() { return muted; },
      hit(power) {
        const a = ctxOk(); if (!a) return;
        noise(a, 0.12 + power * 0.08, 900 + power * 900, 0.5 + power * 0.4);
        tone(a, 140, 0.18, 0.5 * power, 'sine', 50);
      },
      block() {
        const a = ctxOk(); if (!a) return;
        noise(a, 0.07, 2400, 0.3);
      },
      // Jemini: a rising arpeggio as they grow.
      grow() {
        const a = ctxOk(); if (!a) return;
        [0, 0.08, 0.16, 0.24].forEach((at, k) => setTimeout(() => tone(a, 330 * 2 ** (k * 4 / 12), 0.22, 0.12, 'square'), at * 1000));
      },
      // Spreadbury: a little bugle fanfare; a chomp for a caught hotdog.
      lullaby() {
        // Brahms, more or less, softly on a sine.
        const a = ctxOk(); if (!a) return;
        [[659, 0], [659, 0.22], [784, 0.44], [659, 0.88], [659, 1.1], [784, 1.32], [659, 1.54], [784, 1.66], [1047, 1.78]].forEach(([fq, at]) =>
          setTimeout(() => tone(a, fq, 0.35, 0.08, 'sine'), at * 1000));
      },
      fanfare() {
        const a = ctxOk(); if (!a) return;
        [[392, 0], [523, 0.15], [659, 0.3], [784, 0.45], [659, 0.65], [784, 0.8]].forEach(([fq, at]) =>
          setTimeout(() => tone(a, fq, at === 0.8 ? 0.5 : 0.16, 0.1, 'square'), at * 1000));
      },
      raga() {
        const a = ctxOk(); if (!a) return;
        // Sa re ga pa dha sa, on a bright pluck.
        [262, 294, 330, 392, 440, 523].forEach((fq, k) => setTimeout(() => tone(a, fq, 0.3, 0.09, 'triangle'), k * 130));
      },
      chomp() {
        const a = ctxOk(); if (!a) return;
        noise(a, 0.08, 1200, 0.4);
        setTimeout(() => noise(a, 0.08, 1000, 0.35), 130);
      },
      // Edward (only Edward hears it): a tape grinding to a halt, and starting up again.
      tapeStop() {
        const a = ctxOk(); if (!a) return;
        tone(a, 520, 0.6, 0.18, 'sawtooth', 40);
      },
      tapeStart() {
        const a = ctxOk(); if (!a) return;
        tone(a, 60, 0.35, 0.15, 'sawtooth', 520);
      },
      // Fart: a low, wobbly raspberry. Water: a splash.
      fart() {
        const a = ctxOk(); if (!a) return;
        tone(a, 110, 0.6, 0.35, 'sawtooth', 55);
        tone(a, 85, 0.55, 0.25, 'square', 50);
        noise(a, 0.5, 300, 0.4);
      },
      splash() {
        const a = ctxOk(); if (!a) return;
        noise(a, 0.6, 2500, 0.6);
      },
      // Louise: a little disco riff. Luna: a sparkly blink.
      disco() {
        const a = ctxOk(); if (!a) return;
        [[392, 0], [392, 0.12], [523, 0.24], [466, 0.36], [392, 0.48]].forEach(([fq, at]) => setTimeout(() => tone(a, fq, 0.1, 0.1, 'square'), at * 1000));
      },
      blink() {
        const a = ctxOk(); if (!a) return;
        tone(a, 1800, 0.25, 0.1, 'sine', 300);
        setTimeout(() => tone(a, 300, 0.2, 0.1, 'sine', 1800), 120);
      },
      // Ludo: a ringing metal 'shiiing'.
      clang() {
        const a = ctxOk(); if (!a) return;
        tone(a, 1900, 0.5, 0.09, 'triangle', 2400);
        tone(a, 2850, 0.4, 0.05, 'sine');
        noise(a, 0.08, 6000, 0.25);
      },
      // Jay: a spooky organ chord. Leo: a roar.
      organ() {
        const a = ctxOk(); if (!a) return;
        [147, 175, 220, 294].forEach((fq) => tone(a, fq, 0.9, 0.06, 'sawtooth'));
      },
      roar() {
        const a = ctxOk(); if (!a) return;
        noise(a, 0.7, 500, 0.7);
        tone(a, 110, 0.7, 0.35, 'sawtooth', 60);
      },
      // Daniel: a metallic 'shing'.
      spikes() {
        const a = ctxOk(); if (!a) return;
        tone(a, 1400, 0.4, 0.1, 'sawtooth', 2600);
        tone(a, 2100, 0.3, 0.06, 'square', 3200);
      },
      // Priya: an icy 'pew'.
      pew() {
        const a = ctxOk(); if (!a) return;
        tone(a, 2200, 0.3, 0.12, 'triangle', 600);
        noise(a, 0.15, 6000, 0.15);
      },
      // Shaan: a falling 'boing'. Parimal: a horn, and a skid at the end.
      shrink() {
        const a = ctxOk(); if (!a) return;
        tone(a, 900, 0.45, 0.14, 'square', 140);
      },
      horn() {
        const a = ctxOk(); if (!a) return;
        [0, 0.22].forEach((at) => setTimeout(() => {
          tone(a, 392, 0.16, 0.12, 'square');
          tone(a, 494, 0.16, 0.08, 'square');
        }, at * 1000));
      },
      screech() {
        const a = ctxOk(); if (!a) return;
        noise(a, 0.35, 3000, 0.25);
      },
      // Harrison's surprises.
      zap() {
        const a = ctxOk(); if (!a) return;
        noise(a, 0.4, 4000, 0.7);
        tone(a, 1600, 0.35, 0.2, 'sawtooth', 80);
      },
      slide() {
        const a = ctxOk(); if (!a) return;
        tone(a, 1000, 0.55, 0.15, 'sine', 160);
      },
      tinkle() {
        const a = ctxOk(); if (!a) return;
        [0, 0.07, 0.14].forEach((at, k) => setTimeout(() => tone(a, 1800 + k * 500, 0.3, 0.07, 'triangle'), at * 1000));
      },
      // Kyle: a soft puff of smoke.
      poof() {
        const a = ctxOk(); if (!a) return;
        noise(a, 0.3, 1400, 0.35);
        tone(a, 520, 0.25, 0.08, 'sine', 180);
      },
      // The giant fist: a rising whistle as its shadow appears, then the thud.
      whoosh() {
        const a = ctxOk(); if (!a) return;
        tone(a, 300, 1, 0.08, 'triangle', 1100);
      },
      slam() {
        const a = ctxOk(); if (!a) return;
        noise(a, 0.35, 500, 0.9);
        tone(a, 90, 0.5, 0.8, 'sine', 30);
      },
      bell() {
        const a = ctxOk(); if (!a) return;
        [1, 2.76, 5.4].forEach((m, i) => tone(a, 820 * m, 1.4 - i * 0.3, 0.12 / (i + 1)));
      },
    };
  })();

  // ---- Input -----------------------------------------------------------------

  const held = { left: false, right: false, up: false, down: false, block: false, aim: 'head' };
  // Up and down only do anything in the ring, but are harmless one on one.
  const KEY_HOLD = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', KeyC: 'block' };
  const KEY_ACT = { KeyA: 'punch', KeyB: 'kick' };
  // Aim sticks until changed, so D/E can be tapped before or held during a move.
  const KEY_AIM = { KeyD: 'head', KeyE: 'body' };

  function fighting() { return $('fight').classList.contains('active') && snap; }

  function setHold(key, value) {
    if (held[key] === value) return;
    held[key] = value;
    press({ t: 'input', ...held });
    syncTouch();
  }

  function syncTouch() {
    document.querySelectorAll('#touch [data-aim]').forEach((b) => b.classList.toggle('on', b.dataset.aim === held.aim));
  }

  // The cheat codes. The server checks the letters (a hit wipes them, and
  // everyone sees them going in). Typing one can press E (aim tummy) on the
  // way, so the aim goes back to what it was before the first letter; and the
  // letter that finishes it (the A in kalya) doesn't also punch.
  const typed = [];
  const CODES = Object.keys(G.CODES);
  const CODE_MAX = Math.max(...CODES.map((c) => c.length));
  /**
   * Sends the letter. 'done' if it finished a code, 'typing' if it's part of
   * one going in (so the M in jemini doesn't mute the sound), else false.
   */
  function checkCheat(e) {
    if (e.repeat || !/^[a-z]$/i.test(e.key)) return false;
    press({ t: 'type', k: e.key.toLowerCase() });
    typed.push({ key: e.key.toLowerCase(), aim: held.aim });
    if (typed.length > CODE_MAX) typed.shift();
    const word = typed.map((k) => k.key).join('');
    const code = CODES.find((c) => word.endsWith(c));
    if (code) {
      setHold('aim', typed[typed.length - code.length].aim);
      typed.length = 0;
      return 'done';
    }
    const partway = CODES.some((c) => {
      for (let n = Math.min(c.length - 1, word.length); n >= 2; n--) if (word.endsWith(c.slice(0, n))) return true;
      return false;
    });
    return partway ? 'typing' : false;
  }

  window.addEventListener('keydown', (e) => {
    if (!fighting() || e.target.tagName === 'INPUT') return;
    sound.unlock();
    const cheating = checkCheat(e);
    if (cheating === 'done') { e.preventDefault(); return; }
    // Partway through a code (the A in harrison), letters don't attack.
    if (cheating === 'typing' && KEY_ACT[e.code]) { e.preventDefault(); return; }
    if (e.code === 'KeyM') { if (!cheating) sound.toggle(); return; }
    if (KEY_HOLD[e.code]) { setHold(KEY_HOLD[e.code], true); e.preventDefault(); }
    if (KEY_AIM[e.code]) { setHold('aim', KEY_AIM[e.code]); e.preventDefault(); }
    if (KEY_ACT[e.code]) {
      e.preventDefault();
      if (!e.repeat) press({ t: 'action', a: KEY_ACT[e.code] });
    }
    // Space: jump (one on one: over a car, say).
    if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat && (mode !== 'ring' || scenery !== 'ring')) press({ t: 'action', a: 'jump' });
    }
  });
  window.addEventListener('keyup', (e) => {
    if (KEY_HOLD[e.code]) setHold(KEY_HOLD[e.code], false);
  });
  window.addEventListener('blur', () => ['left', 'right', 'up', 'down', 'block'].forEach((k) => setHold(k, false)));

  // ---- Cheat-code keyboard (phones) ----------------------------------------------
  // A letter pad over the bottom of the ring, opened with the ⌨ button. Each
  // tap sends one letter, the same as typing it on a keyboard (but never
  // punches or kicks: these are only letters).
  const kb = $('kb');
  ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'].forEach((row, r) => {
    const div = document.createElement('div');
    div.className = 'kb-row';
    for (const k of row) {
      const b = document.createElement('button');
      b.textContent = k.toUpperCase();
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        sound.unlock();
        press({ t: 'type', k });
        b.classList.add('hit');
        setTimeout(() => b.classList.remove('hit'), 120);
      });
      div.appendChild(b);
    }
    if (r === 2) {
      const close = document.createElement('button');
      close.className = 'kb-close';
      close.textContent = '✕';
      close.setAttribute('aria-label', 'Hide keyboard');
      close.addEventListener('pointerdown', (e) => { e.preventDefault(); showKeyboard(false); });
      div.appendChild(close);
    }
    kb.appendChild(div);
  });
  function showKeyboard(on) {
    kb.hidden = !on;
    $('kb-toggle').classList.toggle('on', on);
  }
  $('kb-toggle').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    sound.unlock();
    showKeyboard(kb.hidden);
  });

  document.querySelectorAll('#touch button:not(#kb-toggle)').forEach((btn) => {
    const hold = btn.dataset.hold;
    const act = btn.dataset.act;
    const aim = btn.dataset.aim;
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      sound.unlock();
      if (aim) { setHold('aim', aim); return; }
      btn.classList.add('on');
      if (hold) setHold(hold, true);
      if (act) press({ t: 'action', a: act });
    });
    const release = () => {
      if (aim) return;
      btn.classList.remove('on');
      if (hold) setHold(hold, false);
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('pointerleave', release);
  });

  // ---- Lobby wiring ----------------------------------------------------------

  function playerName() {
    const v = $('name').value.trim();
    return v || 'Boxer';
  }

  $('name').value = load('boxer-name') || '';

  // Signed in to Cheetah Moon: fight under that name. Otherwise offer to.
  if (!onTv) fetch('/api/me').then((r) => r.json()).then((me) => {
    if (me.version) document.getElementById('version').textContent = `v${me.version}`;
    const account = $('account');
    account.textContent = '';
    if (me.signedIn) {
      $('name').value = me.name;
      $('name-field').hidden = true;
      const b = document.createElement('strong');
      b.textContent = me.name;
      account.append('Fighting as ', b);
      window.LeaderAlerts.start();
      window.LeaderAlerts.button($('beaten'));
    } else {
      const a = document.createElement('a');
      a.href = `${me.loginUrl}?next=${encodeURIComponent(location.href)}`;
      a.textContent = 'Sign in';
      account.append(a, ' to fight under your Cheetah Moon name.');
    }
  }).catch(() => {});
  $('name').addEventListener('change', () => {
    save('boxer-name', $('name').value.trim());
    send({ t: 'hello', name: playerName(), guest: guestId() });
  });
  if (pendingJoin) $('code').value = pendingJoin;

  function beforeMatchmaking() {
    sound.unlock();
    $('lobby-error').textContent = '';
    save('boxer-name', $('name').value.trim());
    send({ t: 'hello', name: playerName(), guest: guestId() });
  }

  // Where the fight happens: the plain ring or an adventure setting. Picked in
  // the lobby; in a private room the host can change it while waiting.
  const VENUE_NAMES = ['ring', 'meadow', 'forest', 'snow', 'volcano'];
  let venue = 'ring';
  /** Lights up one group of venue buttons: the lobby's ('venues') or a room's ('venues-room'). */
  function setVenueButtons(v, id = 'venues') {
    $(id).querySelectorAll('[data-venue]').forEach((b) => {
      const on = b.dataset.venue === v;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
  }
  const savedVenue = load('boxer-venue');
  if (VENUE_NAMES.includes(savedVenue)) venue = savedVenue;
  setVenueButtons(venue);
  $('venues').addEventListener('click', (e) => {
    const b = e.target.closest('[data-venue]');
    if (!b) return;
    venue = b.dataset.venue;
    save('boxer-venue', venue);
    setVenueButtons(venue);
  });
  $('venues-room').addEventListener('click', (e) => {
    const b = e.target.closest('[data-venue]');
    if (!b) return;
    send({ t: 'venue', venue: b.dataset.venue });
  });

  $('quick').addEventListener('click', () => { beforeMatchmaking(); send({ t: 'quick' }); });
  $('create').addEventListener('click', () => { beforeMatchmaking(); send({ t: 'create', venue }); });
  $('start').addEventListener('click', () => { sound.unlock(); send({ t: 'start' }); });
  document.querySelectorAll('[data-bot]').forEach((b) => b.addEventListener('click', () => {
    beforeMatchmaking();
    send({ t: 'bot', level: b.dataset.bot, venue });
  }));
  document.querySelectorAll('[data-add-bot]').forEach((b) => b.addEventListener('click', () => {
    send({ t: 'addBot', level: b.dataset.addBot });
  }));
  // The level to start on, picked in the lobby (adventure-client.js).
  const advLevel = () => Number((document.querySelector('[data-adv-level].on') || { dataset: {} }).dataset.advLevel) || 0;
  $('adventure-solo').addEventListener('click', () => { beforeMatchmaking(); send({ t: 'adventure', solo: true, level: advLevel(), ahead: TV.connected() }); });
  $('adventure-team').addEventListener('click', () => { beforeMatchmaking(); send({ t: 'adventure', level: advLevel() }); });
  $('adventure-versus').addEventListener('click', () => { beforeMatchmaking(); send({ t: 'adventure', versus: true, level: advLevel() }); });
  $('join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    beforeMatchmaking();
    const code = $('code').value.trim().toUpperCase();
    if (code.length !== 4) { $('lobby-error').textContent = 'Room codes are 4 characters.'; return; }
    send({ t: 'join', code });
  });
  $('cancel').addEventListener('click', () => { send({ t: 'leave' }); show('lobby'); });
  $('copy').addEventListener('click', async () => {
    const link = $('share-link').value;
    try {
      await navigator.clipboard.writeText(link);
      $('copy').textContent = 'Copied';
    } catch {
      $('share-link').select();
      $('copy').textContent = 'Press Ctrl+C';
    }
    setTimeout(() => { $('copy').textContent = 'Copy link'; }, 1600);
  });
  $('rematch').addEventListener('click', () => {
    send({ t: 'rematch' });
    $('rematch').disabled = true;
    $('rematch-note').textContent = names.length > 2 ? 'Waiting for the others…' : `Waiting for ${names[1 - me]}…`;
  });
  const toLobby = () => {
    showKeyboard(false);
    direct = null;
    send({ t: 'leave' });
    snap = null;
    $('result').hidden = true;
    $('notice').hidden = true;
    show('lobby');
  };
  $('leave').addEventListener('click', toLobby);
  $('notice-ok').addEventListener('click', toLobby);

  // ---- Pause (one person against bots) and break reminders ------------------
  // cheetahmoongames.com/break.js asks every live game to hold its break
  // reminder during a fight (busy) and to pause when one shows. A fight against
  // bots pauses; a fight with other people can't, so the reminder waits for the
  // bell (or break.js's own cap).

  let pausable = false; // this fight: only you against bots
  const matchOn = () => $('fight').classList.contains('active') && !!snap && snap.phase !== 'matchEnd' && $('notice').hidden;
  function pauseFight() {
    if (!pausable || !matchOn() || !$('paused').hidden) return;
    for (const k of ['left', 'right', 'up', 'down', 'block']) if (held[k]) setHold(k, false);
    send({ t: 'pause', on: true });
    $('paused').hidden = false;
    $('paused-back').focus();
  }
  function resumeFight() {
    if ($('paused').hidden) return;
    $('paused').hidden = true;
    send({ t: 'pause', on: false });
  }
  $('fight-pause').addEventListener('click', () => ($('paused').hidden ? pauseFight() : resumeFight()));
  $('paused-back').addEventListener('click', resumeFight);
  $('paused-leave').addEventListener('click', () => { $('paused').hidden = true; toLobby(); });
  window.addEventListener('cheetahmoon:pause', pauseFight);

  function breaksBusy(on) {
    const b = window.CheetahMoon && window.CheetahMoon.breaks;
    if (b && typeof b.busy === 'function') b.busy(on);
  }
  setInterval(() => {
    const adventuring = typeof window.BoxerAdventurePlaying === 'function' && window.BoxerAdventurePlaying();
    breaksBusy((matchOn() && $('paused').hidden) || adventuring);
  }, 1000);

  // ---- Poses -----------------------------------------------------------------
  // Local frame: origin between the feet, +x toward the opponent, -y up.

  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const easeOut = (t) => 1 - (1 - t) * (1 - t);

  function attackProgress(f, t) {
    const m = G.MOVES[f.move];
    if (t < m.startup) return { phase: 'startup', p: t / m.startup };
    if (t < m.startup + m.active) return { phase: 'active', p: 1 };
    return { phase: 'recovery', p: 1 - clamp01((t - m.startup - m.active) / m.recovery) };
  }

  function pose(f, t, reach, kickReach, clock) {
    const bob = Math.sin(clock * 5 + f.x * 0.01) * 3;
    const P = {
      crouch: 4 + bob, lean: 0, headX: 4, headY: 0, stepX: 0,
      front: { x: 42, y: -212 }, back: { x: 24, y: -200 },
      kick: null, stride: 0, fall: 0, wobble: 0,
    };
    const low = f.aim === 'body';
    switch (f.state) {
      case 'walk':
        P.stride = Math.sin(clock * 14) * 9;
        break;
      case 'block':
      case 'blockstun': {
        const shove = f.state === 'blockstun' ? 1 : 0;
        if (low) {
          P.front = { x: 36 - shove * 6, y: -158 };
          P.back = { x: 30 - shove * 6, y: -144 };
          P.crouch = 16 + shove * 2;
          P.lean = 4 - shove * 8;
        } else {
          P.front = { x: 34 - shove * 6, y: -226 };
          P.back = { x: 30 - shove * 4, y: -208 };
          P.crouch = 12 + shove * 2;
          P.lean = -4 - shove * 6;
          P.headX = -shove * 4;
        }
        break;
      }
      case 'attack': {
        const { phase, p } = attackProgress(f, t);
        const e = phase === 'startup' ? easeOut(p) : p;
        if (f.move === 'jump') {
          jumpPose(P, t);
        } else if (f.move === 'fart') {
          // Turned round, bent over, bottom out at them.
          const e2 = phase === 'startup' ? clamp01(t / 10) : 1;
          P.lean = 26 * e2;
          P.crouch = 10 + 12 * e2;
          P.headY = 6 * e2;
          P.front = { x: 50, y: -150 };
          P.back = { x: 40, y: -140 };
        } else if (f.move === 'dance') {
          dancePose(P, t, phase, clock);
        } else if (f.move === 'cartwheel') {
          cartwheelPose(P, t, phase);
        } else if (f.move === 'flip' || f.move === 'vault') {
          flipPose(P, t, phase, p, kickReach, f.move);
        } else if (f.move === 'fire') {
          P.lean = e * 14;
          P.headX += e * 10;
        } else if (f.move === 'punch') {
          P.front = { x: lerp(42, reach, e), y: lerp(-212, low ? -150 : -214, e) };
          P.lean = e * (low ? 12 : 8);
          if (low) P.crouch += e * 14;
        } else {
          // Kick: chamber the knee, snap the front foot out, bring it back.
          const footY = low ? -128 : -204;
          const chamber = { x: 34, y: low ? -96 : -140 };
          let foot;
          if (phase === 'startup' && p < 0.6) {
            const c = p / 0.6;
            foot = { x: lerp(26, chamber.x, c), y: lerp(0, chamber.y, c) };
          } else if (phase === 'startup') {
            const c = (p - 0.6) / 0.4;
            foot = { x: lerp(chamber.x, kickReach, c), y: lerp(chamber.y, footY, c) };
          } else {
            foot = { x: lerp(26, kickReach, p), y: lerp(0, footY, p) };
          }
          P.kick = foot;
          const k = clamp01(-foot.y / 140);
          P.lean = -k * (low ? 12 : 22);
          P.stepX = k * 22;
          P.crouch = 2 - k * 4;
          P.front = { x: 34, y: -206 };
          P.back = { x: 14, y: -196 };
        }
        break;
      }
      case 'hitstun': {
        const k = 1 - clamp01(t / 18);
        if (f.hitHeight === 'body') {
          P.lean = 16 * k;
          P.crouch = 4 + 22 * k;
          P.headX = 10 * k;
          P.headY = 10 * k;
          P.front = { x: 30, y: -150 };
          P.back = { x: 18, y: -140 };
        } else {
          P.lean = -22 * k;
          P.headX = 4 - 16 * k;
          P.headY = 6 * k;
          P.front = { x: 30, y: -196 };
          P.back = { x: 14, y: -186 };
        }
        break;
      }
      case 'guardbreak':
        P.front = { x: 34, y: -128 };
        P.back = { x: 20, y: -120 };
        P.lean = -10;
        P.wobble = Math.sin(t * 0.35) * 0.08;
        P.headY = 4;
        break;
      case 'ko':
        P.fall = easeOut(clamp01(t / 26));
        P.front = { x: 30, y: -150 };
        P.back = { x: -10, y: -150 };
        P.lean = -12;
        break;
    }
    if (f.slip) {
      // Feet out from under them, flat on their back, then back up.
      const down = G.BANANA_TICKS - f.slip;
      P.fall = easeOut(clamp01(down / 10)) * clamp01(f.slip / 14);
      P.front = { x: 30, y: -180 };
      P.back = { x: -10, y: -170 };
      P.lean = -18;
      P.kick = { x: 60, y: -90 * P.fall };
    }
    return P;
  }

  /**
   * The Zeffen flip, side on: crouch, spring up into a tuck and turn right
   * over, then come down with an axe kick.
   */
  function flipPose(P, t, phase, p, kickReach, move) {
    const m = G.MOVES[move];
    if (phase === 'startup' && t < G.FLIP_CROUCH) {
      const c = t / G.FLIP_CROUCH;
      P.crouch = 4 + 34 * c;
      P.front = { x: 30, y: -160 };
      P.back = { x: 20, y: -150 };
      return;
    }
    if (phase === 'startup') {
      const q = (t - G.FLIP_CROUCH) / (m.startup - G.FLIP_CROUCH);
      P.spin = q * Math.PI * 2;
      // The vault goes right over their head.
      P.lift = Math.sin(q * Math.PI) * (move === 'vault' ? 250 : 170);
      P.crouch = 40;
      P.front = { x: 40, y: -110 };
      P.back = { x: 30, y: -104 };
      P.kick = { x: 44, y: -70 }; // knees tucked up
      return;
    }
    // Landing: the heel comes down on them.
    P.kick = { x: kickReach * 0.85, y: lerp(-40, -150, p) };
    P.lean = -14 * p;
    P.crouch = 18 * p;
    P.front = { x: 34, y: -200 };
    P.back = { x: 14, y: -190 };
  }

  /**
   * Louise's dance: a shimmy with the arms up, a twirl, and a hip-bump to
   * finish (that's the hit).
   */
  function dancePose(P, t, phase, clock) {
    const m = G.MOVES.dance;
    if (phase === 'startup') {
      const q = t / m.startup;
      const beat = Math.sin(t * 0.55);
      P.lean = beat * 12;
      P.crouch = 6 + Math.abs(beat) * 12;
      P.stride = beat * 14;
      P.front = { x: 22 + beat * 10, y: -262 + Math.abs(beat) * 18 };
      P.back = { x: 2 - beat * 10, y: -258 - Math.abs(beat) * 14 };
      if (q > 0.45 && q < 0.85) P.twirl = Math.cos(((q - 0.45) / 0.4) * Math.PI * 4);
      return;
    }
    // The bump: hips out at them, arms flung up.
    P.stepX = 26;
    P.lean = -14;
    P.front = { x: 10, y: -270 };
    P.back = { x: -10, y: -266 };
  }

  /** Tamzin's cartwheel: over and over, arms and legs out like a star. */
  function cartwheelPose(P, t, phase) {
    const m = G.MOVES.cartwheel;
    if (phase === 'startup' && t >= G.FLIP_CROUCH) {
      const q = (t - G.FLIP_CROUCH) / (m.startup - G.FLIP_CROUCH);
      P.spin = q * Math.PI * 4; // twice over
      P.lift = Math.abs(Math.sin(q * Math.PI * 2)) * 40;
      P.front = { x: 40, y: -250 };
      P.back = { x: -30, y: -250 };
      P.kick = { x: 60, y: -10 };
      P.stride = -30;
      return;
    }
    if (phase !== 'startup') {
      // Landing feet first into them.
      P.kick = { x: 120, y: -110 };
      P.lean = -16;
      P.front = { x: 34, y: -200 };
      P.back = { x: 14, y: -190 };
    }
  }

  /** A jump: crouch, up with the knees tucked, down again. */
  function jumpPose(P, t) {
    const m = G.MOVES.jump;
    if (t < G.JUMP_CROUCH) {
      P.crouch = 4 + 26 * (t / G.JUMP_CROUCH);
      return;
    }
    const q = clamp01((t - G.JUMP_CROUCH) / (m.startup - G.JUMP_CROUCH));
    P.spin = 0;
    // With ledges, the height is real (the fighter's z), not part of the pose.
    P.lift = snap && snap.fighters && snap.fighters[0].z !== undefined ? 0 : Math.sin(q * Math.PI) * 150;
    P.crouch = 24;
    P.front = { x: 40, y: -200 };
    P.back = { x: 26, y: -192 };
    P.kick = { x: 40, y: -60 }; // knees up
  }

  function limb(sx, sy, gx, gy, len, bendDown) {
    // Two-bone IK: returns the elbow/knee joint.
    const dx = gx - sx;
    const dy = gy - sy;
    const d = Math.min(Math.hypot(dx, dy), len * 2 - 0.5);
    const a = Math.atan2(dy, dx);
    const off = Math.acos(clamp01(d / (len * 2)));
    const ang = a + (bendDown ? off : -off);
    return { x: sx + Math.cos(ang) * len, y: sy + Math.sin(ang) * len };
  }

  function drawFighter(i, f, x, t, clock, opponentX, echo) {
    // f.gold: golden gloves (adventure mode).
    const c = f.gold ? { ...PALETTE[i], glove: '#ffd23f', gloveDark: '#c9971a' } : PALETTE[i];
    const dist = Math.abs(opponentX - x);
    const reach = Math.max(60, Math.min(140, dist - 36));
    const kickReach = Math.max(70, Math.min(170, dist - 40));
    const P = pose(f, t, reach, kickReach, clock);
    const hurt = f.state === 'hitstun' && t < 5;
    // Going over in the vault turns them round halfway: keep the somersault
    // turning the same way it started.
    const d = display[i];
    if (f.move === 'vault' && f.state === 'attack') {
      if (d.vaultFacing === undefined) d.vaultFacing = f.facing;
      if (P.spin !== undefined && f.facing !== d.vaultFacing) P.spin = -P.spin;
    } else {
      d.vaultFacing = undefined;
    }

    ctx.save();
    const z = d.z || 0;
    ctx.translate(x, FLOOR - z);
    const size = d.size || 1;
    // Squashed by a blow or a landing, and leaning into a punch or a kick.
    const throwing = f.state === 'attack' && (f.move === 'punch' || f.move === 'kick') ? attackProgress(f, t) : null;
    const lunge = throwing ? (throwing.phase === 'startup' ? -0.035 * Math.sin(throwing.p * Math.PI) : 0.045 * throwing.p) : 0;
    const sq = echo ? 0 : FX.squashNow(d, performance.now()) + (d.stretch || 0) + lunge;
    if (size > 1.01 && !echo) giantAura(0, -130 * size, 170 * size, clock, true);
    if (f.spelling && !echo) spellBubble(0, -125 * size, 150 * size, clock);
    if (f.invincible && !echo) invincibleAura(0, -125 * size, 155 * size, clock);
    if (f.love && !echo) loveAura(G.MUMMY_RADIUS, 22, -120, clock, f.love < 40);
    if (f.hug && !echo) hugHearts(0, -150, 70, clock);
    ctx.scale(size * (1 + sq), size * (1 - sq));
    if (f.invisible > 0) {
      // My own Kyle: a faint shimmer, so I know where I am.
      ctx.globalAlpha *= 0.28 + 0.12 * Math.sin(clock * 11);
      ctx.translate(Math.sin(clock * 37) * 2, 0);
    }

    // Shadow stays on the floor (adventure mode draws its own).
    if (!f.noShadow) {
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      const sh = z ? G.supportAt(G.PLATFORMS, d.x === undefined ? x : d.x, z) : 0; // the ledge or floor below
      ctx.ellipse(P.fall ? -f.facing * 70 * P.fall : 0, 4 + z - sh, 58 + P.fall * 60, 10, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Farting: turned round, back to them.
    ctx.scale(f.state === 'attack' && f.move === 'fart' ? -f.facing : f.facing, 1);
    // Twirling (Louise): squashed side to side as they spin round.
    if (P.twirl !== undefined) ctx.scale(Math.sign(P.twirl || 1) * Math.max(0.12, Math.abs(P.twirl)), 1);
    if (P.stepX) ctx.translate(P.stepX, 0);
    if (P.fall) ctx.rotate(-P.fall * Math.PI * 0.5);
    if (P.spin !== undefined) {
      // Up into the air and over, turning about the middle of the body.
      ctx.translate(0, -P.lift - 110);
      ctx.rotate(P.spin);
      ctx.translate(0, 110);
    }
    if (P.wobble) ctx.rotate(P.wobble);

    if (echo) {
      drawFighterBody(f, t, clock, P, c, hurt, echo);
    } else {
      const box = P.fall || P.spin !== undefined || P.wobble ? [-300, -340, 300, 300]
        : [f.dragon || f.vampire || f.lion || f.rugby ? -170 : -90, -320, P.kick || f.sword || f.dragon ? 360 : Math.max(110, P.front.x + P.lean * 0.4 + 50), 34];
      const base = ctx;
      const put = (art) => {
        ctx = art;
        try { drawFighterBody(f, t, clock, P, c, hurt, echo); } finally { ctx = base; }
      };
      FX.sprite(base, box, { flash: FX.flashAt(d.hitAt, performance.now()) }, put);
    }
    ctx.restore();
  }

  let small = false; // drawn small, for the adventure
  /** Whether to draw the finest lines: up close, or if there's time to spare. */
  const closeUp = () => FX.fine() || (!small && FX.slowness() < 3);
  /** At a low resolution the ink round a small boxer is under a pixel wide: not worth the time. */
  const inked = () => !small || FX.slowness() < 2;

  /** The boxer, in their own frame (see "Fighters" above); drawFighter shades and outlines the lot. */
  function drawFighterBody(f, t, clock, P, c, hurt, echo) {
    const hipY = -104 + P.crouch;
    const shoulderY = -196 + P.crouch;
    const hipX = P.lean * 0.3;
    const shX = P.lean;
    const frontSh = { x: shX + 12, y: shoulderY + 4 };
    const backSh = { x: shX - 10, y: shoulderY };
    const ty = P.crouch;

    const gF = { x: P.front.x + P.lean * 0.4, y: P.front.y + ty };
    const gB = { x: P.back.x + P.lean * 0.4, y: P.back.y + ty };

    // Vampires go pale; dragons go green and scaly.
    const pale = (k) => (f.vampire ? mix(k, '#dcd6ea', 0.6) : f.dragon ? mix(k, '#3fae4a', 0.7) : k);
    const skin = hurt ? mix(pale(c.skin), '#ffffff', 0.45) : pale(c.skin);
    const skinDark = hurt ? mix(pale(c.skinDark), '#ffffff', 0.35) : pale(c.skinDark);

    if (f.piece) {
      // Tony's chess piece: the arms still come out of it to punch.
      const h = f.piece === 'pawn' ? 170 : f.piece === 'king' || f.piece === 'queen' ? 245 : 225;
      // Arms from the sides, below the eyes.
      drawArm({ x: h * 0.05, y: -h * 0.45 }, gB, skinDark, c.gloveDark, P.backArc);
      legShoes = !!f.shoes;
      if (P.kick) drawLeg({ x: hipX + 10, y: hipY }, P.kick, skin, true);
      chessPiece(f.piece, h, c, hurt, f.chess < 40 && Math.sin(clock * 30) > 0);
      drawArm({ x: h * 0.11, y: -h * 0.42 }, gF, skin, c.glove);
      if (f.sword) sword(gF.x, gF.y, f.state === 'attack' && f.move === 'punch' ? -0.12 : -0.85, 125, f.sword < 40);
      return;
    }

    if (f.dragon) {
      // Blake's dragon: leathery wings off the back, and a tail (which
      // whips round for a kick).
      const flap = Math.sin(clock * 6) * 14;
      ctx.fillStyle = '#2b7a34';
      ctx.beginPath();
      ctx.moveTo(shX - 10, shoulderY + 6);
      ctx.lineTo(shX - 70, shoulderY - 70 - flap);
      ctx.lineTo(shX - 60, shoulderY - 30 - flap * 0.6);
      ctx.lineTo(shX - 95, shoulderY - 40 - flap);
      ctx.lineTo(shX - 70, shoulderY + 4 - flap * 0.4);
      ctx.lineTo(shX - 100, shoulderY + 10 - flap * 0.8);
      ctx.lineTo(shX - 20, shoulderY + 50);
      ctx.closePath();
      ctx.fill();
      const whip = f.state === 'attack' && f.move === 'kick' ? clamp01(attackProgress(f, t).p) : 0;
      const tipX = lerp(hipX - 110, hipX + 150, whip);
      const tipY = lerp(-30, P.kick ? P.kick.y : -150, whip);
      ctx.strokeStyle = '#3fae4a';
      ctx.lineCap = 'round';
      ctx.lineWidth = 16;
      ctx.beginPath();
      ctx.moveTo(hipX - 10, hipY + 10);
      ctx.quadraticCurveTo(hipX - 80, -10 - whip * 40, tipX, tipY);
      ctx.stroke();
      ctx.fillStyle = '#2b7a34';
      ctx.beginPath(); // the arrow-head tip
      ctx.moveTo(tipX + (whip > 0.5 ? 18 : -18), tipY);
      ctx.lineTo(tipX, tipY - 12);
      ctx.lineTo(tipX, tipY + 12);
      ctx.closePath();
      ctx.fill();
    }

    // Jay's vampire: a cape, high-collared, billowing behind.
    if (f.vampire) {
      const flap = Math.sin(clock * 5) * 10;
      ctx.fillStyle = '#12060c';
      ctx.beginPath();
      ctx.moveTo(shX - 22, shoulderY - 16);
      ctx.lineTo(shX + 6, shoulderY - 18);
      ctx.quadraticCurveTo(hipX - 40 - flap, hipY - 20, hipX - 62 - flap, -8);
      ctx.lineTo(hipX - 10 - flap * 0.5, -14);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#8e0b1c';
      ctx.beginPath();
      ctx.moveTo(shX - 18, shoulderY - 10);
      ctx.quadraticCurveTo(hipX - 32 - flap, hipY - 14, hipX - 50 - flap, -12);
      ctx.lineTo(hipX - 18 - flap * 0.5, -16);
      ctx.closePath();
      ctx.fill();
    }

    // Back arm (behind torso)
    drawArm(backSh, gB, skinDark, c.gloveDark, P.backArc);

    // Legs
    const feetBack = { x: -24 - P.stride, y: 0 };
    const feetFront = P.kick || { x: 26 + P.stride, y: 0 };
    legShoes = !!f.shoes;
    drawLeg({ x: hipX - 10, y: hipY }, feetBack, skinDark);
    // A kicking leg is drawn over the torso below so it stays visible up close.
    if (!P.kick) drawLeg({ x: hipX + 10, y: hipY }, feetFront, skin);

    // Trunks
    ctx.fillStyle = c.trunks;
    ctx.beginPath();
    ctx.moveTo(hipX - 30, hipY - 26);
    ctx.lineTo(hipX + 30, hipY - 26);
    ctx.lineTo(hipX + 34, hipY + 26);
    ctx.lineTo(hipX + 4, hipY + 30);
    ctx.lineTo(hipX, hipY + 12);
    ctx.lineTo(hipX - 4, hipY + 30);
    ctx.lineTo(hipX - 34, hipY + 26);
    ctx.closePath();
    ctx.fill();
    FX.volume(ctx, hipX, hipY, 36, 32);
    ink();
    // Creases, and a stripe down the side.
    const close = closeUp();
    if (close) {
      ctx.strokeStyle = 'rgba(26,22,74,0.3)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(hipX - 12, hipY - 16);
      ctx.lineTo(hipX - 17, hipY + 18);
      ctx.moveTo(hipX + 6, hipY - 14);
      ctx.lineTo(hipX + 9, hipY + 8);
      ctx.stroke();
    }
    ctx.strokeStyle = c.trim;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(hipX + 23, hipY - 18);
    ctx.lineTo(hipX + 27, hipY + 23);
    ctx.stroke();

    // Torso
    ctx.fillStyle = skin;
    ctx.beginPath();
    ctx.moveTo(hipX - 26, hipY - 22);
    ctx.quadraticCurveTo(shX - 36, shoulderY + 30, shX - 26, shoulderY - 4);
    ctx.quadraticCurveTo(shX, shoulderY - 14, shX + 28, shoulderY);
    ctx.quadraticCurveTo(shX + 34, shoulderY + 34, hipX + 26, hipY - 22);
    ctx.closePath();
    ctx.fill();
    FX.volume(ctx, (hipX + shX) / 2, shoulderY + 34, 34, 46);
    ink();
    // Chest and stomach muscles.
    if (close) {
      const mx = lerp(shX, hipX, 0.55);
      ctx.strokeStyle = 'rgba(58,24,40,0.38)';
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(shX - 10, shoulderY + 23);
      ctx.quadraticCurveTo(shX - 1, shoulderY + 30, shX + 6, shoulderY + 22);
      ctx.quadraticCurveTo(shX + 16, shoulderY + 31, shX + 24, shoulderY + 21);
      ctx.moveTo(mx + 7, shoulderY + 34);
      ctx.lineTo(hipX + 7, hipY - 32);
      ctx.moveTo(mx, shoulderY + 43);
      ctx.lineTo(mx + 15, shoulderY + 43);
      ctx.moveTo(mx - 1, shoulderY + 54);
      ctx.lineTo(mx + 14, shoulderY + 54);
      ctx.stroke();
      ctx.lineCap = 'butt';
    }
    // The waistband, over the bottom of the torso.
    ctx.fillStyle = FX.INK;
    ctx.fillRect(hipX - 32, hipY - 30, 64, 12);
    ctx.fillStyle = c.trim;
    ctx.fillRect(hipX - 30, hipY - 28, 60, 8);
    ctx.fillStyle = 'rgba(26,22,74,0.25)';
    ctx.fillRect(hipX - 30, hipY - 23, 60, 3);

    if (f.rugby) {
      // Lizzie's rugby shirt: hoops in her colour and white, and a collar.
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(hipX - 28, hipY - 18);
      ctx.quadraticCurveTo(shX - 38, shoulderY + 30, shX - 28, shoulderY - 6);
      ctx.quadraticCurveTo(shX, shoulderY - 16, shX + 30, shoulderY - 2);
      ctx.quadraticCurveTo(shX + 36, shoulderY + 34, hipX + 28, hipY - 18);
      ctx.closePath();
      ctx.clip();
      for (let k = 0; k < 6; k++) {
        ctx.fillStyle = k % 2 ? '#ffffff' : c.trunks;
        ctx.fillRect(shX - 60, shoulderY - 20 + k * 16, 140, 16);
      }
      ctx.restore();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(shX - 10, shoulderY - 8, 22, 6);
    }
    // Head
    const hx = shX + P.headX;
    const hy = shoulderY - 30 + P.headY;
    if (f.lion) lionMane(hx, hy, 34, clock);
    ctx.fillStyle = skin;
    ctx.fillRect(hx - 7, hy + 10, 14, 16);
    ctx.fillStyle = 'rgba(26,22,74,0.3)'; // the chin's shadow on the neck
    ctx.fillRect(hx - 7, hy + 16, 14, 8);
    ctx.fillStyle = skin;
    ctx.beginPath();
    ctx.ellipse(hx, hy, 19, 22, 0, 0, Math.PI * 2);
    ctx.fill();
    FX.volume(ctx, hx, hy, 19, 22);
    ink(2);
    ctx.fillStyle = skinDark; // an ear
    ctx.beginPath();
    ctx.ellipse(hx - 8, hy + 3, 3, 4.5, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = c.hair;
    ctx.beginPath();
    ctx.ellipse(hx - 3, hy - 9, 19, 14, -0.15, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 3;
    if (close) {
      ctx.strokeStyle = 'rgba(255,240,205,0.28)'; // a shine on the hair
      ctx.beginPath();
      ctx.ellipse(hx - 3, hy - 9, 14, 9, -0.15, Math.PI * 1.15, Math.PI * 1.6);
      ctx.stroke();
    }
    ctx.strokeStyle = c.hair; // a brow, set for a fight
    ctx.beginPath();
    ctx.moveTo(hx + 4, hy - 9);
    ctx.lineTo(hx + 15, hy - 6);
    ctx.stroke();
    ctx.fillStyle = '#111';
    if (f.state === 'ko' || hurt || f.nap || f.asleep) {
      ctx.fillRect(hx + 7, hy - 3, 7, 2);
    } else {
      ctx.beginPath();
      ctx.arc(hx + 10, hy - 2, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = skinDark;
    ctx.beginPath();
    ctx.ellipse(hx + 18, hy + 3, 3, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(hx + 6, hy + 10, 10, 3);
    if (f.vampire) {
      // Red eyes and a pair of fangs.
      ctx.fillStyle = '#ff2a3a';
      ctx.beginPath();
      ctx.arc(hx + 10, hy - 2, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(hx + 8, hy + 12); ctx.lineTo(hx + 10, hy + 19); ctx.lineTo(hx + 12, hy + 12);
      ctx.moveTo(hx + 12, hy + 12); ctx.lineTo(hx + 14, hy + 19); ctx.lineTo(hx + 16, hy + 12);
      ctx.fill();
    }
    if (f.turbo || f.charge) {
      // Grandpa: a tweed flat cap and a big white moustache.
      ctx.fillStyle = '#8a7356';
      ctx.beginPath();
      ctx.ellipse(hx - 2, hy - 14, 21, 10, -0.1, Math.PI, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(hx - 22, hy - 16, 44, 5);
      ctx.fillStyle = '#6e5a42';
      ctx.beginPath();
      ctx.ellipse(hx + 20, hy - 13, 12, 4, 0.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f4f4f4';
      ctx.beginPath();
      ctx.ellipse(hx + 12, hy + 8, 10, 4, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (f.dragon) {
      // Horns, a ridge of spikes down the back of the head, and a snout.
      ctx.fillStyle = '#e8e0c0';
      for (const dx of [-8, 6]) {
        ctx.beginPath();
        ctx.moveTo(hx + dx - 5, hy - 16);
        ctx.lineTo(hx + dx - 10, hy - 40);
        ctx.lineTo(hx + dx + 4, hy - 18);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = '#2b7a34';
      for (let k = 0; k < 3; k++) {
        ctx.beginPath();
        ctx.moveTo(hx - 16 - k * 4, hy - 8 + k * 12);
        ctx.lineTo(hx - 30 - k * 4, hy - 4 + k * 12);
        ctx.lineTo(hx - 18 - k * 4, hy + 4 + k * 12);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = skin;
      ctx.beginPath();
      ctx.ellipse(hx + 20, hy + 6, 14, 9, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#111';
      ctx.fillRect(hx + 28, hy + 2, 3, 3); // a nostril
      if (f.state === 'attack' && f.move === 'fire') dragonFire(hx + 32, hy + 8, 1, 0, 200, attackProgress(f, t), clock, 1);
    }
    if (f.rugby) {
      // A padded scrum cap, strapped under the chin.
      ctx.fillStyle = c.trunks;
      ctx.beginPath();
      ctx.ellipse(hx - 2, hy - 6, 22, 20, 0, Math.PI * 0.95, Math.PI * 2.05);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.25)';
      ctx.lineWidth = 2;
      for (const dx of [-10, 0, 10]) {
        ctx.beginPath();
        ctx.moveTo(hx - 2 + dx, hy - 25);
        ctx.lineTo(hx - 2 + dx, hy - 6);
        ctx.stroke();
      }
      ctx.strokeStyle = c.trunks;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(hx - 16, hy - 2);
      ctx.quadraticCurveTo(hx + 4, hy + 26, hx + 18, hy + 4);
      ctx.stroke();
    }
    if (f.moustache) {
      // Simon's giant handlebar moustache, curling up at the ends.
      ctx.save();
      ctx.translate(hx + 14, hy + 9);
      ctx.scale(1.6, 1.6);
      ctx.translate(-hx - 14, -hy - 9);
      ctx.fillStyle = '#3a2210';
      ctx.beginPath();
      ctx.moveTo(hx + 14, hy + 6);
      ctx.bezierCurveTo(hx + 30, hy + 2, hx + 44, hy + 10, hx + 40, hy - 6);
      ctx.bezierCurveTo(hx + 48, hy + 4, hx + 40, hy + 20, hx + 20, hy + 13);
      ctx.bezierCurveTo(hx + 10, hy + 18, hx - 4, hy + 20, hx - 8, hy + 6);
      ctx.bezierCurveTo(hx - 2, hy + 12, hx + 6, hy + 6, hx + 14, hy + 6);
      ctx.fill();
      ctx.restore();
    }
    if (f.lion) {
      // Lion ears and a nose.
      ctx.fillStyle = '#c98a24';
      ctx.beginPath();
      ctx.arc(hx - 10, hy - 22, 7, 0, Math.PI * 2);
      ctx.arc(hx + 8, hy - 24, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#3b1d0a';
      ctx.beginPath();
      ctx.ellipse(hx + 18, hy + 2, 4, 3, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (snap && snap.theme === 'usa' && !echo) unclesamHat(hx, hy - 16);
    if (snap && snap.theme === 'india' && !echo) garland(hx, shoulderY + 6, clock);

    if (P.kick) {
      drawLeg({ x: hipX + 10, y: hipY }, feetFront, skin, true);
      ctx.fillStyle = c.trunks;
      ctx.fillRect(hipX - 4, hipY - 18, 30, 32);
    }

    // Front arm
    drawArm(frontSh, gF, skin, c.glove);
    if (f.lion) { claws(gB, 1); claws(gF, 1); }
    if (f.sword) {
      // Held up and forward on guard; straight out at them when slashing.
      const slashing = f.state === 'attack' && f.move === 'punch';
      sword(gF.x, gF.y, slashing ? -0.12 : -0.85, 125, f.sword < 40);
    }
  }

  /** Inks the edge of the path just filled. */
  function ink(width = 2.5) {
    if (!inked()) return;
    ctx.strokeStyle = FX.INK;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
  /** Strokes the current path as a limb: inked edges, and light along the top left. */
  function limbStroke(color, width) {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (inked()) {
      ctx.strokeStyle = FX.INK;
      ctx.lineWidth = width + 4;
      ctx.stroke();
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.lineJoin = 'miter';
    if (!FX.fine()) return;
    const side = ctx.getTransform().a < 0 ? -1 : 1;
    ctx.save();
    ctx.translate(-side * width * 0.16, -width * 0.14);
    for (const [w, a] of [[0.62, 0.09], [0.4, 0.1], [0.18, 0.1]]) {
      ctx.strokeStyle = `rgba(255,240,205,${a})`;
      ctx.lineWidth = width * w;
      ctx.stroke();
    }
    ctx.restore();
  }

  function mix(a, b, k) {
    const pa = parseInt(a.slice(1), 16);
    const pb = parseInt(b.slice(1), 16);
    const ch = (v, sh) => (v >> sh) & 255;
    const out = [16, 8, 0].map((sh) => Math.round(lerp(ch(pa, sh), ch(pb, sh), k)));
    return `rgb(${out.join(',')})`;
  }

  function drawLeg(hip, foot, color, kicking) {
    // A kicking leg is allowed to straighten all the way out.
    const len = kicking ? Math.max(52, Math.hypot(foot.x - hip.x, foot.y - hip.y) / 2 + 1) : 52;
    const knee = limb(hip.x, hip.y, foot.x, foot.y - 6, len, kicking);
    ctx.beginPath();
    ctx.moveTo(hip.x, hip.y);
    ctx.lineTo(knee.x, knee.y);
    ctx.lineTo(foot.x, foot.y - 8);
    limbStroke(color, 17);
    if (legShoes) {
      fastShoe(foot.x, foot.y);
      return;
    }
    ctx.beginPath();
    ctx.roundRect(foot.x - 12, foot.y - 22, 21, 22, 4); // a laced boot
    ctx.roundRect(foot.x - 12, foot.y - 13, 31, 13, 5);
    ctx.fillStyle = '#221f2e';
    ctx.fill();
    ctx.fillStyle = '#f2f2f2';
    ctx.fillRect(foot.x - 12, foot.y - 22, 21, 3.5);
    ctx.fillRect(foot.x - 11, foot.y - 3, 29, 2.5);
    ctx.fillStyle = '#c9c9d6';
    for (const ly of [15, 11]) ctx.fillRect(foot.x + 1, foot.y - ly, 6, 1.4);
  }
  let legShoes = false; // drawing Daddy's fast shoes on these legs

  /** Daddy's fast shoes: chunky red trainers with a lightning bolt and little wings. */
  function fastShoe(x, y) {
    ctx.fillStyle = '#ff3b2f';
    ctx.beginPath();
    ctx.roundRect(x - 14, y - 20, 36, 20, 8);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x - 14, y - 5, 36, 5); // the sole
    ctx.fillStyle = '#ffd23f';
    ctx.beginPath(); // the bolt
    ctx.moveTo(x + 6, y - 19); ctx.lineTo(x - 2, y - 10); ctx.lineTo(x + 4, y - 10);
    ctx.lineTo(x - 1, y - 3); ctx.lineTo(x + 11, y - 13); ctx.lineTo(x + 5, y - 13); ctx.lineTo(x + 10, y - 19);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.beginPath(); // a wing at the heel
    ctx.moveTo(x - 13, y - 14);
    ctx.quadraticCurveTo(x - 30, y - 30, x - 34, y - 18);
    ctx.quadraticCurveTo(x - 26, y - 18, x - 30, y - 10);
    ctx.quadraticCurveTo(x - 20, y - 12, x - 13, y - 8);
    ctx.closePath();
    ctx.fill();
  }

  function drawArm(sh, glove, skin, gloveColor, arc) {
    const elbow = limb(sh.x, sh.y, glove.x, glove.y, 60, true);
    if (arc) elbow.y -= arc;
    ctx.beginPath();
    ctx.moveTo(sh.x, sh.y);
    ctx.lineTo(elbow.x, elbow.y);
    ctx.lineTo(glove.x, glove.y);
    limbStroke(skin, 14);
    // The cuff, then the glove: a fat mitt with a thumb and a wet shine.
    ctx.fillStyle = '#f2f2f2';
    ctx.beginPath();
    ctx.roundRect(glove.x - 16, glove.y - 9, 9, 18, 3);
    ctx.fill();
    if (closeUp()) ink(2);
    ctx.fillStyle = gloveColor;
    ctx.beginPath();
    ctx.ellipse(glove.x + 4, glove.y, 17, 15, 0, 0, Math.PI * 2);
    ctx.fill();
    FX.volume(ctx, glove.x + 4, glove.y, 17, 15, 1.2);
    ink();
    ctx.fillStyle = gloveColor;
    ctx.beginPath();
    ctx.ellipse(glove.x + 2, glove.y + 5, 9, 5.5, 0.35, 0, Math.PI * 2);
    ctx.fill();
    if (closeUp()) ink(1.8);
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.beginPath();
    ctx.ellipse(glove.x + 5, glove.y - 8, 6, 2.6, -0.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // ---- Scene -----------------------------------------------------------------

  const crowd = (() => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const heads = [];
    for (let row = 0; row < 5; row++) {
      const y = 150 + row * 34;
      for (let x = -10; x < W + 20; x += 22 + rnd() * 10) {
        heads.push({ x, y: y + rnd() * 8, r: 11 + rnd() * 4 + row, shade: 22 + row * 6 + rnd() * 10, phase: rnd() * 6 });
      }
    }
    return heads;
  })();
  const flashes = [];

  /**
   * Scenery that doesn't move is drawn once into an offscreen canvas and then
   * copied each frame: big gradients and hundreds of shapes are what make an
   * old machine stutter. Redrawn only when the size or pixel ratio changes.
   */
  const layerCache = {};
  function layer(name, key, draw) {
    const full = `${key}|${W}|${H}|${curDpr}`;
    let L = layerCache[name];
    if (!L || L.key !== full) {
      const c = document.createElement('canvas');
      c.width = Math.round(W * curDpr);
      c.height = Math.round(H * curDpr);
      const x = c.getContext('2d');
      x.scale(curDpr, curDpr);
      const saved = ctx;
      ctx = x;
      try { FX.properly(draw); } finally { ctx = saved; }
      L = layerCache[name] = { key: full, c };
    }
    ctx.drawImage(L.c, 0, 0, W, H);
  }

  // ---- Adventure settings --------------------------------------------------
  // In a landscape everyone fights side on, smaller than in the ring. One on
  // one it's a single floor; with three or four, the simulation's ring is a
  // shallow stage: x goes across, y is depth (further back is higher up the
  // screen and a little smaller).
  const STAGE_DEPTH = 64; // screen pixels from the back of the stage to the front
  const SCALE_BACK = 0.6;
  const SCALE_FRONT = 0.74;
  const SCALE_FLAT = 0.68;
  const flatScene = () => scenery !== 'ring' && !!window.BoxerVenues;
  const stageFrac = (y) => Math.max(0, Math.min(1, (y - G.STAGE_MIN) / (G.STAGE_MAX - G.STAGE_MIN)));
  /** Where a fighter's feet are on screen, and how much they're scaled. */
  function groundOf(d) {
    if (mode !== 'ring') return { x: d.x, y: FLOOR, s: SCALE_FLAT };
    const k = stageFrac(d.y);
    return { x: d.x, y: FLOOR - STAGE_DEPTH + k * STAGE_DEPTH, s: SCALE_BACK + (SCALE_FRONT - SCALE_BACK) * k };
  }
  const sceneGeo = () => (mode === 'ring'
    ? { backY: FLOOR - STAGE_DEPTH, frontY: FLOOR, sBack: SCALE_BACK, sFront: SCALE_FRONT }
    : { backY: FLOOR, frontY: FLOOR, sBack: SCALE_FLAT, sFront: SCALE_FLAT });

  /** Which way a fighter faces on the side-on stage. */
  function facingOf(f, d) {
    return mode === 'ring' ? (Math.cos(d.angle === undefined ? f.angle || 0 : d.angle) >= 0 ? 1 : -1) : f.facing;
  }

  /** The fighter someone is squaring up to (for how far to reach). */
  function foeOf(i) {
    if (mode !== 'ring') return display[1 - i];
    let best = null;
    snap.fighters.forEach((o, j) => {
      if (j === i || o.left || o.state === 'ko') return;
      const dd = Math.hypot(display[j].x - display[i].x, display[j].y - display[i].y);
      if (!best || dd < best.dd) best = { d: display[j], dd };
    });
    return best ? best.d : display[i];
  }

  /** One fighter on a side-on landscape, scaled to their place on the stage. */
  function drawFlatFighter(i, f, t, clock) {
    const d = display[i];
    const g = groundOf(d);
    const ff = { ...f, facing: facingOf(f, d) };
    const foe = foeOf(i);
    const rel = foe.x - d.x;
    const size = d.size || 1;
    ctx.save();
    ctx.translate(g.x, g.y);
    ctx.scale(g.s, g.s);
    ctx.translate(0, -FLOOR);
    if (f.giant) {
      // Jemini: a see-through twin a step behind, a beat behind.
      ctx.save();
      ctx.globalAlpha = 0.22;
      const lag = 26 + Math.sin(clock * 4) * 8;
      drawFighter(i, ff, -ff.facing * lag, t - 4, clock - 0.12, rel, true);
      ctx.restore();
      giantGlitter(0, FLOOR - ((d.z || 0) + 140 * size), 120);
    }
    drawFighter(i, ff, 0, t, clock, rel);
    ctx.restore();
    if (f.spiky) drawSpikes(i, f, clock);
    if (mode === 'ring') drawRingName(i, f, { x: g.x, y: g.y - ((d.z || 0) + 250) * g.s - 36 });
  }

  function drawScene(clock) {
    if (flatScene()) {
      window.BoxerVenues.drawSide(ctx, W, H, scenery, clock, sceneGeo(), G.PLATFORMS, curDpr);
      return;
    }
    const plain = !FX.fine();
    if (onTv || (plain && crowdHype < 0.01 && backRopes.every((r) => r.still()))) {
      // An older machine, and nothing going on (or a TV, any time): the whole hall is one picture.
      layer('sideAll', '', () => {
        drawSideBack();
        paintCrowd(0);
        drawBeams(0);
        drawSideFront();
        drawBackRopes();
        drawSidePosts();
      });
      drawFlashes();
      return;
    }
    layer('sideBack', '', drawSideBack);
    drawSideCrowd(clock);
    drawBeams(clock);
    layer('sideFront', '', drawSideFront);
    drawBackRopes();
    layer('sidePosts', '', drawSidePosts);
  }

  function drawBackRopes() {
    const now = performance.now();
    ['#e0393f', '#f4f1ea', '#2f6fd8'].forEach((color, k) => FX.drawRope(ctx, backRopes[k], now, 60, 262 + k * 38, W - 60, 262 + k * 38, 4, color, 7));
  }

  function drawSideBack() {
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#05070b');
    bg.addColorStop(0.55, '#0f1520');
    bg.addColorStop(1, '#0a0d13');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Arena lights
    for (let i = 0; i < 6; i++) {
      const lx = 90 + i * 164;
      const g = ctx.createRadialGradient(lx, 30, 0, lx, 30, 90);
      g.addColorStop(0, 'rgba(255,236,190,0.35)');
      g.addColorStop(1, 'rgba(255,236,190,0)');
      ctx.fillStyle = g;
      ctx.fillRect(lx - 90, 0, 180, 120);
    }

  }

  // The crowd is one picture a row, bobbing and swaying; the arms that go up
  // are drawn over each row, one path a row, so it's cheap to keep them moving.
  const CROWD_ROWS = 5;
  const rowOf = (h) => Math.max(0, Math.min(CROWD_ROWS - 1, Math.floor((h.y - 150) / 34)));
  const crowdRows = Array.from({ length: CROWD_ROWS }, (_, row) => crowd.filter((h) => rowOf(h) === row));
  const crowdTone = (row, k = 0) => `rgb(${20 + row * 7 + k},${19 + row * 6 + k},${34 + row * 9 + k})`;
  function paintCrowdRow(row) {
    for (const h of crowdRows[row]) {
      const tone = Math.round((h.shade % 6) * 1.6);
      ctx.fillStyle = crowdTone(row, tone);
      ctx.beginPath();
      ctx.arc(h.x, h.y, h.r, 0, Math.PI * 2);
      ctx.roundRect(h.x - h.r - 5, h.y + h.r * 0.75, h.r * 2 + 10, 130, 9);
      ctx.fill();
      // Lit from the ring lights above.
      ctx.strokeStyle = `rgba(255,226,180,${0.05 + row * 0.022})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(h.x, h.y, h.r - 1, Math.PI * 1.1, Math.PI * 1.75);
      ctx.stroke();
    }
  }

  function drawSideCrowd(clock) {
    paintCrowd(clock);
    drawFlashes();
  }

  function paintCrowd(clock) {
    for (let row = 0; row < CROWD_ROWS; row++) {
      const bob = Math.sin(clock * (2.2 + row * 0.3) + row * 1.9) * (0.8 + crowdHype * 4);
      ctx.save();
      ctx.translate(Math.sin(clock * 0.8 + row) * 1.5, bob);
      const top = 130 + row * 34;
      FX.picture(ctx, `crowd${row}`, -20, top, W + 40, 145, 0, (c) => {
        const saved = ctx;
        ctx = c;
        ctx.translate(20, -top);
        try { paintCrowdRow(row); } finally { ctx = saved; }
      });
      // Arms up: a few at a time, and nearly everyone after a big hit.
      ctx.strokeStyle = crowdTone(row, 9);
      ctx.lineCap = 'round';
      ctx.lineWidth = 6 + row * 0.6;
      ctx.beginPath();
      for (const h of crowdRows[row]) {
        const mood = Math.sin(clock * 0.35 + h.phase * 9 + h.x * 0.02) * 0.5 + 0.5;
        const up = clamp01((mood - 0.8 + crowdHype * 0.75) * 5);
        if (up <= 0) continue;
        const wave = Math.sin(clock * (5 + (h.phase % 2)) + h.phase * 5) * 5;
        for (const side of h.phase % 1 > 0.45 ? [-1, 1] : [h.phase % 2 > 1 ? 1 : -1]) {
          const sx = h.x + side * (h.r + 1);
          const sy = h.y + h.r + 5;
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx + side * 7, sy - 14 * up);
          ctx.lineTo(sx + side * 5 + wave, sy - (31 + (h.phase % 1) * 6) * up);
        }
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  /** Cameras going off in the crowd. */
  function drawFlashes() {
    if (Math.random() < 0.05 + crowdHype * 0.3) {
      flashes.push({ x: Math.random() * W, y: 140 + Math.random() * 150, life: 6 });
    }
    for (let i = flashes.length - 1; i >= 0; i--) {
      const fl = flashes[i];
      ctx.fillStyle = `rgba(255,255,255,${fl.life / 6})`;
      ctx.beginPath();
      ctx.arc(fl.x, fl.y, 3 + fl.life * 0.6, 0, Math.PI * 2);
      ctx.fill();
      if (--fl.life <= 0) flashes.splice(i, 1);
    }
  }

  /** Beams from the rig above, swinging a little, with dust in them. */
  function drawBeams(clock) {
    [[172, 235], [500, 500], [828, 765]].forEach(([x, tx], k) => {
      FX.beam(ctx, x, 8, tx + Math.sin(clock * 0.25 + k * 2) * 26, 470, k === 1 ? 210 : 130, k === 1 ? '255,242,214' : '255,226,176', 0.15, clock, k === 1 ? 26 : 14);
    });
  }

  // The three ropes at the back, and the three across the front.
  const backRopes = [FX.makeRope(), FX.makeRope(), FX.makeRope()];
  const frontRopes = [FX.makeRope(), FX.makeRope(), FX.makeRope()];
  /** Someone's gone into the ropes (or landed hard near them) at x. */
  function pluckRopes(x, power) {
    const now = performance.now();
    const u = (x - 60) / (W - 120);
    backRopes.forEach((r, k) => r.pluck(u, power * (1 - k * 0.2), now));
    frontRopes.forEach((r, k) => r.pluck(u, power * (0.5 + k * 0.1), now));
  }
  // From above: one a side (left, right, top, bottom).
  const ringRopes = [FX.makeRope(), FX.makeRope(), FX.makeRope(), FX.makeRope()];

  /**
   * Canvas that's seen some fights: weave, scuffs, old stains and tape. What
   * it covers is whatever's clipped; `flat` squashes the marks to lie down.
   */
  function scuff(x, y, w, h, flat) {
    const hash = FX.hash;
    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    for (let gy = y; gy < y + h; gy += 4) ctx.fillRect(x, gy, w, 1);
    ctx.fillStyle = 'rgba(8,16,40,0.05)';
    for (let gx = x; gx < x + w; gx += 5) ctx.fillRect(gx, y, 1, h);
    for (let k = 0; k < 16; k++) {
      const r = 14 + hash(k + 60) * 44;
      ctx.fillStyle = k % 3 ? `rgba(8,18,40,${0.04 + hash(k) * 0.06})` : 'rgba(255,240,214,0.05)';
      ctx.beginPath();
      ctx.ellipse(x + hash(k * 3 + 1) * w, y + hash(k * 5 + 2) * h, r, r * flat, hash(k) * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.lineCap = 'round';
    for (let k = 0; k < 70; k++) {
      const sx = x + hash(k + 11) * w;
      const sy = y + hash(k * 2 + 17) * h;
      const len = 8 + hash(k + 31) * 30;
      const a = hash(k + 41) * Math.PI * 2;
      ctx.strokeStyle = k % 3 ? `rgba(230,240,250,${0.05 + hash(k) * 0.11})` : `rgba(10,14,30,${0.1 + hash(k) * 0.14})`;
      ctx.lineWidth = 1 + hash(k + 51) * 2;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(sx + Math.cos(a) * len * 0.5 + 4, sy + (Math.sin(a) * len * 0.5 + 5) * flat, sx + Math.cos(a) * len, sy + Math.sin(a) * len * flat);
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
  }

  function drawSideFront() {
    // Mat
    const matTop = 392;
    ctx.fillStyle = '#1b4f6b';
    ctx.beginPath();
    ctx.moveTo(60, matTop);
    ctx.lineTo(W - 60, matTop);
    ctx.lineTo(W + 40, H - 34);
    ctx.lineTo(-40, H - 34);
    ctx.closePath();
    ctx.fill();
    const mg = ctx.createLinearGradient(0, matTop, 0, H - 34);
    mg.addColorStop(0, 'rgba(0,0,0,0.35)');
    mg.addColorStop(1, 'rgba(255,255,255,0.06)');
    ctx.fillStyle = mg;
    ctx.fill();
    ctx.save();
    ctx.clip();
    // Light pooling in the middle.
    const pool = ctx.createRadialGradient(W / 2, 450, 20, W / 2, 450, 420);
    pool.addColorStop(0, 'rgba(190,226,238,0.3)');
    pool.addColorStop(1, 'rgba(10,20,50,0.12)');
    ctx.fillStyle = pool;
    ctx.fillRect(0, matTop, W, H - matTop);
    scuff(-40, matTop, W + 80, H - 34 - matTop, 0.3);
    // The painted middle, worn away in places, and the seams of the canvas.
    ctx.strokeStyle = 'rgba(255,255,255,0.13)';
    ctx.lineWidth = 5;
    ctx.setLineDash([70, 6, 120, 14, 40, 9]);
    ctx.beginPath();
    ctx.ellipse(W / 2, 460, 170, 40, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(8,16,36,0.28)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const k of [-0.62, 0.62]) {
      ctx.moveTo(W / 2 + k * (W / 2 - 60), matTop);
      ctx.lineTo(W / 2 + k * (W / 2 + 40), H - 34);
    }
    ctx.stroke();
    ctx.restore();
    // The back edge of the mat catches the light.
    ctx.fillStyle = FX.INK;
    ctx.fillRect(58, matTop - 3, W - 116, 3);
    ctx.fillStyle = 'rgba(190,226,238,0.35)';
    ctx.fillRect(60, matTop, W - 120, 1.5);
    // Apron: a cloth skirt, in folds.
    ctx.fillStyle = '#191624';
    ctx.fillRect(0, H - 34, W, 34);
    for (let x = 0; x < W; x += 40) {
      const fold = ctx.createLinearGradient(x, 0, x + 40, 0);
      fold.addColorStop(0, 'rgba(255,255,255,0.07)');
      fold.addColorStop(0.5, 'rgba(0,0,0,0.25)');
      fold.addColorStop(1, 'rgba(255,255,255,0.07)');
      ctx.fillStyle = fold;
      ctx.fillRect(x, H - 34, 40, 34);
    }
    ctx.fillStyle = '#c9262c';
    ctx.fillRect(0, H - 34, W / 2, 4);
    ctx.fillStyle = '#2463cc';
    ctx.fillRect(W / 2, H - 34, W / 2, 4);
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.font = '20px Anton, Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('THE BOXER', W / 2, H - 9);
  }

  /** The corner posts, in front of the ropes' ends, then the dark round the edges. */
  function drawSidePosts() {
    [60, W - 60].forEach((px, k) => {
      FX.metal(ctx, px - 7, 238, 14, 160, '#6b7286', '#2a2f3a', 200);
      ctx.strokeStyle = FX.INK;
      ctx.lineWidth = 2;
      ctx.strokeRect(px - 7, 238, 14, 160);
      ctx.fillStyle = k === 0 ? '#c9262c' : '#2463cc';
      ctx.beginPath();
      ctx.roundRect(px - 12, 250, 24, 102, 6);
      ctx.fill();
      const pad = ctx.createLinearGradient(px - 12, 0, px + 12, 0);
      pad.addColorStop(0, 'rgba(255,240,205,0.45)');
      pad.addColorStop(0.45, 'rgba(255,255,255,0)');
      pad.addColorStop(1, 'rgba(26,22,74,0.5)');
      ctx.fillStyle = pad;
      ctx.fill();
      ink(2);
      ctx.fillStyle = 'rgba(26,22,37,0.45)';
      for (const y of [283, 318]) ctx.fillRect(px - 12, y, 24, 2);
    });

    // Spotlight on the ring
    const sp = ctx.createRadialGradient(W / 2, 300, 40, W / 2, 360, 520);
    sp.addColorStop(0, 'rgba(255,240,210,0.12)');
    sp.addColorStop(1, 'rgba(0,0,0,0.25)');
    ctx.fillStyle = sp;
    ctx.fillRect(0, 0, W, H);
  }

  function drawFrontRopes(now) {
    ['#e0393f', '#f4f1ea', '#2f6fd8'].forEach((color, k) => {
      const y = H - 118 + k * 36;
      FX.drawRope(ctx, frontRopes[k], now, -10, y, W + 10, y, 5, color, 8);
    });
  }

  // ---- The ring seen from above (three or four fighters) ---------------------
  //
  // The simulation's square ring (RING_MIN..RING_MAX both ways) is drawn in
  // the middle of the canvas, with a card for each fighter either side.

  // Where the ring goes on the canvas. Wide: in the middle, with two fighter
  // cards either side. Tall (a phone held upright): the cards in a 2 x 2 block
  // on top, and the ring as wide as the screen below. Short (a phone held
  // sideways, with buttons either side): the ring as tall as the screen, and
  // narrow cards down each side.
  const VIEWS = {
    wide: { cx: 500, cy: 300, size: 480, from: 30, to: 970 },
    tall: { cx: 300, cy: 500, size: 592, from: 30, to: 970 },
    short: { cx: 430, cy: 300, size: 580, from: 30, to: 970 },
  };
  let VIEW = VIEWS.wide;
  let VK = VIEW.size / (VIEW.to - VIEW.from);
  // Fighters drawn a bit bigger than life, so they read at this size, and
  // bigger still when the ring is.
  const fighterScale = () => (flatScene() ? 0.9 : 1.25 * (VK / (VIEWS.wide.size / (VIEWS.wide.to - VIEWS.wide.from))));
  function toScreen(x, y) {
    if (flatScene()) return { x, y: groundOf({ x, y }).y };
    return { x: VIEW.cx + (x - 500) * VK, y: VIEW.cy + (y - 500) * VK };
  }

  let layout = 'wide';
  const touchScreen = window.matchMedia('(pointer: coarse)');
  /** Picks the canvas layout for what's being shown and the screen's shape. */
  function chooseLayout() {
    const portrait = window.innerHeight > window.innerWidth * 1.1;
    let next = 'wide';
    if (flatScene() || TV.streaming()) next = 'wide';
    else if (mode === 'ring' && portrait) next = 'tall';
    else if (mode === 'ring' && touchScreen.matches) next = 'short';
    if (next === layout) return;
    layout = next;
    const size = { wide: WIDE, tall: TALL, short: SHORT }[next];
    W = size.w;
    H = size.h;
    VIEW = VIEWS[next];
    VK = VIEW.size / (VIEW.to - VIEW.from);
    ringCrowd = makeRingCrowd();
  }

  function makeRingCrowd() {
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const heads = [];
    for (let i = 0; i < 260; i++) {
      // Seats all round the ring, a few rows deep.
      const side = Math.floor(rnd() * 4);
      const along = rnd() * 640 - 320;
      const out = 270 + rnd() * 50;
      const pos = [[along, -out], [out, along], [along, out], [-out, along]][side];
      heads.push({ x: VIEW.cx + pos[0] * (VIEW.size / 480), y: VIEW.cy + pos[1] * (VIEW.size / 480), r: 5 + rnd() * 2, shade: 26 + rnd() * 30, phase: rnd() * 6 });
    }
    return heads;
  }
  let ringCrowd = makeRingCrowd();

  function drawRingScene(clock) {
    const paintCrowd = () => {
      ctx.fillStyle = '#07090e';
      ctx.fillRect(0, 0, W, H);
      for (const h of ringCrowd) {
        ctx.fillStyle = `rgb(${h.shade},${h.shade},${h.shade + 16})`;
        ctx.beginPath();
        ctx.ellipse(h.x, h.y, h.r * 1.7, h.r * 1.1, Math.atan2(h.y - VIEW.cy, h.x - VIEW.cx) + Math.PI / 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = `rgb(${h.shade + 14},${h.shade + 11},${h.shade + 24})`;
        ctx.beginPath();
        ctx.arc(h.x, h.y, h.r * 0.8, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    if (onTv || (!FX.fine() && crowdHype < 0.01 && ringRopes.every((r) => r.still()))) {
      layer('ringAll', layout, () => {
        paintCrowd();
        drawRingFront();
        drawRingRopes();
      });
      return;
    }
    layer('ringBack', layout, paintCrowd);
    // Arms waving towards the ring.
    ctx.strokeStyle = '#4a4660';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ringCrowd.forEach((h, k) => {
      const up = clamp01((Math.sin(clock * 0.4 + h.phase * 9 + k) * 0.5 - 0.3 + crowdHype * 0.75) * 5);
      if (up <= 0) return;
      const a = Math.atan2(VIEW.cy - h.y, VIEW.cx - h.x);
      for (const side of [-1, 1]) {
        const sx = h.x + Math.cos(a + side * 1.4) * h.r * 1.3;
        const sy = h.y + Math.sin(a + side * 1.4) * h.r * 1.3;
        const b = a + Math.sin(clock * 6 + h.phase * 4) * 0.4;
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + Math.cos(b) * 10 * up, sy + Math.sin(b) * 10 * up);
      }
    });
    ctx.stroke();
    ctx.lineCap = 'butt';
    layer('ringFront', layout, drawRingFront);
    drawRingRopes();
  }

  /** The ropes from above: three a side, wobbling out and in, and the corner posts on top. */
  function drawRingRopes() {
    const now = performance.now();
    ['#2f6fd8', '#f4f1ea', '#e0393f'].forEach((color, k) => {
      const inset = 56 + k * 9;
      const a = toScreen(inset, inset);
      const b = toScreen(1000 - inset, 1000 - inset);
      FX.drawRope(ctx, ringRopes[0], now, a.x, a.y, a.x, b.y, 0, color, 3, 'x');
      FX.drawRope(ctx, ringRopes[1], now, b.x, a.y, b.x, b.y, 0, color, 3, 'x');
      FX.drawRope(ctx, ringRopes[2], now, a.x, a.y, b.x, a.y, 0, color, 3);
      FX.drawRope(ctx, ringRopes[3], now, a.x, b.y, b.x, b.y, 0, color, 3);
    });
    layer('ringPosts', layout, drawRingPosts);
  }

  function drawRingFront() {
    // Apron, then the mat inside the ropes.
    const a = toScreen(VIEW.from, VIEW.from);
    const b = toScreen(VIEW.to, VIEW.to);
    ctx.fillStyle = '#0e1016';
    ctx.fillRect(a.x - 8, a.y - 8, b.x - a.x + 16, b.y - a.y + 16);
    const m0 = toScreen(60, 60);
    const m1 = toScreen(940, 940);
    const mat = ctx.createRadialGradient(VIEW.cx, VIEW.cy, 20, VIEW.cx, VIEW.cy, VIEW.size * 0.7);
    mat.addColorStop(0, '#24658a');
    mat.addColorStop(1, '#173f57');
    ctx.fillStyle = mat;
    ctx.fillRect(m0.x, m0.y, m1.x - m0.x, m1.y - m0.y);
    ctx.save();
    ctx.beginPath();
    ctx.rect(m0.x, m0.y, m1.x - m0.x, m1.y - m0.y);
    ctx.clip();
    scuff(m0.x, m0.y, m1.x - m0.x, m1.y - m0.y, 1);
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(VIEW.cx, VIEW.cy, 90, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.font = '40px Anton, Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('THE BOXER', VIEW.cx, VIEW.cy + 14);
  }

  function drawRingPosts() {
    // Corner posts: red, blue and the two neutral corners.
    [[60, 60, '#c9262c'], [940, 940, '#2463cc'], [940, 60, '#e8e8e8'], [60, 940, '#e8e8e8']].forEach(([x, y, c]) => {
      const p = toScreen(x, y);
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 10, 0, Math.PI * 2);
      ctx.fill();
      FX.volume(ctx, p.x, p.y, 10);
      ink(2);
    });
    const sp = ctx.createRadialGradient(VIEW.cx, VIEW.cy, 60, VIEW.cx, VIEW.cy, 420);
    sp.addColorStop(0, 'rgba(255,240,210,0.08)');
    sp.addColorStop(1, 'rgba(0,0,0,0.35)');
    ctx.fillStyle = sp;
    ctx.fillRect(0, 0, W, H);
  }

  /**
   * One fighter from above, facing +x before rotating: head and shoulders,
   * two gloves, and a leg for kicks. Blocking puts both gloves up in front,
   * with a guard arc: bright near the head for a high guard, lower and wider
   * for the tummy.
   */
  function drawRingFighter(i, f, d, t, clock) {
    const c = PALETTE[i];
    const p = toScreen(d.x, d.y);
    const hurt = f.state === 'hitstun' && t < 5;
    const baseSkin = f.vampire ? mix(c.skin, '#dcd6ea', 0.6) : f.dragon ? mix(c.skin, '#3fae4a', 0.7) : c.skin;
    const skin = hurt ? mix(baseSkin, '#ffffff', 0.5) : baseSkin;
    const low = f.aim === 'body';

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(fighterScale(), fighterScale());
    const size = d.size || 1;
    if (size > 1.01) giantAura(0, 0, 56 * size, clock, false);
    if (f.spelling) spellBubble(0, 0, 44 * size, clock);
    if (f.invincible) invincibleAura(0, 0, 48 * size, clock);
    if (f.love) {
      const r = (G.MUMMY_RADIUS * VK) / fighterScale();
      loveAura(r, r, 0, clock, f.love < 40);
    }
    if (f.hug) hugHearts(0, 0, 32, clock);
    ctx.scale(size, size);
    if (f.invisible > 0) {
      // My own Kyle: a faint shimmer in a dashed ice-blue ring.
      ctx.strokeStyle = 'rgba(181,236,255,0.8)';
      ctx.lineWidth = 2;
      ctx.setLineDash([3, 6]);
      ctx.lineDashOffset = clock * 30;
      ctx.beginPath();
      ctx.arc(0, 0, 40, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha *= 0.3 + 0.12 * Math.sin(clock * 11);
    }

    if (i === me) {
      // Where you are, at a glance.
      ctx.strokeStyle = c.glove;
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);
      ctx.lineDashOffset = -clock * 20;
      ctx.beginPath();
      ctx.arc(0, 0, 34, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    const base = ctx;
    const reach = f.sword || f.dragon || f.state === 'attack' ? 150 : 62;
    FX.sprite(base, [-reach, -reach, reach, reach], { depth: 0.6, flash: FX.flashAt(d.hitAt, performance.now()) }, (art) => {
      ctx = art;
      try { drawRingBody(f, d, t, clock, c, skin, hurt, low); } finally { ctx = base; }
    });
    ctx.restore();
    drawRingName(i, f, p);
  }

  /** A fighter from above, already in place (drawRingFighter shades and outlines it). */
  function drawRingBody(f, d, t, clock, c, skin, hurt, low) {
    if (f.state === 'ko' || f.slip) {
      // Flat out on the canvas, seeing stars (or just slipped over).
      const fall = easeOut(clamp01(t / 26));
      ctx.rotate(d.angle + Math.PI);
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.ellipse(10 * fall, 3, 40, 22, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = c.trunks;
      ctx.fillRect(-4, -14, 22 * fall + 6, 28);
      ctx.fillStyle = skin;
      ctx.beginPath();
      ctx.ellipse(-8, 0, 14, 22, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = c.hair;
      ctx.beginPath();
      ctx.arc(-26 * fall - 4, 0, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.rotate(-(d.angle + Math.PI));
      for (let k = 0; k < 3; k++) {
        const a = clock * 3 + (k * Math.PI * 2) / 3;
        ctx.fillStyle = '#f4c542';
        ctx.font = '12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('★', Math.cos(a) * 16, -26 + Math.sin(a) * 6);
      }
      return;
    }

    // Shadow
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.ellipse(3, 5, 26, 28, 0, 0, Math.PI * 2);
    ctx.fill();

    if (G.airborne(f)) {
      // The Zeffen flip from above: up towards us (bigger), turning over
      // (squashed front to back), with a gold swirl round it.
      const q = (t - G.FLIP_CROUCH) / (G.MOVES[f.move].startup - G.FLIP_CROUCH);
      const up = 1 + Math.sin(q * Math.PI) * 0.7;
      ctx.strokeStyle = 'rgba(244,197,66,0.8)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 40 * up, q * 12, q * 12 + Math.PI * 1.2);
      ctx.stroke();
      ctx.rotate(d.angle);
      ctx.scale(up * (0.35 + 0.65 * Math.abs(Math.cos(q * Math.PI))), up);
      ctx.rotate(-d.angle);
    }

    let wobble = 0;
    if (f.state === 'guardbreak') wobble = Math.sin(t * 0.35) * 0.25;
    let recoil = 0;
    if (f.state === 'hitstun') recoil = -8 * (1 - clamp01(t / 16));
    const turn = d.angle + wobble + (f.state === 'attack' && f.move === 'fart' ? Math.PI : 0);
    ctx.rotate(turn);
    ctx.translate(recoil, 0);

    // Gloves and the kicking leg, in this fighter's frame (+x forward).
    const walk = f.state === 'walk' ? Math.sin(clock * 14) * 3 : 0;
    let front = { x: 18, y: 12 + walk };
    let back = { x: 16, y: -13 - walk };
    let kick = null;
    const guarding = f.state === 'block' || f.state === 'blockstun';
    if (guarding) {
      front = low ? { x: 12, y: 9 } : { x: 20, y: 7 };
      back = low ? { x: 12, y: -9 } : { x: 20, y: -7 };
    } else if (f.state === 'attack') {
      const { phase, p: pr } = attackProgress(f, t);
      const e = phase === 'startup' ? easeOut(pr) : pr;
      if ((f.move === 'flip' || f.move === 'vault') && phase === 'startup') {
        // Tucked up.
        front = { x: 10, y: 10 };
        back = { x: 10, y: -10 };
      } else if (f.move === 'fire') {
        // Gloves stay up: it's the mouth doing the work.
      } else if (f.move === 'punch') {
        const reach = ((G.MOVES.punch.range * (f.luna ? G.LUNA_REACH : 1) - 40) * VK) / fighterScale() * (f.sword ? 0.8 : 1);
        front = { x: lerp(18, reach, e), y: lerp(12, low ? 6 : 3, e) };
      } else {
        const reach = ((G.MOVES.kick.range * (f.luna ? G.LUNA_REACH : 1) - 40) * VK) / fighterScale();
        kick = { x: lerp(6, reach, e), y: 6 };
        front = { x: 14, y: 14 };
        back = { x: 12, y: -14 };
      }
    } else if (f.state === 'guardbreak') {
      front = { x: 8, y: 20 };
      back = { x: 6, y: -20 };
    }

    // Guard arc: which height is covered (and that it only covers the front).
    if (guarding) {
      ctx.strokeStyle = low ? 'rgba(156,196,255,0.45)' : 'rgba(156,196,255,0.9)';
      ctx.lineWidth = low ? 6 : 4;
      ctx.beginPath();
      ctx.arc(0, 0, low ? 34 : 30, -G.GUARD_ARC * 0.7, G.GUARD_ARC * 0.7);
      ctx.stroke();
    }

    if (kick) {
      ctx.strokeStyle = c.skinDark;
      ctx.lineCap = 'round';
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(0, kick.y);
      ctx.lineTo(kick.x, kick.y);
      ctx.stroke();
      ctx.fillStyle = f.shoes ? '#ff3b2f' : '#1a1a1a';
      ctx.beginPath();
      ctx.ellipse(kick.x + 4, kick.y, 9, 6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = low ? 'rgba(255,255,255,0.35)' : '#f2f2f2';
      ctx.fillRect(kick.x - 2, kick.y - 6, 3, 12);
    }

    // Tummy-height gloves sit under the shoulders; head-height ones over them.
    const glove = (g, color) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(g.x, g.y, 8.5, 0, Math.PI * 2);
      ctx.fill();
      ink(1.6);
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.beginPath();
      ctx.arc(g.x + 2, g.y - 3, 2.6, 0, Math.PI * 2);
      ctx.fill();
      if (f.lion) claws(g, 0.45);
      if (f.sword && g === front) sword(g.x, g.y, f.state === 'attack' && f.move === 'punch' ? 0 : -0.5, 60, f.sword < 40, 0.75);
    };
    const arm = (g, color) => {
      ctx.strokeStyle = color;
      ctx.lineCap = 'round';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(2, Math.sign(g.y) * 16);
      ctx.lineTo(g.x, g.y);
      ctx.strokeStyle = FX.INK;
      ctx.lineWidth = 10;
      ctx.stroke();
      ctx.strokeStyle = color;
      ctx.lineWidth = 7;
      ctx.stroke();
    };
    const gloveLow = low && (guarding || f.state === 'attack');
    if (gloveLow) {
      arm(back, c.skinDark); glove(back, c.gloveDark);
      arm(front, skin); glove(front, c.glove);
    }

    // From above: a vampire's cape spread behind, a lion's mane all round.
    if (f.vampire) {
      const flap = Math.sin(clock * 5) * 4;
      ctx.fillStyle = '#12060c';
      ctx.beginPath();
      ctx.moveTo(4, -26);
      ctx.quadraticCurveTo(-30 - flap, -30, -36 - flap, 0);
      ctx.quadraticCurveTo(-30 - flap, 30, 4, 26);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#8e0b1c';
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    if (f.lion) lionMane(-1, 0, 24, clock);
    if (f.dragon) {
      const flap = Math.sin(clock * 6) * 4;
      ctx.fillStyle = '#2b7a34';
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(-4, side * 10);
        ctx.lineTo(-22, side * (40 + flap));
        ctx.lineTo(-14, side * (26 + flap));
        ctx.lineTo(-30, side * (28 + flap));
        ctx.lineTo(-10, side * 14);
        ctx.closePath();
        ctx.fill();
      }
      const whip = f.state === 'attack' && f.move === 'kick' ? clamp01(attackProgress(f, t).p) : 0;
      const tail = { x: lerp(-46, 40, whip), y: lerp(0, 26, whip) };
      ctx.strokeStyle = '#3fae4a';
      ctx.lineCap = 'round';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(-10, 0);
      ctx.quadraticCurveTo(-30, 14 * (1 - whip) + 30 * whip, tail.x, tail.y);
      ctx.stroke();
      if (f.state === 'attack' && f.move === 'fire') {
        const reach = ((G.MOVES.fire.range - 20) * VK) / fighterScale();
        dragonFire(14, 0, 1, 0, reach, attackProgress(f, t), clock, 0.45);
      }
    }
    if (f.state === 'attack' && f.move === 'dance') ctx.rotate(t * 0.25); // spinning round on the spot
    if (f.state === 'attack' && f.move === 'cartwheel' && t < G.MOVES.cartwheel.startup) {
      ctx.scale(1, 0.4 + 0.6 * Math.abs(Math.cos(t * 0.4))); // flipping side over side
    }
    // Shoulders, trimmed in the fighter's colour, then the head.
    ctx.fillStyle = skin;
    ctx.beginPath();
    ctx.ellipse(0, 0, 13, 24, 0, 0, Math.PI * 2);
    ctx.fill();
    ink(5);
    ctx.strokeStyle = c.glove;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = c.hair;
    ctx.beginPath();
    ctx.arc(-1, 0, 11, 0, Math.PI * 2);
    ctx.fill();
    ink(2);
    ctx.strokeStyle = 'rgba(255,240,205,0.3)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(-1, 0, 7, 2.6, 4.2);
    ctx.stroke();
    ctx.fillStyle = skin;
    ctx.beginPath();
    ctx.arc(5, 0, 5, -Math.PI / 2, Math.PI / 2);
    ctx.fill();
    if (f.rugby) {
      // Lizzie's hooped shirt across the shoulders, and her scrum cap.
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(0, 0, 13, 24, 0, 0, Math.PI * 2);
      ctx.clip();
      for (let k = -3; k < 3; k++) {
        ctx.fillStyle = k % 2 ? '#ffffff' : c.trunks;
        ctx.fillRect(-14, k * 8, 28, 8);
      }
      ctx.restore();
      ctx.fillStyle = c.trunks;
      ctx.beginPath();
      ctx.arc(-1, 0, 11, 0, Math.PI * 2);
      ctx.fill();
    }
    if (f.turbo || f.charge) {
      // Grandpa's flat cap, from above, peak to the front.
      ctx.fillStyle = '#8a7356';
      ctx.beginPath();
      ctx.arc(-1, 0, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#6e5a42';
      ctx.beginPath();
      ctx.ellipse(11, 0, 6, 9, 0, -Math.PI / 2, Math.PI / 2);
      ctx.fill();
    }
    if (f.moustache) {
      ctx.fillStyle = '#3a2210';
      ctx.beginPath();
      ctx.moveTo(9, 0);
      ctx.bezierCurveTo(14, -8, 10, -20, 2, -22);
      ctx.bezierCurveTo(8, -16, 8, -8, 7, -2);
      ctx.lineTo(7, 2);
      ctx.bezierCurveTo(8, 8, 8, 16, 2, 22);
      ctx.bezierCurveTo(10, 20, 14, 8, 9, 0);
      ctx.fill();
    }
    if (snap && snap.theme === 'india') {
      // A marigold garland round the shoulders, from above.
      for (let k = 0; k < 14; k++) {
        const a = (k / 14) * Math.PI * 2;
        ctx.fillStyle = k % 2 ? '#ff9933' : '#ffc61a';
        ctx.beginPath();
        ctx.arc(Math.cos(a) * 15, Math.sin(a) * 26, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (snap && snap.theme === 'usa') {
      // Uncle Sam's hat from above: a white brim, a striped crown, a blue top with a star.
      ctx.fillStyle = '#f4f4f4';
      ctx.beginPath();
      ctx.arc(-1, 0, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#e0303a';
      ctx.beginPath();
      ctx.arc(-1, 0, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2f5fd0';
      ctx.beginPath();
      ctx.arc(-1, 0, 7, 0, Math.PI * 2);
      ctx.fill();
      drawStar(-1, 0, 4, '#ffffff');
    }

    if (f.piece) {
      // Tony's chess piece, from above: a round base with the piece on it.
      ctx.save();
      ctx.rotate(-turn);
      ctx.fillStyle = c.gloveDark;
      ctx.beginPath();
      ctx.arc(0, 0, 25, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = hurt ? '#ffffff' : c.trunks;
      ctx.beginPath();
      ctx.arc(0, 0, 21, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = '34px "Segoe UI Symbol", "Noto Sans Symbols 2", "DejaVu Sans", serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f8f1de';
      ctx.strokeStyle = '#1a1a1a';
      ctx.lineWidth = 3;
      const glyph = CHESS_GLYPHS[f.piece];
      ctx.strokeText(glyph, 0, 2);
      ctx.fillText(glyph, 0, 2);
      ctx.textBaseline = 'alphabetic';
      ctx.restore();
    }
    if (!gloveLow) {
      arm(back, c.skinDark); glove(back, c.gloveDark);
      arm(front, skin); glove(front, c.glove);
    }
  }

  function drawRingName(i, f, p) {
    ctx.font = '600 12px Barlow, sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.75)';
    const label = (isYou(i) ? 'YOU' : f.name).toUpperCase();
    const below = 40 * fighterScale();
    ctx.strokeText(label, p.x, p.y + below);
    ctx.fillStyle = PALETTE[i].name;
    ctx.fillText(label, p.x, p.y + below);
  }

  let secretPauseUntil = 0; // when my own secret pause (Edward) runs out

  /** What's running on a fighter, for the HUD. */
  function powerLabels(i, f) {
    const out = [];
    const secs = (ticks) => Math.ceil(ticks / G.TICK_RATE);
    if (f.cornered && i === me) out.push({ text: 'CORNERED', short: 'CORNERED', color: '#7fe0ff' });
    if (f.giant) out.push({ text: `JEMINI GIANT  ${secs(f.giant)}s`, short: `GIANT ${secs(f.giant)}s`, color: '#6ff2b6' });
    if (snap.water && snap.water.boat === i) out.push({ text: 'IN THE BOAT', short: 'BOAT', color: '#c8823c' });
    else if (f.afloat) {
      const sec = (f.afloat / G.TICK_RATE).toFixed(1);
      out.push({ text: i === me ? `TYPE SWIM!  ${sec}s` : `SWIMMING  ${sec}s`, short: `SWIM ${sec}s`, color: f.afloat < 60 ? '#ff4a4f' : '#5fd3ff' });
    }
    if (f.poison) out.push({ text: 'POISONED', short: 'POISONED', color: '#a4c639' });
    if (f.love) out.push({ text: `LOVE  ${secs(f.love)}s · COME HERE FOR A CUDDLE`, short: `LOVE ${secs(f.love)}s`, color: '#ff6fb1' });
    if (f.shoes) out.push({ text: `FAST SHOES  ${secs(f.shoes)}s`, short: `SHOES ${secs(f.shoes)}s`, color: '#ff5a36' });
    if (f.turbo) out.push({ text: `GRANDPA SPEED  ${secs(f.turbo)}s`, short: `SPEED ${secs(f.turbo)}s`, color: '#c9a46a' });
    if (f.fast) out.push({ text: `ZOOM  ${secs(f.fast)}s`, short: `ZOOM ${secs(f.fast)}s`, color: '#ffb13b' });
    const secret = i === me ? secretPauseUntil - performance.now() : 0;
    if (secret > 0) out.push({ text: `SECRET PAUSE  ${Math.ceil(secret / 1000)}s`, short: `SHH ${Math.ceil(secret / 1000)}s`, color: '#c9c9d6' });
    if (f.vampire) out.push({ text: `VAMPIRE  ${secs(f.vampire)}s`, short: `VAMPIRE ${secs(f.vampire)}s`, color: '#ff4a5a' });
    if (f.sword) out.push({ text: `SWORD  ${secs(f.sword)}s · PUNCH TO SLASH`, short: `SWORD ${secs(f.sword)}s`, color: '#cfd8e3' });
    if (f.piece) out.push({ text: `${CHESS_NAMES[f.piece].toUpperCase()}  ${secs(f.chess)}s · ${CHESS_TIPS[f.piece]}`, short: `${CHESS_NAMES[f.piece].toUpperCase()} ${secs(f.chess)}s`, color: '#f4ead2' });
    if (f.lion) out.push({ text: `LION  ${secs(f.lion)}s · NO KICK, NO BLOCK`, short: `LION ${secs(f.lion)}s`, color: '#f2b33d' });
    if (f.spiky) out.push({ text: `SPIKY  ${secs(f.spiky)}s`, short: `SPIKY ${secs(f.spiky)}s`, color: '#b6e24a' });
    if (f.tiny) out.push({ text: `SHRUNK  ${secs(f.tiny)}s`, short: `TINY ${secs(f.tiny)}s`, color: '#ff6ad5' });
    if (f.shree && i === me) out.push({ text: 'STEER THE FIST · PUNCH TO DROP', short: 'FIST: PUNCH!', color: '#ff6b4a' });
    if (f.dragon) out.push({ text: `DRAGON  ${secs(f.dragon)}s · PUNCH TO BREATHE FIRE`, short: `DRAGON ${secs(f.dragon)}s`, color: '#3fae4a' });
    if (f.burn) out.push({ text: `ON FIRE  ${secs(f.burn)}s`, short: `FIRE ${secs(f.burn)}s`, color: '#ff8a1e' });
    if (f.nap) out.push({ text: `NAPPING  ${secs(f.nap)}s`, short: `ZZZ ${secs(f.nap)}s`, color: '#c9d6ff' });
    if (f.moustache) out.push({ text: 'MOUSTACHE', short: 'TASH', color: '#c98a4a' });
    if (f.invincible) out.push({ text: f.invincible > 1 ? 'INVINCIBLE · THIS ROUND AND NEXT' : 'INVINCIBLE · THIS ROUND', short: 'INVINCIBLE', color: '#ffd23f' });
    if (f.piano) out.push({ text: 'PLAYING A LULLABY', short: 'PIANO', color: '#b9a6ff' });
    if (f.asleep) out.push({ text: i === me ? 'FAST ASLEEP · TILL SOMEONE HITS YOU' : 'FAST ASLEEP · HIT TO WAKE', short: 'ASLEEP', color: '#c9d6ff' });
    if (f.clown) out.push({ text: 'CLOWNING AROUND', short: 'CLOWN', color: '#ff3b5c' });
    if (f.pieFace) out.push({ text: `${f.pieFlavour === 'blueberry' ? 'BLUEBERRY' : 'RASPBERRY'} FACE  ${secs(f.pieFace)}s`, short: `PIE ${secs(f.pieFace)}s`, color: (PIE_COLOURS[f.pieFlavour] || PIE_COLOURS.raspberry).text });
    if (f.sticky) out.push({ text: `STUCK IN HONEY  ${secs(f.sticky)}s`, short: `STICKY ${secs(f.sticky)}s`, color: '#f5b415' });
    if (f.frozen) out.push({ text: `FROZEN  ${secs(f.frozen)}s`, short: `FROZEN ${secs(f.frozen)}s`, color: '#b5ecff' });
    if (f.invisible && i === me) out.push({ text: `INVISIBLE  ${secs(f.invisible)}s`, short: `INVISIBLE ${secs(f.invisible)}s`, color: '#b5ecff' });
    return out;
  }

  /** A card per fighter: two down the left, two down the right. */
  function drawRingHud(s) {
    const tall = layout === 'tall';
    // Short: narrow cards in the strips either side of the ring, with the
    // status on a line of its own.
    const short = layout === 'short';
    // Tall: a compact 2 x 2 block across the top, with the timer between.
    // On a landscape: a compact row of cards across the top, clear of the stage.
    const flat = flatScene();
    const n = s.fighters.length;
    const cardW = flat ? Math.min(236, (W - 24 - (n - 1) * 8) / n) : tall ? 222 : short ? 128 : 214;
    const cardH = tall || flat ? 92 : short ? 116 : 118;
    s.fighters.forEach((f, i) => {
      const c = PALETTE[i];
      const edge = tall || short ? 4 : 14;
      const x0 = flat ? 12 + i * (cardW + 8) : i % 2 === 0 ? edge : W - edge - cardW;
      const row = Math.floor(i / 2);
      const y0 = flat ? 58 : tall ? 4 + row * (cardH + 6) : short ? 62 + row * (cardH + 10) : 70 + row * (cardH + 28);
      const out = f.left;
      ctx.globalAlpha = out ? 0.45 : 1;
      FX.panel(ctx, x0, y0, cardW, cardH, c.glove);
      if (i === me) {
        ctx.strokeStyle = c.glove;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(x0 + 1, y0 + 1, cardW - 2, cardH - 2, 7);
        ctx.stroke();
      }
      ctx.textAlign = 'left';
      ctx.font = short ? '17px Anton, Impact, sans-serif' : '20px Anton, Impact, sans-serif';
      ctx.fillStyle = c.name;
      let name = f.name.toUpperCase() + (isYou(i) ? (short ? ' (YOU)' : '  (YOU)') : '');
      if (name.length > 18) name = name.slice(0, 17) + '…';
      while (short && name.length > 2 && ctx.measureText(name).width > cardW - 22) name = name.slice(0, -2) + '…';
      const ny = tall || short || flat ? 24 : 28;
      ctx.fillText(name, x0 + 14, y0 + ny);
      const dy = tall || short || flat ? -8 : 0; // everything below the name moves up a little

      // Health, with the trail of what was just lost.
      const barX = x0 + 14;
      const barW = cardW - (short ? 22 : 28);
      const hpFrac = f.hp / G.MAX_HP;
      FX.bar(ctx, barX, y0 + 40 + dy, barW, 14, { frac: hpFrac, trail: display[i].hpTrail / G.MAX_HP, color: hpFrac < 0.25 ? '#ff4a4f' : c.glove });
      // Stamina
      const stFrac = f.stamina / G.MAX_STAMINA;
      FX.bar(ctx, barX, y0 + 62 + dy, barW, 5, { frac: stFrac, color: stFrac < 0.25 && Math.floor(performance.now() / 150) % 2 ? '#ff9a3c' : '#f4c542' });

      // Rounds won, and what's going on.
      for (let r = 0; r < G.ROUNDS_TO_WIN; r++) {
        FX.pip(ctx, barX + 7 + r * 20, y0 + (tall || short || flat ? 74 : 88), 5.5, r < f.roundsWon);
      }
      ctx.font = '700 13px Barlow, sans-serif';
      ctx.textAlign = short ? 'left' : 'right';
      let status = '';
      if (out) status = 'LEFT';
      else if (f.state === 'ko') status = 'DOWN';
      else if (i === me) status = `Aiming: ${(onTv ? f.aim : held.aim) === 'body' ? 'tummy' : 'head'}`;
      ctx.fillStyle = f.state === 'ko' && !out ? '#ff6f73' : i === me ? '#f4c542' : '#98a3b8';
      // A power-up running shows instead, with how long it has left.
      const powers = out || f.state === 'ko' ? [] : powerLabels(i, f);
      if (powers.length) {
        status = powers.map((pw) => pw.short).join(' · ');
        ctx.fillStyle = powers[0].color;
      }
      if (short) ctx.fillText(status, barX, y0 + 102);
      else ctx.fillText(status, x0 + cardW - 14, y0 + (tall || flat ? 79 : 93));
      ctx.globalAlpha = 1;
    });

    // Timer: above the ring, or in the middle of the cards when tall.
    const secs = Math.ceil(s.timer / G.TICK_RATE);
    // Short: top of the left-hand strip, above the cards.
    const ty = tall ? cardH - 21 : 4;
    const tw = tall ? 136 : short ? cardW : 160;
    const tx = short ? 4 + cardW / 2 : W / 2;
    FX.panel(ctx, tx - tw / 2, ty, tw, 50);
    ctx.textAlign = 'center';
    ctx.fillStyle = secs <= 10 && s.phase === 'fight' ? '#ff4a4f' : '#ffffff';
    ctx.font = '32px Anton, Impact, sans-serif';
    ctx.fillText(String(secs), tx, ty + 32);
    ctx.font = '600 11px Barlow, sans-serif';
    ctx.fillStyle = '#98a3b8';
    ctx.fillText(`ROUND ${s.round} OF ${G.MAX_ROUNDS}`, tx, ty + 46);

    if (rtt !== null) {
      ctx.textAlign = 'right';
      ctx.font = '600 12px Barlow, sans-serif';
      ctx.fillStyle = !direct && rtt > 150 ? '#ff9a3c' : 'rgba(255,255,255,0.4)';
      ctx.fillText(`${delay()}${sound.muted ? ' · muted' : ''}`, W - 12, H - 12);
    }
  }

  // ---- HUD -------------------------------------------------------------------

  function drawHud(s) {
    const barW = 380;
    const top = 22;
    s.fighters.forEach((f, i) => {
      const c = PALETTE[i];
      const left = i === 0;
      const x0 = left ? 30 : W - 30 - barW;
      const hpFrac = f.hp / G.MAX_HP;
      const trailFrac = display[i].hpTrail / G.MAX_HP;

      FX.bar(ctx, x0, top, barW, 22, { frac: hpFrac, trail: trailFrac, color: hpFrac < 0.25 ? '#ff4a4f' : c.glove, right: left });

      // Stamina
      const stFrac = f.stamina / G.MAX_STAMINA;
      const low = stFrac < 0.25;
      FX.bar(ctx, left ? x0 + barW * 0.3 : x0, top + 31, barW * 0.7, 7, { frac: stFrac, color: low && Math.floor(performance.now() / 150) % 2 ? '#ff9a3c' : '#f4c542', right: left });

      // Name and round pips
      ctx.font = '22px Anton, Impact, sans-serif';
      ctx.textAlign = left ? 'left' : 'right';
      const label = f.name.toUpperCase() + (isYou(i) ? '  (YOU)' : '');
      FX.label(ctx, label, left ? x0 : x0 + barW, top + 64, c.name, 5);
      if (i === me) {
        ctx.font = '700 15px Barlow, sans-serif';
        FX.label(ctx, `Aiming at the ${(onTv ? f.aim : held.aim) === 'body' ? 'tummy' : 'head'}`, left ? x0 : x0 + barW, top + 86, '#f4c542');
      }
      // Power-ups running, and for how long (someone else's Kyle is a secret).
      const powers = powerLabels(i, f);
      if (powers.length) {
        ctx.font = '700 15px Barlow, sans-serif';
        powers.forEach((pw, k) => {
          FX.label(ctx, pw.text, left ? x0 : x0 + barW, top + (i === me ? 106 : 86) + k * 20, pw.color);
        });
      }
      for (let r = 0; r < G.ROUNDS_TO_WIN; r++) {
        const px = left ? x0 + barW - 10 - r * 22 : x0 + 10 + r * 22;
        FX.pip(ctx, px, top + 56, 7, r < f.roundsWon);
      }
    });

    // Timer
    const secs = Math.ceil(s.timer / G.TICK_RATE);
    FX.panel(ctx, W / 2 - 46, top - 8, 92, 70);
    ctx.fillStyle = secs <= 10 && s.phase === 'fight' ? '#ff4a4f' : '#ffffff';
    ctx.font = '44px Anton, Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(secs), W / 2, top + 38);
    ctx.font = '600 13px Barlow, sans-serif';
    ctx.fillStyle = '#98a3b8';
    ctx.fillText(`ROUND ${s.round} OF ${G.MAX_ROUNDS}`, W / 2, top + 56);

    if (rtt !== null) {
      ctx.textAlign = 'right';
      ctx.font = '600 12px Barlow, sans-serif';
      ctx.fillStyle = !direct && rtt > 150 ? '#ff9a3c' : 'rgba(255,255,255,0.4)';
      ctx.fillText(`${delay()}${sound.muted ? ' · muted' : ''}`, W - 12, H - 44);
    }

    // Marker over the local fighter
    const mx = display[me].x;
    ctx.fillStyle = PALETTE[me].glove;
    ctx.beginPath();
    ctx.moveTo(mx - 9, 214);
    ctx.lineTo(mx + 9, 214);
    ctx.lineTo(mx, 226);
    ctx.closePath();
    ctx.fill();
  }

  function drawBanner() {
    if (!banner) return;
    const age = banner.max - banner.life;
    const scale = age < 8 ? 1.6 - (age / 8) * 0.6 : 1;
    const alpha = Math.min(1, banner.life / 12);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(layout === 'wide' ? W / 2 : VIEW.cx, layout === 'wide' ? 250 : VIEW.cy - 40);
    if (layout !== 'wide') ctx.scale(0.75, 0.75);
    ctx.scale(scale, scale);
    ctx.textAlign = 'center';
    ctx.font = '96px Anton, Impact, sans-serif';
    ctx.lineWidth = 10;
    ctx.strokeStyle = 'rgba(0,0,0,0.75)';
    ctx.strokeText(banner.text.toUpperCase(), 0, 0);
    ctx.fillStyle = banner.color;
    ctx.fillText(banner.text.toUpperCase(), 0, 0);
    if (banner.sub) {
      ctx.font = '700 26px Barlow, sans-serif';
      ctx.lineWidth = 6;
      ctx.strokeText(banner.sub, 0, 44);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(banner.sub, 0, 44);
    }
    ctx.restore();
    banner.life -= steps;
    if (banner.life <= 0) banner = null;
  }

  // ---- The cheat code, going in --------------------------------------------------

  // Comic-book letters for the cheat codes going in, each code its own colours.
  const TYPE_FONT = 'Bangers, Anton, Impact, sans-serif';
  const CODE_STYLES = {
    zeffen: { fill: ['#fff7a1', '#ffd23f', '#ff7b1c'], spark: '#fff36b' }, // sunny
    kalya: { fill: ['#fde8ff', '#d39bff', '#8a3ffc'], spark: '#e3b8ff' }, // moonlight (the vault)
    luna: { fill: ['#e9fbff', '#b388ff', '#4b2ac9'], spark: '#d7c4ff' }, // teleport violet
    louise: { fill: ['#ffe3f1', '#ff5fa2', '#a8125c'], spark: '#ffb3d4' }, // disco pink
    tamzin: { fill: ['#fff0dc', '#ff9a3c', '#b4520b'], spark: '#ffc78a' }, // tumbling orange
    blake: { fill: ['#fff1c2', '#ff8a1e', '#2b7a34'], spark: '#ff5a14' }, // dragon fire
    lizzie: { fill: ['#eaffea', '#7fe07f', '#1f6b2a'], spark: '#ffffff' }, // rugby-pitch green
    simon: { fill: ['#f5e6d3', '#c98a4a', '#3a2210'], spark: '#e8c39a' }, // moustache brown
    bear: { fill: ['#fff3c4', '#f5b415', '#8a4f12'], spark: '#ffe08a' }, // honey gold
    paul: { fill: ['#f4f0ff', '#b9a6ff', '#2a2350'], spark: '#ffffff' }, // ivory keys at bedtime
    briony: { fill: ['#fff6d6', '#ff3b5c', '#8a1030'], spark: '#ffd23f' }, // clown red
    supercalifragilisticexpialidocious: { fill: [], spark: '#ffd23f', rainbow: true }, // practically perfect
    mummy: { fill: ['#fff0f7', '#ff6fb1', '#b0185e'], spark: '#ffc2dd' }, // all heart pink
    daddy: { fill: ['#fff3d6', '#ff5a36', '#a81e10'], spark: '#ffd23f' }, // trainer red
    grandpa: { fill: ['#f6ecd9', '#c9a46a', '#6e5a42'], spark: '#e8d3a8' }, // tweed
    fart: { fill: ['#f2ffd0', '#a4c639', '#556b14'], spark: '#c9e36a' }, // whiffy green
    water: { fill: ['#e6fbff', '#38b6ff', '#0b5394'], spark: '#bfeaff' }, // sea blue
    boat: { fill: ['#fff3e0', '#c8823c', '#6b3d12'], spark: '#ffd59a' }, // wooden
    swim: { fill: ['#e6fbff', '#5fd3ff', '#0b5394'], spark: '#bfeaff' }, // splashy
    jemini: { fill: ['#eafff5', '#6ff2b6', '#14a86c'], spark: '#a6ffd6' }, // twin-star green
    harrison: { fill: [], spark: '#ffffff', rainbow: true }, // who knows?
    spreadbury: { fill: [], spark: '#ffffff', bands: 'usa' }, // red, white and blue
    mamtora: { fill: [], spark: '#ffb347', bands: 'india' }, // saffron, white and green
    shree: { fill: ['#ffe0d6', '#ff6b4a', '#b3200e'], spark: '#ffb199' }, // fiery fist red
    shaan: { fill: ['#ffe3fb', '#ff6ad5', '#a0158a'], spark: '#ffb3ee' }, // shrink-ray pink
    parimal: { fill: ['#ffffff', '#cfd8e3', '#5d6b7e'], spark: '#ffffff' }, // shiny chrome
    priya: { fill: ['#f4ffff', '#7ff3ff', '#1a9bbf'], spark: '#e6fdff' }, // frosty
    daniel: { fill: ['#f2f7e6', '#b6e24a', '#4f7d12'], spark: '#d9ff7a' }, // cactus green
    jay: { fill: ['#ff9aa5', '#c2102a', '#3a0510'], spark: '#ff4a5a' }, // blood red
    leo: { fill: ['#fff1c2', '#f2b33d', '#a8601a'], spark: '#ffd27a' }, // lion gold
    tony: { fill: ['#ffffff', '#f4ead2', '#2a2a2a'], spark: '#f4ead2' }, // ivory and ebony
    ludo: { fill: ['#ffffff', '#cfd8e3', '#5d6b7e'], spark: '#e6f0ff' }, // steel
    edward: { fill: ['#ffffff', '#c9c9d6', '#6b6b80'], spark: '#ffffff' }, // VHS grey
    kyle: { fill: ['#ffffff', '#b5ecff', '#3aa0d8'], spark: '#d6f4ff', flicker: true }, // ghostly
  };
  const styleFor = (word) => CODE_STYLES[Object.keys(G.CODES).find((c) => c.startsWith(word.toLowerCase()))] || CODE_STYLES.zeffen;
  if (document.fonts && document.fonts.load) document.fonts.load(`40px ${TYPE_FONT}`).catch(() => {});

  /**
   * Over anyone typing a cheat code: the letters so far, for everyone to see.
   * Each one pops in with a wobble and a burst of stars, then bobs about; if
   * a hit wipes them they go up in a puff.
   */
  function drawTyping() {
    const now = performance.now();
    const ring = mode === 'ring';
    snap.fighters.forEach((f, i) => {
      const d = display[i];
      // Someone else's Kyle doesn't give themselves away by typing, either.
      const word = f.left || hiddenFrom(i, f) ? '' : (f.typing || '').toUpperCase();
      // A long one (supercalifragilisticexpialidocious) gets smaller letters, to fit.
      const size = Math.min(ring ? 36 : 48, (ring ? 560 : 900) / (Math.max(1, word.length) * 0.62));
      const style = styleFor(word);
      const p = targetPos(i, 'head');
      const y = p.y - (ring ? 52 : 118);
      if (word !== (d.typeWord || '')) {
        const old = d.typeWord || '';
        if (word.startsWith(old)) {
          d.typeAt = (d.typeAt || []).slice(0, old.length);
          for (let k = old.length; k < word.length; k++) d.typeAt[k] = now;
          sparks(p.x + ((word.length - 1) / 2) * size * 0.62, y - size * 0.4, style.spark, 6, 3);
        } else {
          // Wiped (or finished): a puff where the letters were.
          if (old) sparks(p.x, y - size * 0.3, '#cfd6e4', 14, 4);
          d.typeAt = word.split('').map(() => now);
        }
        d.typeWord = word;
      }
      if (!word) return;

      ctx.save();
      ctx.font = `${size}px ${TYPE_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.lineJoin = 'round';
      const step = size * 0.62;
      const x0 = p.x - ((word.length - 1) * step) / 2;
      for (let k = 0; k < word.length; k++) {
        const age = (now - d.typeAt[k]) / 1000;
        // Springs in big, then settles with a wobble.
        const pop = 1 + 0.9 * Math.exp(-age * 9) * Math.cos(age * 28);
        const bob = Math.sin(now / 170 + k * 0.9) * (ring ? 2 : 4);
        const tilt = Math.sin(now / 260 + k * 1.7) * 0.14 + (k % 2 ? 0.08 : -0.08);
        ctx.save();
        ctx.translate(x0 + k * step, y + bob);
        ctx.rotate(tilt);
        ctx.scale(pop, pop);
        if (style.flicker) ctx.globalAlpha = 0.65 + 0.35 * Math.abs(Math.sin(now / 90 + k * 2));
        // Drop shadow, fat outline, then a sunny fill with a shine.
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        ctx.fillText(word[k], 3, 4);
        ctx.strokeStyle = '#1b1030';
        ctx.lineWidth = size * 0.26;
        ctx.strokeText(word[k], 0, 0);
        ctx.strokeStyle = PALETTE[i].glove;
        ctx.lineWidth = size * 0.1;
        ctx.strokeText(word[k], 0, 0);
        const g = ctx.createLinearGradient(0, -size * 0.75, 0, 0);
        if (style.bands) {
          const c3 = (style.bands === 'india'
            ? [['#ffd08a', '#ff9933', '#c4620a'], ['#ffffff', '#f2f2f2', '#b9c0cc'], ['#9be59b', '#138808', '#0a5404']]
            : [['#ff8a8f', '#e0303a', '#9c0f1a'], ['#ffffff', '#f2f2f2', '#b9c0cc'], ['#8fb3ff', '#2f5fd0', '#16337c']])[k % 3];
          g.addColorStop(0, c3[0]);
          g.addColorStop(0.5, c3[1]);
          g.addColorStop(1, c3[2]);
        } else if (style.rainbow) {
          // A different colour for every letter, slowly cycling.
          const hue = (k * 45 + now / 8) % 360;
          g.addColorStop(0, `hsl(${hue},100%,88%)`);
          g.addColorStop(0.5, `hsl(${hue},95%,62%)`);
          g.addColorStop(1, `hsl(${(hue + 30) % 360},90%,45%)`);
        } else {
          g.addColorStop(0, style.fill[0]);
          g.addColorStop(0.5, style.fill[1]);
          g.addColorStop(1, style.fill[2]);
        }
        ctx.fillStyle = g;
        ctx.fillText(word[k], 0, 0);
        ctx.restore();
      }
      ctx.restore();
    });
  }

  // ---- Power-ups: Jemini (a giant) and Kyle (invisible) ---------------------------

  const GIANT_SCALE = 1.35;
  /** Someone else's Kyle: not drawn on my screen at all. */
  const hiddenFrom = (i, f) => f.invisible > 0 && !isYou(i);

  /** A cloud of smoke: going invisible, or coming back. */
  function puff(x, y, big) {
    for (let k = 0; k < (big ? 34 : 20); k++) {
      const a = Math.random() * Math.PI * 2;
      const v = (big ? 5 : 3.5) * (0.3 + Math.random());
      effects.push({ x: x + Math.cos(a) * 14, y: y + Math.sin(a) * 14, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 2.2,
        life: 22 + Math.random() * 14, color: Math.random() < 0.5 ? '#d9e2f0' : '#9aa7bd' });
    }
  }

  /** The giant's glow: a pulsing green aura, with glitter drifting off it. */
  /**
   * Mummy's love: a soft pink ring as far as her cuddles reach (rx by ry,
   * on the floor), with hearts drifting up out of it to `top`.
   */
  function loveAura(rx, ry, top, clock, fading) {
    ctx.save();
    if (fading) ctx.globalAlpha *= 0.5 + 0.5 * Math.sin(clock * 30);
    ctx.fillStyle = 'rgba(255,111,177,0.16)';
    ctx.strokeStyle = 'rgba(255,150,200,0.7)';
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 8]);
    ctx.lineDashOffset = -clock * 30;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    for (let k = 0; k < 6; k++) {
      const q = (clock * 0.6 + k / 6) % 1;
      const a = k * 2.1;
      const x = Math.cos(a) * rx * 0.85;
      const y = Math.sin(a) * ry * 0.85 + top * q;
      ctx.globalAlpha = (fading ? 0.5 : 1) * (1 - q);
      heart(x, y, top ? 9 : 5, '#ff6fb1');
    }
    ctx.restore();
  }

  /** Caught in one of Mummy's cuddles: hearts going round. */
  function hugHearts(cx, cy, r, clock) {
    for (let k = 0; k < 5; k++) {
      const a = clock * 3 + (k / 5) * Math.PI * 2;
      heart(cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.5, r > 40 ? 10 : 6, '#ff3d8f');
    }
  }

  function heart(x, y, s, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y + s * 0.9);
    ctx.bezierCurveTo(x - s * 1.4, y - s * 0.1, x - s * 0.6, y - s * 1.1, x, y - s * 0.4);
    ctx.bezierCurveTo(x + s * 0.6, y - s * 1.1, x + s * 1.4, y - s * 0.1, x, y + s * 0.9);
    ctx.fill();
  }

  /** Luna spelling a code: a shimmering violet bubble nothing gets through. */
  function spellBubble(cx, cy, r, clock) {
    ctx.save();
    const g = ctx.createRadialGradient(cx, cy, r * 0.6, cx, cy, r);
    g.addColorStop(0, 'rgba(179,136,255,0)');
    g.addColorStop(1, 'rgba(179,136,255,0.35)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(215,196,255,${0.6 + 0.3 * Math.sin(clock * 9)})`;
    ctx.lineWidth = 3;
    ctx.stroke();
    // A few sparkles going round it.
    ctx.fillStyle = '#ffffff';
    for (let k = 0; k < 5; k++) {
      const a = clock * 2 + (k / 5) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function giantAura(cx, cy, r, clock, side) {
    const pulse = 0.75 + 0.25 * Math.sin(clock * 6);
    const g = ctx.createRadialGradient(cx, cy, r * 0.15, cx, cy, r);
    g.addColorStop(0, `rgba(166,255,214,${0.36 * pulse})`);
    g.addColorStop(0.6, `rgba(95,240,176,${0.14 * pulse})`);
    g.addColorStop(1, 'rgba(95,240,176,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    if (side) ctx.ellipse(cx, cy, r * 0.75, r, 0, 0, Math.PI * 2);
    else ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  /** Glitter off a giant, in screen space (so it floats off as they move). */
  function giantGlitter(x, y, spread) {
    if (Math.random() > 0.35) return;
    effects.push({ x: x + (Math.random() - 0.5) * spread, y: y - Math.random() * spread * 0.5,
      vx: (Math.random() - 0.5) * 0.6, vy: -3.2 - Math.random() * 1.5, life: 22,
      color: Math.random() < 0.5 ? '#a6ffd6' : '#ffffff' });
  }

  // ---- Harrison's surprises ------------------------------------------------------

  const bolts = []; // lightning, for a few frames
  const hearts = []; // floating up off a snack
  const SURPRISE_LABEL = {
    zap: ['Zap!', '#fff36b'], banana: ['Whoops!', '#ffe14d'], freeze: ['Brrr!', '#b5ecff'],
    zoom: ['Zoom!', '#ffb13b'], snack: ['Yum! +30', '#ff7eb6'],
  };

  function onSurprise(e) {
    const who = targetPos(e.attacker, 'head');
    const up = mode === 'ring' ? 0.6 : 1;
    const [text, color] = SURPRISE_LABEL[e.surprise];
    floatText(who.x, who.y - 110 * up, 'Surprise!', '#ffffff', 22);
    if (e.surprise === 'zap') {
      const p = targetPos(e.target, 'body');
      bolts.push({ x: p.x, y: p.y, life: 14 });
      flash = Math.max(flash, 0.8);
      shake = Math.max(shake, 14);
      sparks(p.x, p.y, '#fff36b', 30, 8);
      floatText(p.x, p.y - 80 * up, text, color, 36);
      sound.zap();
    } else if (e.surprise === 'banana') {
      const p = targetPos(e.target, 'body');
      floatText(p.x, p.y - 80 * up, text, color, 32);
      sound.slide();
    } else if (e.surprise === 'freeze') {
      for (const i of e.targets) {
        const p = targetPos(i, 'body');
        sparks(p.x, p.y, '#e6f8ff', 16, 5);
        floatText(p.x, p.y - 80 * up, text, color, 30);
      }
      sound.tinkle();
    } else if (e.surprise === 'zoom') {
      floatText(who.x, who.y - 70 * up, text, color, 34);
      sound.whoosh();
    } else {
      for (let k = 0; k < 9; k++) {
        hearts.push({ x: who.x + (Math.random() - 0.5) * 60, y: who.y + 20, vy: -1 - Math.random() * 1.5,
          s: 0.6 + Math.random() * 0.6, life: 50 + Math.random() * 20 });
      }
      floatText(who.x, who.y - 70 * up, text, color, 32);
      sound.grow();
    }
  }

  /** Where a fighter's feet are, on screen. */
  function feetOf(i) {
    const d = display[i];
    return mode === 'ring' ? toScreen(d.x, d.y) : { x: d.x, y: FLOOR };
  }

  const rays = []; // Shaan's shrink ray, for a moment

  /**
   * Priya's freeze rays in flight: a glowing ice ball at chest height, a
   * frosty streak behind it, and snowflakes coming off.
   */
  /** Fart clouds: lumpy green puffs drifting across, with a few flies. */
  function drawClouds(clock) {
    for (const c of snap.clouds || []) {
      const ring = mode === 'ring';
      const p = ring ? toScreen(c.x, c.y) : { x: c.x, y: FLOOR - 90 };
      const r = ring ? 26 : 46;
      ctx.save();
      for (let k = 0; k < 6; k++) {
        const a = k * 1.05 + clock * 1.5;
        ctx.fillStyle = k % 2 ? 'rgba(164,198,57,0.55)' : 'rgba(109,138,26,0.5)';
        ctx.beginPath();
        ctx.arc(p.x + Math.cos(a) * r * 0.6, p.y + Math.sin(a) * r * 0.35, r * (0.55 + 0.1 * Math.sin(clock * 5 + k)), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#1b1b1b';
      for (let k = 0; k < 3; k++) {
        const a = clock * 9 + k * 2.1;
        ctx.beginPath();
        ctx.arc(p.x + Math.cos(a) * r * 1.1, p.y - r * 0.4 + Math.sin(a * 1.3) * r * 0.5, 2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  /** Poisoned fighters: green bubbles rising off them. */
  function drawPoison() {
    snap.fighters.forEach((f, i) => {
      if (!f.poison || f.left || f.state === 'ko' || hiddenFrom(i, f) || Math.random() > 0.12) return;
      const p = targetPos(i, 'head');
      effects.push({ x: p.x + (Math.random() - 0.5) * 24, y: p.y, vx: (Math.random() - 0.5) * 0.4, vy: -2.6, life: 22, color: '#a4c639' });
    });
  }

  /** Where the water's surface is, for something at screen height y (side view: half way up). */
  function waterLine(y) {
    return mode === 'ring' ? y : H * 0.5 + 20;
  }

  /** How full the flood is, 0..1: it rushes in, and drains at the end. */
  function floodLevel() {
    const w = snap.water;
    if (!w) return 0;
    const inT = w.age / 40;
    const outT = w.t === null ? 1 : w.t / 40;
    return clamp01(Math.min(inT, outT));
  }

  /** The flood: waves over the bottom half (side on), or the whole ring (from above). */
  function drawWater(clock) {
    const k = floodLevel();
    if (!k) return;
    ctx.save();
    if (mode === 'ring') {
      const a = toScreen(G.RING_MIN - 40, G.RING_MIN - 40);
      const b = toScreen(G.RING_MAX + 40, G.RING_MAX + 40);
      ctx.globalAlpha = 0.45 * k;
      ctx.fillStyle = '#1f7fd1';
      ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
      ctx.globalAlpha = 0.35 * k;
      ctx.strokeStyle = '#bfeaff';
      ctx.lineWidth = 2;
      for (let y = a.y + 12; y < b.y; y += 26) {
        ctx.beginPath();
        for (let x = a.x; x <= b.x; x += 12) {
          const yy = y + Math.sin(x / 18 + clock * 3 + y) * 4;
          if (x === a.x) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
        }
        ctx.stroke();
      }
    } else {
      const top = H - (H - waterLine(0)) * k;
      const g = ctx.createLinearGradient(0, top, 0, H);
      g.addColorStop(0, 'rgba(56,182,255,0.55)');
      g.addColorStop(1, 'rgba(11,83,148,0.8)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let x = 0; x <= W; x += 10) ctx.lineTo(x, top + Math.sin(x / 40 + clock * 3) * 6 + Math.sin(x / 13 + clock * 5) * 2);
      ctx.lineTo(W, H);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(230,251,255,0.8)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 10) {
        const y = top + Math.sin(x / 40 + clock * 3) * 6 + Math.sin(x / 13 + clock * 5) * 2;
        if (x) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();
    // The boat, and a swim-meter over everyone who has to keep swimming.
    snap.fighters.forEach((f, i) => {
      if (f.left || hiddenFrom(i, f)) return;
      if (snap.water && snap.water.boat === i) drawBoat(i, clock);
      else if (f.afloat && f.state !== 'ko') drawSwimMeter(i, f);
    });
  }

  function drawBoat(i, clock) {
    const p = feetOf(i);
    ctx.save();
    if (mode === 'ring') {
      ctx.translate(p.x, p.y);
      ctx.scale(fighterScale(), fighterScale());
      ctx.fillStyle = '#8a5523';
      ctx.beginPath();
      ctx.ellipse(0, 0, 44, 26, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#5b3410';
      ctx.lineWidth = 4;
      ctx.stroke();
    } else {
      const y = waterLine(0) + Math.sin(clock * 3) * 4;
      ctx.translate(p.x, y);
      ctx.fillStyle = '#8a5523';
      ctx.beginPath();
      ctx.moveTo(-110, -30);
      ctx.lineTo(110, -30);
      ctx.quadraticCurveTo(90, 30, 0, 32);
      ctx.quadraticCurveTo(-90, 30, -110, -30);
      ctx.fill();
      ctx.fillStyle = '#c8823c';
      ctx.fillRect(-110, -34, 220, 10);
      ctx.fillStyle = '#5b3410';
      for (const x of [-60, 0, 60]) ctx.fillRect(x - 2, -24, 4, 40);
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 16px Barlow, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('S.S. ' + (snap.fighters[i].name || '').toUpperCase().slice(0, 10), 0, 6);
    }
    ctx.restore();
  }

  /**
   * In the water without the boat: a big, unmissable "TYPE SWIM" (or "BOAT"
   * or "SWIM" while the boat's still up for grabs), the letters lighting up as
   * you type them, and how long till you sink.
   */
  function drawWaterPrompt() {
    const w = snap.water;
    const f = snap.fighters[me];
    if (!w || !f || f.state === 'ko' || f.left || w.boat === me || !f.afloat) return;
    const now = performance.now();
    const secs = f.afloat / G.TICK_RATE;
    const urgent = secs < 2.5;
    const typing = (f.typing || '').toLowerCase();
    const words = w.boat === null ? ['boat', 'swim'] : ['swim'];
    const cx = W / 2;
    const cy = mode === 'ring' && layout !== 'tall' ? H * 0.3 : H * 0.28;
    const size = Math.round(Math.min(W, H) * (urgent ? 0.16 : 0.13) * (1 + 0.05 * Math.sin(now / (urgent ? 70 : 160))));
    ctx.save();
    // Dim band behind so it reads over anything.
    ctx.fillStyle = urgent && Math.floor(now / 160) % 2 ? 'rgba(120,0,10,0.55)' : 'rgba(5,30,60,0.6)';
    ctx.fillRect(0, cy - size * 1.25, W, size * 2.15);
    ctx.textAlign = 'center';
    ctx.font = `700 ${Math.round(size * 0.28)}px Barlow, sans-serif`;
    ctx.fillStyle = '#e6fbff';
    ctx.fillText(words.length > 1 ? 'QUICK! TYPE' : 'KEEP TYPING', cx, cy - size * 0.85);
    // The word(s), letter by letter: typed letters lit up.
    ctx.font = `${size}px Bangers, Anton, Impact, sans-serif`;
    const gap = size * 0.6;
    const parts = [];
    words.forEach((word, k) => {
      if (k) parts.push({ text: 'or', small: true });
      const done = word.startsWith(typing) ? typing.length : 0;
      for (let n = 0; n < word.length; n++) parts.push({ text: word[n].toUpperCase(), lit: n < done });
    });
    const widths = parts.map((p2) => (p2.small ? size * 0.9 : gap));
    let x = cx - widths.reduce((a, b) => a + b, 0) / 2;
    parts.forEach((p2, n) => {
      const px = x + widths[n] / 2;
      x += widths[n];
      if (p2.small) {
        ctx.font = `700 ${Math.round(size * 0.32)}px Barlow, sans-serif`;
        ctx.fillStyle = '#bfeaff';
        ctx.fillText(p2.text, px, cy);
        ctx.font = `${size}px Bangers, Anton, Impact, sans-serif`;
        return;
      }
      ctx.lineWidth = size * 0.14;
      ctx.strokeStyle = '#06233f';
      ctx.strokeText(p2.text, px, cy + size * 0.32);
      ctx.fillStyle = p2.lit ? '#ffd23f' : '#5fd3ff';
      ctx.fillText(p2.text, px, cy + size * 0.32);
    });
    // Time left before you go under.
    ctx.font = `700 ${Math.round(size * 0.3)}px Barlow, sans-serif`;
    ctx.fillStyle = urgent ? '#ff6b6b' : '#e6fbff';
    ctx.fillText(`${secs.toFixed(1)}s till you sink`, cx, cy + size * 0.75);
    ctx.restore();
  }

  function drawSwimMeter(i, f) {
    const p = targetPos(i, 'head');
    const w = mode === 'ring' ? 40 : 70;
    const y = p.y - (mode === 'ring' ? 30 : 50);
    const k = clamp01(f.afloat / G.WATER_START_TICKS);
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(p.x - w / 2 - 2, y - 2, w + 4, 10);
    ctx.fillStyle = k < 0.35 && Math.floor(performance.now() / 120) % 2 ? '#ff4a4f' : '#5fd3ff';
    ctx.fillRect(p.x - w / 2, y, w * k, 6);
    if (i === me) {
      ctx.font = `${mode === 'ring' ? 16 : 22}px Bangers, Anton, Impact, sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#0b2a4a';
      ctx.strokeText('SWIM!', p.x, y - 8);
      ctx.fillStyle = '#e6fbff';
      ctx.fillText('SWIM!', p.x, y - 8);
    }
    ctx.restore();
  }

  // Briony's pies: the fruit inside, and what it looks like on your face.
  const PIE_COLOURS = {
    blueberry: { fill: '#4b3fb8', dark: '#2a1f6e', berry: '#2f2a8a', text: '#8f86ff' },
    raspberry: { fill: '#e0245e', dark: '#8f0f38', berry: '#ff4f7f', text: '#ff6f9a' },
  };
  const BALL_COLOURS = ['#ff3b5c', '#ffd23f', '#38b6ff'];

  /** A pie: a golden crust in a tin, fruit bubbling on top, a dollop of cream. */
  function drawPie(x, y, r, flavour, tilt) {
    const col = PIE_COLOURS[flavour] || PIE_COLOURS.raspberry;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt || 0);
    ctx.fillStyle = '#b8b8c4'; // the tin
    ctx.beginPath();
    ctx.ellipse(0, r * 0.25, r * 1.05, r * 0.45, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#d99a4a'; // crust
    ctx.beginPath();
    ctx.ellipse(0, 0, r, r * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = col.fill; // fruit
    ctx.beginPath();
    ctx.ellipse(0, -r * 0.05, r * 0.78, r * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = col.berry;
    for (let k = 0; k < 4; k++) {
      ctx.beginPath();
      ctx.arc((k - 1.5) * r * 0.35, -r * 0.08 + (k % 2) * r * 0.1, r * 0.12, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#fffaf0'; // cream on top
    ctx.beginPath();
    ctx.arc(0, -r * 0.3, r * 0.28, 0, Math.PI * 2);
    ctx.arc(-r * 0.2, -r * 0.2, r * 0.2, 0, Math.PI * 2);
    ctx.arc(r * 0.2, -r * 0.2, r * 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** Where a fighter's head is, on screen (for things drawn over them). */
  function headOf(i) {
    const f = snap.fighters[i];
    const d = display[i];
    const size = d.size || 1;
    if (mode === 'ring') return toScreen(d.x, d.y);
    return { x: d.x + f.facing * 8 * size, y: FLOOR - 222 * size };
  }

  /**
   * Briony's clown: a curly rainbow wig, a red nose, a ruff, and three balls
   * going up and over. Once the juggling's done a pie sits on each ball, and
   * off they go one by one.
   */
  function drawClowns(clock) {
    snap.fighters.forEach((f, i) => {
      if (!f.clown || hiddenFrom(i, f)) return;
      const ring = mode === 'ring';
      const size = display[i].size || 1;
      const h = headOf(i);
      const s = (ring ? 0.45 : 1) * size;
      const dir = ring ? 1 : f.facing;
      ctx.save();
      // The wig: puffs of colour each side of the head.
      const wig = ['#ff3b5c', '#ff9a3c', '#ffd23f', '#5fe07f', '#38b6ff', '#b388ff'];
      for (let k = 0; k < 6; k++) {
        const side = k % 2 ? 1 : -1;
        const a = (k >> 1) * 0.7 - 0.7;
        ctx.fillStyle = wig[k];
        ctx.beginPath();
        ctx.arc(h.x + side * (26 + 6 * Math.cos(a)) * s, h.y - 10 * s + a * 16 * s, 12 * s, 0, Math.PI * 2);
        ctx.fill();
      }
      if (!ring) {
        // A frilly ruff round the neck.
        ctx.fillStyle = '#ffffff';
        for (let k = 0; k < 7; k++) {
          ctx.beginPath();
          ctx.arc(h.x - dir * 6 * s + (k - 3) * 9 * s, h.y + 34 * s + (k % 2) * 4 * s, 8 * s, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // The red nose.
      ctx.fillStyle = '#ff1f3d';
      ctx.beginPath();
      ctx.arc(h.x + dir * (ring ? 10 : 20) * s, h.y + (ring ? 0 : 4 * s), 7 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.beginPath();
      ctx.arc(h.x + dir * (ring ? 8 : 18) * s, h.y + (ring ? -2 : 2) * s, 2 * s, 0, Math.PI * 2);
      ctx.fill();
      // The balls, going round in a loop above the head.
      const left = G.PIES - f.clown.thrown;
      const pies = f.clown.t >= G.JUGGLE_TICKS - 12;
      for (let k = 0; k < left; k++) {
        const a = clock * 7 + (k / G.PIES) * Math.PI * 2;
        const bx = h.x + Math.cos(a) * 34 * s;
        const by = h.y - (ring ? 0 : 70 * s) + Math.sin(a) * (ring ? 34 : 40) * s - (ring ? 0 : Math.abs(Math.cos(a)) * 20 * s);
        ctx.fillStyle = BALL_COLOURS[k % BALL_COLOURS.length];
        ctx.beginPath();
        ctx.arc(bx, by, 9 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.6)';
        ctx.beginPath();
        ctx.arc(bx - 3 * s, by - 3 * s, 3 * s, 0, Math.PI * 2);
        ctx.fill();
        if (pies) drawPie(bx, by - 12 * s, 13 * s, k % 2 ? 'raspberry' : 'blueberry', 0);
      }
      ctx.restore();
    });
  }

  /** Briony's pies in flight, spinning a little, at head height. */
  function drawPies(clock) {
    for (const p of snap.pies || []) {
      const owner = snap.fighters[p.owner];
      if (owner && hiddenFrom(p.owner, owner)) continue;
      const ring = mode === 'ring';
      const q = ring ? toScreen(p.x, p.y) : { x: p.x, y: FLOOR - 222 };
      drawPie(q.x, q.y, ring ? 12 : 22, p.flavour, Math.sin(clock * 12) * 0.25 + (ring ? 0 : p.dx * 0.3));
    }
  }

  /** A pie in the face: fruit and cream splattered over the head, dripping. */
  function drawPieFaces(clock) {
    snap.fighters.forEach((f, i) => {
      if (!f.pieFace || hiddenFrom(i, f)) return;
      const col = PIE_COLOURS[f.pieFlavour] || PIE_COLOURS.raspberry;
      const ring = mode === 'ring';
      const size = display[i].size || 1;
      const s = (ring ? 0.45 : 1) * size;
      const h = headOf(i);
      ctx.save();
      if (f.pieFace < 40) ctx.globalAlpha *= f.pieFace / 40;
      // Cream first, then the fruit on top of it.
      ctx.fillStyle = '#fffaf0';
      ctx.beginPath();
      ctx.arc(h.x, h.y, 24 * s, 0, Math.PI * 2);
      ctx.arc(h.x - 14 * s, h.y + 10 * s, 12 * s, 0, Math.PI * 2);
      ctx.arc(h.x + 16 * s, h.y - 8 * s, 11 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = col.fill;
      ctx.beginPath();
      ctx.arc(h.x + 2 * s, h.y - 2 * s, 16 * s, 0, Math.PI * 2);
      ctx.arc(h.x - 12 * s, h.y - 12 * s, 8 * s, 0, Math.PI * 2);
      ctx.arc(h.x + 14 * s, h.y + 10 * s, 7 * s, 0, Math.PI * 2);
      ctx.fill();
      // Berries stuck on.
      for (let k = 0; k < 5; k++) {
        const a = k * 1.3;
        ctx.fillStyle = col.berry;
        ctx.beginPath();
        ctx.arc(h.x + Math.cos(a) * 14 * s, h.y + Math.sin(a) * 12 * s, 4.5 * s, 0, Math.PI * 2);
        ctx.fill();
      }
      if (!ring) {
        // Juice dripping down.
        ctx.fillStyle = col.dark;
        for (let k = 0; k < 3; k++) {
          const q = (clock * 0.6 + k / 3) % 1;
          ctx.beginPath();
          ctx.ellipse(h.x + (k - 1) * 12 * s, h.y + (16 + q * 40) * s, 3 * s, 5 * s, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    });
  }

  /**
   * Paul at the piano: an upright piano in front of him, his hands going on
   * the keys, and notes drifting off it.
   */
  function drawPianos(clock) {
    snap.fighters.forEach((f, i) => {
      if (!f.piano || hiddenFrom(i, f)) return;
      const ring = mode === 'ring';
      const size = display[i].size || 1;
      const feet = feetOf(i);
      ctx.save();
      let keys; // where the keyboard is, for the notes to come off
      if (ring) {
        const a = f.angle || 0;
        ctx.translate(feet.x, feet.y);
        ctx.rotate(a);
        ctx.translate(30 * size, 0);
        ctx.scale(size, size);
        ctx.fillStyle = '#1b1b22'; // the piano, from above
        ctx.fillRect(0, -30, 22, 60);
        ctx.fillStyle = '#f4f0e6';
        ctx.fillRect(-8, -28, 9, 56);
        ctx.fillStyle = '#111';
        for (let k = 0; k < 7; k++) ctx.fillRect(-8, -26 + k * 8, 5, 4);
        ctx.restore();
        ctx.save();
        keys = { x: feet.x + Math.cos(a) * 30 * size, y: feet.y + Math.sin(a) * 30 * size };
      } else {
        const dir = f.facing;
        const x = feet.x + dir * 100 * size;
        ctx.translate(x, feet.y);
        ctx.scale(dir * size, size);
        // Upright piano, keyboard towards him.
        ctx.fillStyle = '#1b1b22';
        ctx.fillRect(-10, -150, 70, 150);
        ctx.fillStyle = '#2c2c38';
        ctx.fillRect(-4, -142, 58, 50);
        ctx.fillStyle = '#1b1b22';
        ctx.fillRect(-36, -100, 40, 14); // the keybed
        ctx.fillStyle = '#f4f0e6';
        ctx.fillRect(-36, -104, 40, 8);
        ctx.fillStyle = '#111';
        for (let k = 0; k < 5; k++) ctx.fillRect(-34 + k * 8, -104, 4, 4);
        ctx.fillRect(-32, -86, 6, 86); // a leg
        // A candle on top, for bedtime.
        ctx.fillStyle = '#fff2c4';
        ctx.fillRect(40, -166, 6, 16);
        ctx.fillStyle = `rgba(255,200,80,${0.75 + 0.25 * Math.sin(clock * 17)})`;
        ctx.beginPath();
        ctx.ellipse(43, -172, 3.5, 6, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        ctx.save();
        keys = { x: x - dir * 16 * size, y: feet.y - 110 * size };
      }
      // The notes, floating up and away, wobbling.
      ctx.textAlign = 'center';
      ctx.font = `${Math.round((ring ? 18 : 30) * size)}px serif`;
      for (let k = 0; k < 4; k++) {
        const q = (clock * 0.7 + k / 4) % 1;
        ctx.globalAlpha = 1 - q;
        ctx.fillStyle = ['#b9a6ff', '#ffffff', '#c9d6ff', '#ffd6f5'][k];
        const drift = (ring ? 40 : 90) * q * size;
        ctx.fillText(k % 2 ? '♫' : '♪', keys.x + Math.sin(clock * 3 + k) * 14 + (ring ? 0 : f.facing * drift), keys.y - (ring ? drift : 80 * q * size));
      }
      ctx.restore();
    });
  }

  /** Sent to sleep by the lullaby: a floppy nightcap with a bobble. */
  function drawNightcaps(clock) {
    snap.fighters.forEach((f, i) => {
      if (!f.asleep || hiddenFrom(i, f)) return;
      const ring = mode === 'ring';
      const size = display[i].size || 1;
      const s = (ring ? 0.45 : 1) * size;
      const h = headOf(i);
      if (!ring) h.y -= 8 * s; // sits on top, clear of the eyes
      const dir = ring ? 1 : -f.facing; // flops down the back
      const sway = Math.sin(clock * 1.5) * 4 * s;
      ctx.save();
      ctx.fillStyle = '#5a6fd6';
      ctx.beginPath();
      ctx.moveTo(h.x - 22 * s, h.y - 12 * s);
      ctx.quadraticCurveTo(h.x, h.y - 50 * s, h.x + dir * 40 * s + sway, h.y - 6 * s);
      ctx.lineTo(h.x + 22 * s, h.y - 14 * s);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(h.x - 23 * s, h.y - 18 * s, 46 * s, 8 * s);
      ctx.beginPath();
      ctx.arc(h.x + dir * 40 * s + sway, h.y - 6 * s, 7 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
  }

  /** Supercalifragilisticexpialidocious: a golden shield, sparkling in all colours. */
  function invincibleAura(cx, cy, r, clock) {
    ctx.save();
    const g = ctx.createRadialGradient(cx, cy, r * 0.55, cx, cy, r);
    g.addColorStop(0, 'rgba(255,210,63,0)');
    g.addColorStop(1, 'rgba(255,210,63,0.3)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(255,226,120,${0.55 + 0.35 * Math.sin(clock * 6)})`;
    ctx.lineWidth = 4;
    ctx.stroke();
    for (let k = 0; k < 8; k++) {
      const a = -clock * 1.5 + (k / 8) * Math.PI * 2;
      ctx.fillStyle = `hsl(${(k * 45 + clock * 120) % 360}, 95%, 65%)`;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, r > 80 ? 5 : 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /** Bear's honey in flight: a wobbling golden blob arcing over. */
  function drawHoney(clock) {
    for (const h of snap.honey || []) {
      const owner = snap.fighters[h.owner];
      if (owner && hiddenFrom(h.owner, owner)) continue;
      const ring = mode === 'ring';
      const p = ring ? toScreen(h.x, h.y) : { x: h.x, y: FLOOR - 150 };
      const r = ring ? 10 : 16;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(clock * 6);
      ctx.fillStyle = '#e09a0b';
      ctx.beginPath();
      ctx.ellipse(0, 0, r * (1.1 + 0.1 * Math.sin(clock * 20)), r * 0.9, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f5b415';
      ctx.beginPath();
      ctx.ellipse(-r * 0.15, -r * 0.15, r * 0.8, r * 0.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.beginPath();
      ctx.arc(-r * 0.35, -r * 0.35, r * 0.22, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  /**
   * A dragon's fire: a flickering cone of flame from (x, y) along (dx, dy),
   * growing out to `len` as the breath comes, dying back as it ends.
   */
  function dragonFire(x, y, dx, dy, len, prog, clock, k) {
    const grow = prog.phase === 'startup' ? prog.p : prog.phase === 'active' ? 1 : prog.p;
    if (grow <= 0.02) return;
    const L = len * (prog.phase === 'recovery' ? 1 : grow);
    ctx.save();
    ctx.globalAlpha *= prog.phase === 'recovery' ? grow : 1;
    ctx.translate(x, y);
    ctx.rotate(Math.atan2(dy, dx));
    for (const [w, c3] of [[1, 'rgba(255,90,20,0.75)'], [0.65, 'rgba(255,170,30,0.85)'], [0.3, 'rgba(255,240,150,0.95)']]) {
      ctx.fillStyle = c3;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      for (let n = 0; n <= 12; n++) {
        const q = n / 12;
        ctx.lineTo(L * q, -((8 + 40 * q) * (1 - q ** 5)) * w * k - Math.sin(clock * 40 + n) * 5 * k * (1 - q));
      }
      for (let n = 12; n >= 0; n--) {
        const q = n / 12;
        ctx.lineTo(L * q, ((8 + 40 * q) * (1 - q ** 5)) * w * k + Math.sin(clock * 37 + n) * 5 * k * (1 - q));
      }
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  /** On fire: flames licking up off them. */
  function drawBurning(clock) {
    snap.fighters.forEach((f, i) => {
      if (!f.burn || hiddenFrom(i, f)) return;
      const p = feetOf(i);
      const ring = mode === 'ring';
      const size = display[i].size || 1;
      ctx.save();
      for (let k = 0; k < 7; k++) {
        const q = (clock * 1.5 + k / 7) % 1;
        const x = ring ? p.x + Math.cos(k * 2.4 + clock) * 22 * size : p.x + (k - 3) * 14 * size;
        const y = ring ? p.y + Math.sin(k * 2.4 + clock) * 22 * size - q * 20 : p.y - (40 + q * 170) * size;
        const r = (ring ? 9 : 20) * size * (1 - q * 0.6);
        ctx.fillStyle = `rgba(255,${Math.round(90 + 130 * q)},20,${0.95 * (1 - q * 0.8)})`;
        ctx.beginPath();
        ctx.ellipse(x, y, r * 0.7, r, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    });
  }

  /** Napping: Zzz floating up off them. */
  function drawNaps() {
    snap.fighters.forEach((f, i) => {
      if (!(f.nap || f.asleep) || hiddenFrom(i, f) || Math.random() > 0.06) return;
      const p = targetPos(i, 'head');
      texts.push({ x: p.x + 20 + Math.random() * 20, y: p.y - (mode === 'ring' ? 20 : 40), text: Math.random() < 0.5 ? 'z' : 'Z',
        color: '#c9d6ff', size: mode === 'ring' ? 18 : 30, life: 50 });
    });
  }

  /** Stuck in Bear's honey: golden drips down them and a puddle round their feet. */
  function drawSticky(clock) {
    snap.fighters.forEach((f, i) => {
      if (!f.sticky || hiddenFrom(i, f)) return;
      const p = feetOf(i);
      const size = display[i].size || 1;
      const ring = mode === 'ring';
      ctx.save();
      if (f.sticky < 40) ctx.globalAlpha *= f.sticky / 40;
      ctx.fillStyle = 'rgba(224,154,11,0.55)';
      ctx.beginPath();
      ctx.ellipse(p.x, p.y + (ring ? 0 : 2), (ring ? 32 : 70) * size, (ring ? 32 : 12) * size, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f5b415';
      const drips = ring ? 6 : 5;
      for (let k = 0; k < drips; k++) {
        const q = (clock * 0.5 + k / drips) % 1;
        let x; let y;
        if (ring) {
          const a = (k / drips) * Math.PI * 2 + clock * 0.3;
          x = p.x + Math.cos(a) * 20 * size;
          y = p.y + Math.sin(a) * 20 * size;
        } else {
          x = p.x + (k - 2) * 14 * size;
          y = p.y - (220 - q * 200) * size;
        }
        ctx.beginPath();
        ctx.ellipse(x, y, 4 * size, 7 * size, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    });
  }

  function drawBolts(clock) {
    for (const b of snap.bolts || []) {
      const owner = snap.fighters[b.owner];
      if (owner && hiddenFrom(b.owner, owner)) continue;
      const ring = mode === 'ring';
      const p = ring ? toScreen(b.x, b.y) : { x: b.x, y: FLOOR - 160 };
      const back = ring ? { x: -b.dx, y: -b.dy } : { x: -Math.sign(b.dx || 1), y: 0 };
      const len = ring ? 70 : 130;
      const tail = { x: p.x + back.x * len, y: p.y + back.y * len };
      const g = ctx.createLinearGradient(tail.x, tail.y, p.x, p.y);
      g.addColorStop(0, 'rgba(127,243,255,0)');
      g.addColorStop(1, 'rgba(200,250,255,0.9)');
      ctx.save();
      ctx.strokeStyle = g;
      ctx.lineCap = 'round';
      ctx.lineWidth = ring ? 10 : 16;
      ctx.beginPath();
      ctx.moveTo(tail.x, tail.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      const r = (ring ? 10 : 16) * (1 + 0.12 * Math.sin(clock * 30));
      const glow = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, r * 2.4);
      glow.addColorStop(0, 'rgba(255,255,255,1)');
      glow.addColorStop(0.35, 'rgba(160,245,255,0.9)');
      glow.addColorStop(1, 'rgba(127,243,255,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * 2.4, 0, Math.PI * 2);
      ctx.fill();
      // A spinning snowflake in the middle.
      ctx.translate(p.x, p.y);
      ctx.rotate(clock * 8);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      for (let k = 0; k < 3; k++) {
        ctx.rotate(Math.PI / 3);
        ctx.beginPath();
        ctx.moveTo(-r, 0);
        ctx.lineTo(r, 0);
        ctx.stroke();
      }
      ctx.restore();
      if (Math.random() < 0.6) {
        effects.push({ x: p.x + back.x * 20 + (Math.random() - 0.5) * 14, y: p.y + (Math.random() - 0.5) * 14,
          vx: back.x * 1.5, vy: -0.5, life: 16, color: Math.random() < 0.5 ? '#ffffff' : '#bff8ff' });
      }
    }
  }

  /**
   * Daniel's spikes: a ring of green-tipped steel spikes all round them,
   * turning slowly and pulsing, that flashes red-hot just after it bites.
   */
  function drawSpikes(i, f, clock) {
    const ring = mode === 'ring';
    const size = display[i].size || 1;
    const d = display[i];
    let cx; let cy; let rx; let ry;
    if (ring) {
      const p = toScreen(d.x, d.y);
      cx = p.x; cy = p.y; rx = ry = 34 * fighterScale() * size;
    } else {
      cx = d.x; cy = FLOOR - 118 * size; rx = 72 * size; ry = 128 * size;
    }
    const n = ring ? 14 : 18;
    const pulse = 1 + 0.08 * Math.sin(clock * 9);
    const hot = clamp01((d.spikedAt ? 1 - (performance.now() - d.spikedAt) / 400 : 0));
    const fading = f.spiky < 40 ? 0.35 + 0.65 * Math.abs(Math.sin(clock * 12)) : 1; // flickers as it wears off
    ctx.save();
    ctx.globalAlpha *= fading;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + clock * 0.8;
      const ox = Math.cos(a);
      const oy = Math.sin(a);
      const bx = cx + ox * rx;
      const by = cy + oy * ry;
      const len = (ring ? 13 : 22) * pulse * size;
      const w = (ring ? 5 : 8) * size;
      // Perpendicular, for the base of the spike.
      const px = -oy;
      const py = ox;
      const g = ctx.createLinearGradient(bx, by, bx + ox * len, by + oy * len);
      g.addColorStop(0, '#8a96a8');
      g.addColorStop(0.6, '#e6ecf2');
      g.addColorStop(1, hot > 0 ? '#ff4a4f' : '#b6e24a');
      ctx.fillStyle = g;
      ctx.strokeStyle = 'rgba(20,24,30,0.8)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(bx + px * w, by + py * w);
      ctx.lineTo(bx + ox * len, by + oy * len);
      ctx.lineTo(bx - px * w, by - py * w);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Three white claws sticking out of the front of a glove (+x is forward). */
  /**
   * Ludo's sword: a steel blade with a gold cross-guard, from a glove at
   * (x, y) at angle a (0 is straight forward). Flickers as it wears off.
   */
  function sword(x, y, a, len, fading, k = 1) {
    ctx.save();
    if (fading && Math.floor(performance.now() / 90) % 2) ctx.globalAlpha *= 0.4;
    ctx.translate(x, y);
    ctx.rotate(a);
    // Hilt and cross-guard.
    ctx.fillStyle = '#5b3410';
    ctx.fillRect(-14 * k, -3 * k, 14 * k, 6 * k);
    ctx.fillStyle = '#e6b422';
    ctx.fillRect(4 * k, -12 * k, 6 * k, 24 * k);
    // Blade, with a bright edge and a point.
    const g2 = ctx.createLinearGradient(0, -5 * k, 0, 5 * k);
    g2.addColorStop(0, '#ffffff');
    g2.addColorStop(0.5, '#cfd8e3');
    g2.addColorStop(1, '#7d8a9c');
    ctx.fillStyle = g2;
    ctx.beginPath();
    ctx.moveTo(10 * k, -5 * k);
    ctx.lineTo(len - 14 * k, -5 * k);
    ctx.lineTo(len, 0);
    ctx.lineTo(len - 14 * k, 5 * k);
    ctx.lineTo(10 * k, 5 * k);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(30,40,55,0.7)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  function claws(g, k) {
    ctx.save();
    ctx.fillStyle = '#fbf7ea';
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 1;
    for (const dy of [-9, 0, 9]) {
      ctx.beginPath();
      ctx.moveTo(g.x + 10 * k, g.y + dy * k - 4 * k);
      ctx.quadraticCurveTo(g.x + 30 * k, g.y + dy * k - 2 * k, g.x + 36 * k, g.y + dy * k + 6 * k);
      ctx.lineTo(g.x + 10 * k, g.y + dy * k + 4 * k);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  const CHESS_NAMES = { pawn: 'Pawn', knight: 'Knight', bishop: 'Bishop', rook: 'Rook', queen: 'Queen', king: 'King' };
  const CHESS_GLYPHS = { pawn: '♟', knight: '♞', bishop: '♝', rook: '♜', queen: '♛', king: '♚' };
  const CHESS_TIPS = {
    pawn: '3 HITS TO PROMOTE', knight: 'LEAPS OVER GUARDS', bishop: 'HITS HEAL YOU',
    rook: "CAN'T BE MOVED", queen: 'ALL-POWERFUL', king: "CAN'T BE TAKEN",
  };

  /**
   * Tony's chess piece, side on, standing on the floor at (0, 0) and `h`
   * tall, facing +x: in the fighter's colours, with a pair of eyes.
   */
  function chessPiece(piece, h, c, hurt, fading) {
    const u = h / 10;
    const fill = hurt ? '#ffffff' : c.trunks;
    ctx.save();
    if (fading) ctx.globalAlpha *= 0.55;
    ctx.fillStyle = fill;
    ctx.strokeStyle = c.gloveDark;
    ctx.lineWidth = 4;
    ctx.lineJoin = 'round';
    const shape = (draw) => { ctx.beginPath(); draw(); ctx.fill(); ctx.stroke(); };
    // Every piece stands on the same round base.
    shape(() => {
      ctx.moveTo(-2.7 * u, 0);
      ctx.lineTo(2.7 * u, 0);
      ctx.quadraticCurveTo(2.9 * u, -0.9 * u, 2.1 * u, -1.1 * u);
      ctx.lineTo(-2.1 * u, -1.1 * u);
      ctx.quadraticCurveTo(-2.9 * u, -0.9 * u, -2.7 * u, 0);
    });
    // A body tapering up to a neck at `top`, `w` wide there.
    const body = (top, w) => shape(() => {
      ctx.moveTo(-1.9 * u, -1.1 * u);
      ctx.quadraticCurveTo(-w * u, -top * 0.55 * u, -w * u, -top * u);
      ctx.lineTo(w * u, -top * u);
      ctx.quadraticCurveTo(w * u, -top * 0.55 * u, 1.9 * u, -1.1 * u);
    });
    const collar = (y, w) => shape(() => ctx.ellipse(0, -y * u, w * u, 0.45 * u, 0, 0, Math.PI * 2));
    let eyeY = -6.6;
    if (piece === 'pawn') {
      body(5.6, 0.9);
      collar(5.7, 1.7);
      shape(() => ctx.arc(0, -7.7 * u, 1.9 * u, 0, Math.PI * 2));
      eyeY = -7.8;
    } else if (piece === 'rook') {
      shape(() => ctx.rect(-1.7 * u, -7.6 * u, 3.4 * u, 6.5 * u));
      shape(() => {
        // The battlements: three teeth along the top.
        ctx.moveTo(-2.3 * u, -7.4 * u);
        ctx.lineTo(-2.3 * u, -10 * u);
        for (const [x, y] of [[-1.4, -10], [-1.4, -9.2], [-0.45, -9.2], [-0.45, -10], [0.45, -10], [0.45, -9.2], [1.4, -9.2], [1.4, -10], [2.3, -10]]) ctx.lineTo(x * u, y * u);
        ctx.lineTo(2.3 * u, -7.4 * u);
        ctx.closePath();
      });
      eyeY = -6.4;
    } else if (piece === 'bishop') {
      body(6.2, 0.8);
      collar(6.3, 1.6);
      shape(() => ctx.ellipse(0, -8.1 * u, 1.45 * u, 1.9 * u, 0, 0, Math.PI * 2));
      shape(() => ctx.arc(0, -10.2 * u, 0.45 * u, 0, Math.PI * 2));
      ctx.beginPath(); // the mitre's slit
      ctx.moveTo(0.2 * u, -9.2 * u);
      ctx.lineTo(1.2 * u, -8 * u);
      ctx.stroke();
      eyeY = -7.6;
    } else if (piece === 'knight') {
      shape(() => {
        // A horse's head and neck, looking forward.
        ctx.moveTo(-1.9 * u, -1.1 * u);
        ctx.quadraticCurveTo(-2.4 * u, -5 * u, -1.2 * u, -8.6 * u);
        ctx.lineTo(-0.6 * u, -9.9 * u); // the ear
        ctx.lineTo(0.1 * u, -8.9 * u);
        ctx.quadraticCurveTo(1.9 * u, -8.4 * u, 2.9 * u, -6.3 * u); // down the nose
        ctx.quadraticCurveTo(3.1 * u, -5.3 * u, 2.3 * u, -5.1 * u); // the muzzle
        ctx.quadraticCurveTo(1 * u, -5.6 * u, 0.4 * u, -5.2 * u);
        ctx.quadraticCurveTo(1.8 * u, -3 * u, 1.9 * u, -1.1 * u);
        ctx.closePath();
      });
      ctx.strokeStyle = c.gloveDark; // the mane
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(-1.3 * u, -8.3 * u);
      ctx.quadraticCurveTo(-2.1 * u, -5 * u, -1.7 * u, -1.6 * u);
      ctx.stroke();
      eyeY = -7.4;
    } else {
      body(6.6, 0.9);
      collar(6.7, 1.8);
      collar(7.3, 1.3);
      // A crown: the queen's points with pearls, the king's band and cross.
      ctx.fillStyle = '#f4c542';
      ctx.strokeStyle = '#a8801a';
      if (piece === 'queen') {
        shape(() => {
          ctx.moveTo(-1.4 * u, -7.6 * u);
          for (const [x, y] of [[-2, -9.8], [-0.9, -8.6], [0, -10.2], [0.9, -8.6], [2, -9.8], [1.4, -7.6]]) ctx.lineTo(x * u, y * u);
          ctx.closePath();
        });
        for (const x of [-2, 0, 2]) shape(() => ctx.arc(x * u, (x ? -9.9 : -10.3) * u, 0.35 * u, 0, Math.PI * 2));
      } else {
        shape(() => {
          ctx.moveTo(-1.5 * u, -7.6 * u);
          ctx.lineTo(-1.8 * u, -9.3 * u);
          ctx.quadraticCurveTo(0, -8.7 * u, 1.8 * u, -9.3 * u);
          ctx.lineTo(1.5 * u, -7.6 * u);
          ctx.closePath();
        });
        shape(() => {
          ctx.rect(-0.25 * u, -10.9 * u, 0.5 * u, 1.8 * u);
          ctx.rect(-0.75 * u, -10.4 * u, 1.5 * u, 0.5 * u);
        });
      }
      eyeY = -6.1;
    }
    // A highlight down one side, and the eyes looking forward.
    ctx.fillStyle = 'rgba(255,255,255,0.2)';
    ctx.fillRect(-1.2 * u, -5.5 * u, 0.5 * u, 4 * u);
    ctx.fillStyle = '#ffffff';
    for (const x of [0.4, 1.3]) {
      ctx.beginPath();
      ctx.arc((piece === 'knight' ? x + 0.4 : x - 0.8) * u, eyeY * u, 0.32 * u, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#111';
    for (const x of [0.5, 1.4]) {
      ctx.beginPath();
      ctx.arc((piece === 'knight' ? x + 0.4 : x - 0.8) * u, eyeY * u, 0.16 * u, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /** Leo's lion: a shaggy golden mane round the head. */
  function lionMane(x, y, r, clock) {
    ctx.save();
    const n = 16;
    for (let layer = 0; layer < 2; layer++) {
      ctx.fillStyle = layer ? '#e3a43a' : '#a8601a';
      ctx.beginPath();
      for (let k = 0; k <= n * 2; k++) {
        const a = (k / (n * 2)) * Math.PI * 2;
        const rr = (k % 2 ? r * 0.72 : r) * (layer ? 0.82 : 1) + Math.sin(clock * 6 + k) * 1.5;
        ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  const slashes = []; // Leo's claw marks, for a moment
  const swooshes = []; // Ludo's sword arcs

  function drawSwooshes() {
    for (let k = swooshes.length - 1; k >= 0; k--) {
      const w = swooshes[k];
      ctx.save();
      ctx.globalAlpha = w.life / 16;
      ctx.strokeStyle = '#ffffff';
      ctx.lineCap = 'round';
      for (const [lw, c3] of [[10, 'rgba(160,200,255,0.4)'], [3, '#ffffff']]) {
        ctx.strokeStyle = c3;
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.arc(w.x - w.dir * w.r * 0.4, w.y, w.r, -1.2, 1.2);
        ctx.stroke();
      }
      ctx.restore();
      if (--w.life <= 0) swooshes.splice(k, 1);
    }
  }
  const bats = []; // flapping off a new vampire

  function drawBats(clock) {
    for (let k = bats.length - 1; k >= 0; k--) {
      const b = bats[k];
      b.r += 2.4;
      b.a += 0.05;
      const x = b.x + Math.cos(b.a) * b.r;
      const y = b.y + Math.sin(b.a) * b.r * 0.5 - (70 - b.life);
      const wing = Math.sin(clock * 30 + k) * 6;
      ctx.save();
      ctx.globalAlpha = Math.min(1, b.life / 15);
      ctx.fillStyle = '#16070d';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x - 8, y - 8 - wing, x - 16, y - wing);
      ctx.quadraticCurveTo(x - 9, y + 1, x, y + 4);
      ctx.quadraticCurveTo(x + 9, y + 1, x + 16, y - wing);
      ctx.quadraticCurveTo(x + 8, y - 8 - wing, x, y);
      ctx.fill();
      ctx.restore();
      if (--b.life <= 0) bats.splice(k, 1);
    }
  }

  function drawSlashes() {
    for (let k = slashes.length - 1; k >= 0; k--) {
      const sl = slashes[k];
      ctx.save();
      ctx.globalAlpha = Math.min(1, sl.life / 10);
      ctx.translate(sl.x, sl.y);
      ctx.rotate(-0.6);
      for (let n = -1; n <= 1; n++) {
        for (const [w, color] of [[7, 'rgba(255,90,40,0.45)'], [3, '#ffffff']]) {
          ctx.strokeStyle = color;
          ctx.lineWidth = w;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(-sl.len / 2 + n * 4, n * 12);
          ctx.quadraticCurveTo(0, n * 12 - 8, sl.len / 2 + n * 4, n * 12);
          ctx.stroke();
        }
      }
      ctx.restore();
      if (--sl.life <= 0) slashes.splice(k, 1);
    }
  }

  /** Jay's vampire draining: red drops streaming from one to the other. */
  function bloodStream(from, to) {
    for (let k = 0; k < 14; k++) {
      const q = Math.random();
      effects.push({ x: from.x + (to.x - from.x) * q * 0.3, y: from.y + (to.y - from.y) * q * 0.3,
        vx: (to.x - from.x) / 18 + (Math.random() - 0.5), vy: (to.y - from.y) / 18 - 2 + (Math.random() - 0.5),
        life: 18 + Math.random() * 6, color: Math.random() < 0.6 ? '#c2102a' : '#ff4a5a' });
    }
  }

  /** Shaan's shrink ray: a wobbly pink beam from one to the other. */
  function drawRays() {
    for (let k = rays.length - 1; k >= 0; k--) {
      const r = rays[k];
      const dx = r.x1 - r.x0;
      const dy = r.y1 - r.y0;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      ctx.save();
      ctx.globalAlpha = Math.min(1, r.life / 10);
      for (const [w, color] of [[14, 'rgba(255,106,213,0.35)'], [5, '#ff6ad5'], [2, '#ffffff']]) {
        ctx.strokeStyle = color;
        ctx.lineWidth = w;
        ctx.beginPath();
        for (let n = 0; n <= 20; n++) {
          const q = n / 20;
          const wob = Math.sin(q * 18 + r.life) * 8 * Math.sin(q * Math.PI);
          const x = r.x0 + dx * q + nx * wob;
          const y = r.y0 + dy * q + ny * wob;
          if (n) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        }
        ctx.stroke();
      }
      // Rings shrinking in on the target.
      ctx.strokeStyle = '#ffb3ee';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(r.x1, r.y1, 10 + r.life * 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      if (--r.life <= 0) rays.splice(k, 1);
    }
  }

  /** Parimal's car, with whoever's driving it sat in it. */
  function drawCar(i, f, clock) {
    const c = PALETTE[i];
    const p = feetOf(i);
    const ring = mode === 'ring';
    // Exhaust behind it.
    if (Math.random() < 0.7) {
      const back = ring ? { x: -f.car.dx, y: -f.car.dy } : { x: -Math.sign(f.car.dx || 1), y: 0 };
      const ex = p.x + back.x * (ring ? 40 : 120);
      const ey = (ring ? p.y + back.y * 40 : p.y - 30);
      effects.push({ x: ex, y: ey, vx: back.x * 2 + (Math.random() - 0.5), vy: -1.5 - Math.random(), life: 18, color: Math.random() < 0.5 ? '#9aa7bd' : '#d9e2f0' });
    }
    ctx.save();
    ctx.translate(p.x, p.y);
    // Revving: shaking on the spot, puffing smoke.
    if (f.car.rev) {
      ctx.translate((Math.random() - 0.5) * 4, (Math.random() - 0.5) * 3);
      if (Math.random() < 0.5) puff(p.x - (ring ? f.car.dx * 30 : Math.sign(f.car.dx || 1) * 110), ring ? p.y - f.car.dy * 30 : p.y - 25, false);
    }
    if (ring) {
      ctx.rotate(Math.atan2(f.car.dy, f.car.dx));
      ctx.scale(fighterScale(), fighterScale());
      // Wheels, body, windscreen, and the driver's head.
      ctx.fillStyle = '#111';
      for (const [wx, wy] of [[-24, -22], [20, -22], [-24, 22], [20, 22]]) ctx.fillRect(wx - 7, wy - 5, 14, 10);
      ctx.fillStyle = c.glove;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(-38, -22, 76, 44, 12) : ctx.rect(-38, -22, 76, 44);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillRect(-30, -18, 60, 6);
      ctx.fillStyle = '#9fd4ff';
      ctx.fillRect(10, -16, 12, 32);
      ctx.fillStyle = c.hair;
      ctx.beginPath();
      ctx.arc(-6, 0, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffe14d';
      ctx.fillRect(34, -18, 5, 8);
      ctx.fillRect(34, 10, 5, 8);
    } else {
      const dir = f.car.dx >= 0 ? 1 : -1;
      ctx.scale(dir, 1);
      const bounce = Math.sin(clock * 40) * 2;
      ctx.translate(0, bounce);
      // Speed lines behind.
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 3;
      for (const ly of [-40, -70, -100]) {
        ctx.beginPath();
        ctx.moveTo(-150 - Math.random() * 40, ly);
        ctx.lineTo(-115, ly);
        ctx.stroke();
      }
      // Body.
      ctx.fillStyle = c.glove;
      ctx.beginPath();
      ctx.moveTo(-110, -20);
      ctx.lineTo(-110, -70);
      ctx.lineTo(-60, -75);
      ctx.lineTo(-35, -120);
      ctx.lineTo(40, -120);
      ctx.lineTo(70, -78);
      ctx.lineTo(110, -70);
      ctx.lineTo(115, -20);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = c.gloveDark;
      ctx.fillRect(-110, -32, 225, 12);
      // Window, with the driver in it.
      ctx.fillStyle = '#9fd4ff';
      ctx.beginPath();
      ctx.moveTo(-25, -78);
      ctx.lineTo(-10, -112);
      ctx.lineTo(34, -112);
      ctx.lineTo(56, -78);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = c.skin;
      ctx.beginPath();
      ctx.arc(12, -96, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = c.hair;
      ctx.beginPath();
      ctx.arc(10, -104, 14, Math.PI, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#111';
      ctx.fillRect(18, -98, 4, 4);
      // Headlight, and wheels spinning.
      ctx.fillStyle = '#ffe14d';
      ctx.fillRect(104, -62, 10, 12);
      for (const wx of [-65, 70]) {
        ctx.save();
        ctx.translate(wx, -18);
        ctx.fillStyle = '#111';
        ctx.beginPath();
        ctx.arc(0, 0, 22, 0, Math.PI * 2);
        ctx.fill();
        ctx.rotate(clock * 30);
        ctx.fillStyle = '#9aa7bd';
        ctx.fillRect(-12, -3, 24, 6);
        ctx.fillRect(-3, -12, 6, 24);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  /** Under the fighters: banana skins, and zoom trails. */
  function drawSurprisesUnder(clock) {
    snap.fighters.forEach((f, i) => {
      if (hiddenFrom(i, f)) return;
      const d = display[i];
      // Zoom: a streak behind them from where they've just been.
      d.trail = d.trail || [];
      const here = feetOf(i);
      const speedy = f.fast || f.turbo || f.shoes || f.charge || (f.rugby && f.state === 'walk');
      if (speedy) d.trail.push({ x: here.x, y: here.y });
      if (!speedy || d.trail.length > (f.turbo ? 14 : 9)) d.trail.shift();
      if (speedy && d.trail.length > 1) {
        const tail = d.trail[0];
        const rows = mode === 'ring' ? [0] : [-70, -130, -190];
        ctx.lineCap = 'round';
        for (const r of rows) {
          const g = ctx.createLinearGradient(tail.x, tail.y + r, here.x, here.y + r);
          g.addColorStop(0, 'rgba(255,177,59,0)');
          g.addColorStop(1, 'rgba(255,214,120,0.7)');
          ctx.strokeStyle = g;
          ctx.lineWidth = mode === 'ring' ? 18 : 10;
          ctx.beginPath();
          ctx.moveTo(tail.x, tail.y + r);
          ctx.lineTo(here.x, here.y + r);
          ctx.stroke();
        }
      }
      // Banana skin, where they went over.
      if (f.slip) {
        d.banana = d.banana || { x: here.x + (mode === 'ring' ? 38 : 40 * (f.facing || 1)), y: here.y + (mode === 'ring' ? 22 : 0) };
        drawBanana(d.banana.x, d.banana.y);
      } else {
        d.banana = null;
      }
    });
  }

  function drawBanana(x, y) {
    const k = mode === 'ring' ? 0.6 : 1;
    ctx.save();
    ctx.translate(x, y - 6 * k);
    ctx.scale(k, k);
    ctx.fillStyle = '#ffd93b';
    ctx.strokeStyle = '#8a6a00';
    ctx.lineWidth = 2;
    // Three floppy peel flaps round a stalk.
    for (const a of [-0.9, 0, 0.9]) {
      ctx.save();
      ctx.rotate(a);
      ctx.beginPath();
      ctx.ellipse(0, -14, 7, 16, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = '#6b4a12';
    ctx.fillRect(-3, -6, 6, 8);
    ctx.restore();
  }

  const warps = []; // Luna's teleport: rings closing in where she went and came out

  function drawWarps() {
    for (let k = warps.length - 1; k >= 0; k--) {
      const w = warps[k];
      const r = (mode === 'ring' ? 40 : 90) * (w.life / 20);
      ctx.save();
      ctx.strokeStyle = `rgba(179,136,255,${w.life / 20})`;
      ctx.lineWidth = 4;
      ctx.beginPath();
      if (mode === 'ring') ctx.arc(w.x, w.y, r, 0, Math.PI * 2);
      else ctx.ellipse(w.x, w.y, r * 0.6, r * 1.3, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      if (--w.life <= 0) warps.splice(k, 1);
    }
  }

  /** Louise dancing: coloured disco spotlights on her, and music notes. */
  function drawDisco(clock) {
    snap.fighters.forEach((f, i) => {
      if (f.state !== 'attack' || f.move !== 'dance' || hiddenFrom(i, f)) return;
      const p = targetPos(i, 'body');
      // The pull: a wavy pink ribbon reeling them in.
      if (f.pulling !== undefined && snap.fighters[f.pulling] && f.t < G.MOVES.dance.startup) {
        const q = targetPos(f.pulling, 'body');
        const dx = q.x - p.x;
        const dy = q.y - p.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        ctx.save();
        for (const [w, c3] of [[10, 'rgba(255,95,162,0.3)'], [4, '#ff5fa2'], [1.5, '#ffffff']]) {
          ctx.strokeStyle = c3;
          ctx.lineWidth = w;
          ctx.beginPath();
          for (let n = 0; n <= 24; n++) {
            const k = n / 24;
            const wob = Math.sin(k * 14 - clock * 12) * 10 * Math.sin(k * Math.PI);
            const x = p.x + dx * k + nx * wob;
            const y = p.y + dy * k + ny * wob;
            if (n) ctx.lineTo(x, y); else ctx.moveTo(x, y);
          }
          ctx.stroke();
        }
        ctx.restore();
      }
      const r = mode === 'ring' ? 46 : 120;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ['rgba(255,60,160,0.22)', 'rgba(60,200,255,0.22)', 'rgba(255,220,60,0.22)'].forEach((c3, k) => {
        const a = clock * 4 + (k * Math.PI * 2) / 3;
        ctx.fillStyle = c3;
        ctx.beginPath();
        ctx.arc(p.x + Math.cos(a) * r * 0.35, p.y + Math.sin(a) * r * 0.2, r * 0.7, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.restore();
      if (Math.random() < 0.18) {
        texts.push({ x: p.x + (Math.random() - 0.5) * r, y: p.y - r * 0.6, text: Math.random() < 0.5 ? '♪' : '♫',
          color: ['#ff5fa2', '#4fd8ff', '#ffd23f'][Math.floor(Math.random() * 3)], size: mode === 'ring' ? 18 : 28, life: 40 });
      }
    });
  }

  /** Over the fighters: ice blocks, lightning, hearts. */
  function drawSurprisesOver(clock) {
    drawDisco(clock);
    drawWarps();
    snap.fighters.forEach((f, i) => {
      if (!f.frozen || hiddenFrom(i, f)) return;
      const p = feetOf(i);
      const size = display[i].size || 1;
      const melt = clamp01(f.frozen / 40); // goes see-through as it melts
      let x0; let y0; let w; let h;
      if (mode === 'ring') {
        const r = 34 * fighterScale() * size;
        x0 = p.x - r; y0 = p.y - r; w = r * 2; h = r * 2;
      } else {
        w = 140 * size; h = 270 * size; x0 = p.x - w / 2; y0 = p.y - h + 6;
      }
      ctx.save();
      ctx.globalAlpha = 0.35 + 0.5 * melt;
      const g = ctx.createLinearGradient(x0, y0, x0 + w, y0 + h);
      g.addColorStop(0, 'rgba(230,248,255,0.75)');
      g.addColorStop(1, 'rgba(120,200,240,0.45)');
      ctx.fillStyle = g;
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(x0, y0, w, h, 10) : ctx.rect(x0, y0, w, h);
      ctx.fill();
      ctx.stroke();
      // Shine and a crack or two.
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x0 + w * 0.18, y0 + h * 0.12);
      ctx.lineTo(x0 + w * 0.18, y0 + h * 0.45);
      ctx.stroke();
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x0 + w * 0.7, y0 + h * 0.2);
      ctx.lineTo(x0 + w * 0.6, y0 + h * 0.32);
      ctx.lineTo(x0 + w * 0.74, y0 + h * 0.4);
      ctx.stroke();
      ctx.restore();
      // Drips as it melts.
      if (f.frozen < 60 && Math.random() < 0.3) {
        effects.push({ x: x0 + Math.random() * w, y: y0 + h - 4, vx: 0, vy: 0.5, life: 16, color: '#b5ecff' });
      }
    });

    for (let k = bolts.length - 1; k >= 0; k--) {
      const b = bolts[k];
      // A fresh jagged bolt every frame, so it flickers.
      const pts = [{ x: b.x + (Math.random() - 0.5) * 80, y: 0 }];
      const steps = 8;
      for (let n = 1; n < steps; n++) {
        pts.push({ x: b.x + (Math.random() - 0.5) * 50 * (1 - n / steps), y: (b.y * n) / steps });
      }
      pts.push({ x: b.x, y: b.y });
      for (const [width, color] of [[16, 'rgba(255,243,107,0.35)'], [7, 'rgba(255,243,107,0.9)'], [3, '#ffffff']]) {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.lineJoin = 'miter';
        ctx.beginPath();
        pts.forEach((pt, n) => (n ? ctx.lineTo(pt.x, pt.y) : ctx.moveTo(pt.x, pt.y)));
        ctx.stroke();
      }
      if (--b.life <= 0) bolts.splice(k, 1);
    }

    for (let k = hearts.length - 1; k >= 0; k--) {
      const h = hearts[k];
      h.y += h.vy;
      h.x += Math.sin((h.life + k) / 6) * 0.6;
      ctx.save();
      ctx.globalAlpha = Math.min(1, h.life / 20);
      ctx.translate(h.x, h.y);
      ctx.scale(h.s, h.s);
      ctx.fillStyle = '#ff5fa2';
      ctx.beginPath();
      ctx.moveTo(0, 6);
      ctx.bezierCurveTo(-14, -4, -8, -16, 0, -8);
      ctx.bezierCurveTo(8, -16, 14, -4, 0, 6);
      ctx.fill();
      ctx.restore();
      if (--h.life <= 0) hearts.splice(k, 1);
    }
  }

  // ---- Spreadbury: USA! USA! ------------------------------------------------------

  function drawStar(x, y, r, color) {
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + (k * Math.PI) / 5;
      const rr = k % 2 ? r * 0.45 : r;
      ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /** Uncle Sam's top hat, side on, sat on a head at (x, y). */
  function unclesamHat(x, y) {
    ctx.save();
    ctx.fillStyle = '#f4f4f4';
    ctx.fillRect(x - 26, y - 2, 52, 7); // brim
    const w = 30;
    const h = 44;
    for (let k = 0; k < 5; k++) {
      ctx.fillStyle = k % 2 ? '#ffffff' : '#e0303a';
      ctx.fillRect(x - w / 2 + (k * w) / 5, y - h, w / 5 + 0.5, h);
    }
    ctx.fillStyle = '#2f5fd0';
    ctx.fillRect(x - w / 2 - 1, y - 14, w + 2, 12); // band
    drawStar(x, y - 8, 5, '#ffffff');
    ctx.restore();
  }

  /** A marigold garland hanging round the neck, side on. */
  function garland(x, y, clock) {
    ctx.save();
    for (let k = 0; k <= 12; k++) {
      const q = k / 12;
      const px = x - 28 + q * 56;
      const py = y + Math.sin(q * Math.PI) * 44 + Math.sin(clock * 6 + k) * 1.5;
      ctx.fillStyle = k % 2 ? '#ff9933' : '#ffc61a';
      ctx.beginPath();
      ctx.arc(px, py, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(180,70,0,0.5)';
      ctx.beginPath();
      ctx.arc(px, py, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /** The Ashoka Chakra: a navy wheel with 24 spokes. */
  function chakra(x, y, r) {
    ctx.save();
    ctx.strokeStyle = '#000080';
    ctx.lineWidth = Math.max(1.5, r / 10);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = Math.max(1, r / 20);
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** The theme over everything: Spreadbury's USA, or Mamtora's India. */
  function drawUsa(clock) {
    if (!snap.usa) return;
    if (snap.theme === 'india') { drawIndia(clock); return; }
    const fade = Math.min(1, snap.usa / 40, (G.USA_TICKS - snap.usa) / 20 + 0.001);
    ctx.save();
    ctx.globalAlpha = 0.16 * fade;
    const stripe = H / 13;
    for (let k = 0; k < 13; k += 2) {
      ctx.fillStyle = '#e0303a';
      // A gentle wave along the stripes.
      ctx.beginPath();
      for (let x = 0; x <= W; x += 20) {
        const y = k * stripe + Math.sin(x / 90 + clock * 3) * 6;
        if (x) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      for (let x = W; x >= 0; x -= 20) ctx.lineTo(x, (k + 1) * stripe + Math.sin(x / 90 + clock * 3) * 6);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 0.28 * fade;
    ctx.fillStyle = '#2f5fd0';
    ctx.fillRect(0, 0, W * 0.38, stripe * 7);
    ctx.globalAlpha = 0.5 * fade;
    for (let r = 0; r < 5; r++) {
      for (let c2 = 0; c2 < 8; c2++) drawStar(22 + c2 * (W * 0.38 - 30) / 8 + (r % 2) * 12, 18 + r * (stripe * 7 - 20) / 5, 6, '#ffffff');
    }
    ctx.restore();
    // Fireworks, every so often.
    if (Math.random() < 0.05 * fade) {
      const x = 80 + Math.random() * (W - 160);
      const y = 40 + Math.random() * (mode === 'ring' ? H - 80 : 160);
      sparks(x, y, ['#e0303a', '#ffffff', '#4f86ff'][Math.floor(Math.random() * 3)], 26, 5);
    }
  }

  /** India: the tricolour faint over everything, the chakra, and marigold petals drifting down. */
  function drawIndia(clock) {
    const fade = Math.min(1, snap.usa / 40, (G.USA_TICKS - snap.usa) / 20 + 0.001);
    ctx.save();
    ctx.globalAlpha = 0.18 * fade;
    ['#ff9933', '#ffffff', '#138808'].forEach((c3, k) => {
      ctx.fillStyle = c3;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 20) {
        const y = (k * H) / 3 + (k ? Math.sin(x / 90 + clock * 3) * 6 : 0);
        if (x) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      for (let x = W; x >= 0; x -= 20) ctx.lineTo(x, ((k + 1) * H) / 3 + (k < 2 ? Math.sin(x / 90 + clock * 3) * 6 : 0));
      ctx.closePath();
      ctx.fill();
    });
    ctx.globalAlpha = 0.35 * fade;
    ctx.translate(W / 2, H / 2);
    ctx.rotate(clock * 0.4);
    chakra(0, 0, Math.min(W, H) * 0.14);
    ctx.restore();
    // Marigold petals falling, and the odd burst of colour (like Holi powder).
    if (Math.random() < 0.5 * fade) {
      effects.push({ x: Math.random() * W, y: -10, vx: (Math.random() - 0.5) * 1.2, vy: 1 + Math.random(), life: 60,
        color: ['#ff9933', '#ffc61a', '#ff6f3c'][Math.floor(Math.random() * 3)] });
    }
    if (Math.random() < 0.04 * fade) {
      const x = 80 + Math.random() * (W - 160);
      const y = 40 + Math.random() * (mode === 'ring' ? H - 80 : 160);
      sparks(x, y, ['#ff4fa3', '#ff9933', '#21c25e', '#ffd31a', '#7b5cff'][Math.floor(Math.random() * 5)], 26, 5);
    }
  }

  /** A dosa: a long golden crêpe rolled up, browned in spots, with a little pot of chutney. */
  function drawDosa(x, y, scale, spin) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(spin);
    ctx.scale(scale, scale);
    const g = ctx.createLinearGradient(0, -12, 0, 12);
    g.addColorStop(0, '#f2c46b');
    g.addColorStop(0.5, '#d9962f');
    g.addColorStop(1, '#a8661a');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-62, -6);
    ctx.quadraticCurveTo(0, -16, 62, -10);
    ctx.lineTo(62, 10);
    ctx.quadraticCurveTo(0, 16, -62, 6);
    ctx.closePath();
    ctx.fill();
    // The rolled end, and crispy brown spots.
    ctx.fillStyle = '#e8b45a';
    ctx.beginPath();
    ctx.ellipse(62, 0, 5, 10, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(120,60,10,0.45)';
    for (const [sx, sy] of [[-40, -2], [-18, 3], [6, -4], [28, 2], [46, -3]]) {
      ctx.beginPath();
      ctx.arc(sx, sy, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#f4f4ee';
    ctx.beginPath();
    ctx.arc(-50, 18, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#7ccf7a';
    ctx.beginPath();
    ctx.arc(-50, 16, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** A hotdog in a bun, with a squiggle of mustard. */
  function drawHotdog(x, y, scale, spin) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(spin);
    ctx.scale(scale, scale);
    ctx.fillStyle = '#d99a4e';
    ctx.beginPath();
    ctx.ellipse(0, 6, 46, 15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#b5481e';
    ctx.beginPath();
    ctx.ellipse(0, -2, 52, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e8ad62';
    ctx.beginPath();
    ctx.ellipse(0, -8, 42, 8, 0, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffd31a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let k = 0; k <= 12; k++) {
      const px = -38 + k * 6.3;
      const py = -3 + (k % 2 ? 3 : -3);
      if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
  }

  /** Where a hotdog will land, on screen. */
  const hotdogSpot = (h) => (mode === 'ring' ? toScreen(h.x, h.y) : { x: h.x, y: FLOOR });

  /** Under the fighters: each falling hotdog's shadow, darker as it nears. */
  function drawHotdogShadows() {
    for (const h of snap.hotdogs || []) {
      const k = Math.min(1, h.t / G.HOTDOG_FALL_TICKS);
      const p = hotdogSpot(h);
      const r = (mode === 'ring' ? G.HOTDOG_CATCH_RADIUS * VK : G.HOTDOG_CATCH_RADIUS) * (1.3 - 0.4 * k);
      ctx.save();
      ctx.translate(p.x, p.y);
      if (mode !== 'ring') ctx.scale(1, 0.25);
      ctx.fillStyle = `rgba(0,0,0,${0.15 + 0.35 * k})`;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      // Dashed while it's out of reach; solid and bright once you can grab it.
      const reachable = k >= G.HOTDOG_REACH_AT;
      ctx.strokeStyle = reachable ? '#7dff6b' : 'rgba(255,211,26,0.7)';
      ctx.lineWidth = (mode === 'ring' ? 2 : 6) * (reachable ? 1.6 : 1);
      ctx.setLineDash(reachable ? [] : [8, 8]);
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  /** Over the fighters: the hotdogs coming down. */
  function drawHotdogs(clock) {
    for (const h of snap.hotdogs || []) {
      const k = Math.min(1, h.t / G.HOTDOG_FALL_TICKS);
      const p = hotdogSpot(h);
      const draw = h.kind === 'dosa' ? drawDosa : drawHotdog;
      if (mode === 'ring') {
        // From above: big (near us) shrinking to life size as it falls.
        draw(p.x, p.y, (2.4 - 1.6 * k) * VK * 1.6, clock * 2);
      } else {
        const y = -60 + (p.y - 30 + 60) * k;
        draw(p.x + Math.sin(clock * 3) * 20 * (1 - k), y, 1.1, Math.sin(clock * 4) * 0.4);
      }
    }
  }

  // ---- The giant fist ----------------------------------------------------------

  const slams = [];
  const SLAM_LIFE = 36;

  /** Where the fist comes down, on screen: on the mat, or on the floor. */
  function fistSpot(x, y) {
    return mode === 'ring' ? toScreen(x, y) : { x, y: FLOOR };
  }
  const fistRadius = () => (mode === 'ring' ? G.FIST_RADIUS * VK : G.FIST_RADIUS);

  /** The shadow it casts: darker and tighter as it comes. */
  function drawFistShadow(x, y, k) {
    const p = fistSpot(x, y);
    const r = fistRadius();
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 70);
    ctx.save();
    ctx.translate(p.x, p.y);
    if (mode !== 'ring') ctx.scale(1, 0.25);
    ctx.fillStyle = `rgba(0,0,0,${0.25 + 0.45 * k})`;
    ctx.beginPath();
    ctx.arc(0, 0, r * (1.4 - 0.4 * k), 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(255,74,79,${0.4 + 0.5 * pulse})`;
    ctx.lineWidth = mode === 'ring' ? 3 : 8;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * A giant gold glove, knuckles down. From above it's seen from the back and
   * shrinks as it falls away from us; side on it drops from the top.
   */
  function drawGiantFist(x, y, k, alpha) {
    const p = fistSpot(x, y);
    const r = fistRadius();
    ctx.save();
    ctx.globalAlpha = alpha;
    if (mode === 'ring') {
      const size = r * (2.4 - 1.4 * k);
      ctx.translate(p.x, p.y);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.arc(size * 0.08, size * 0.1, size, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#b8901f';
      ctx.beginPath();
      ctx.arc(0, 0, size, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f4c542';
      ctx.beginPath();
      ctx.arc(-size * 0.08, -size * 0.1, size * 0.88, 0, Math.PI * 2);
      ctx.fill();
      // Knuckles along the front, and the cuff at the back.
      ctx.strokeStyle = '#b8901f';
      ctx.lineWidth = Math.max(2, size * 0.06);
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath();
        ctx.arc(i * size * 0.32, -size * 0.45, size * 0.18, Math.PI * 1.1, Math.PI * 1.9);
        ctx.stroke();
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-size * 0.55, size * 0.5, size * 1.1, size * 0.22);
    } else {
      const w = 150;
      const h = 170;
      const bottom = -40 + (p.y + 40) * k; // from off the top down to the floor
      ctx.translate(p.x, bottom);
      // Arm up off the top of the screen.
      ctx.fillStyle = '#e0ac86';
      ctx.fillRect(-w * 0.28, -h - 600, w * 0.56, 600);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-w * 0.42, -h - 26, w * 0.84, 34);
      ctx.fillStyle = '#b8901f';
      roundRect(-w / 2, -h, w, h, 52);
      ctx.fillStyle = '#f4c542';
      roundRect(-w / 2 + 8, -h + 4, w - 22, h - 14, 46);
      // Thumb, and the knuckles at the bottom.
      ctx.fillStyle = '#d9ab2f';
      roundRect(w / 2 - 44, -h + 40, 40, 80, 20);
      ctx.strokeStyle = '#b8901f';
      ctx.lineWidth = 5;
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath();
        ctx.arc(i * 38, -34, 18, Math.PI * 0.1, Math.PI * 0.9);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    ctx.fill();
  }

  /** Under the fighters: the shadow of a fist on its way, and the dent it left. */
  function drawFistUnder() {
    if (snap.fist) drawFistShadow(snap.fist.x, snap.fist.y, Math.min(1, snap.fist.t / G.FIST_WARN_TICKS));
    // Shree's fist: its shadow, and a dotted line back to whoever's steering it.
    snap.fighters.forEach((f, i) => {
      if (!f.shree || hiddenFrom(i, f)) return;
      const p = fistSpot(f.shree.x, f.shree.y);
      const me2 = feetOf(i);
      ctx.save();
      ctx.strokeStyle = PALETTE[i].glove;
      ctx.globalAlpha = 0.6;
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 8]);
      ctx.lineDashOffset = -performance.now() / 30;
      ctx.beginPath();
      ctx.moveTo(me2.x, me2.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      ctx.restore();
      drawFistShadow(f.shree.x, f.shree.y, f.shree.drop >= 0 ? 1 : 0.4);
    });
    for (const sl of slams) {
      const p = fistSpot(sl.x, sl.y);
      const age = 1 - sl.life / SLAM_LIFE;
      ctx.save();
      ctx.translate(p.x, p.y);
      if (mode !== 'ring') ctx.scale(1, 0.25);
      ctx.strokeStyle = `rgba(244,197,66,${1 - age})`;
      ctx.lineWidth = mode === 'ring' ? 6 : 14;
      ctx.beginPath();
      ctx.arc(0, 0, fistRadius() * (0.8 + age * 1.6), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  /** Over the fighters: the fist coming down for the last part of the warning, then lifting away. */
  function drawFistOver() {
    if (snap.fist) {
      const k = snap.fist.t / G.FIST_WARN_TICKS;
      const drop = 0.55; // the shadow alone until here
      // See-through on the way down, so you can still see who's under it.
      if (k > drop) drawGiantFist(snap.fist.x, snap.fist.y, (k - drop) / (1 - drop), Math.min(0.6, (k - drop) * 4));
    }
    snap.fighters.forEach((f, i) => {
      if (!f.shree || hiddenFrom(i, f)) return;
      // Hovering high while it's steered, bobbing; then down it comes.
      const bob = Math.sin(performance.now() / 160) * 0.03;
      const hover = mode === 'ring' ? 0.22 : 0.42;
      const k = f.shree.drop >= 0 ? hover + (1 - hover) * clamp01(f.shree.drop / G.SHREE_DROP_TICKS) : hover + bob;
      drawGiantFist(f.shree.x, f.shree.y, k, f.shree.drop >= 0 ? 0.85 : mode === 'ring' ? 0.38 : 0.55);
    });
    for (let i = slams.length - 1; i >= 0; i--) {
      const sl = slams[i];
      const lift = Math.max(0, 1 - sl.life / (SLAM_LIFE * 0.4)); // rests, then lifts and fades
      drawGiantFist(sl.x, sl.y, 1 - lift * 0.5, 1 - lift);
      sl.life -= steps;
      if (sl.life <= 0) slams.splice(i, 1);
    }
  }

  // ---- Loop ------------------------------------------------------------------

  let crowdHype = 0;
  let lastFrame = performance.now();

  let steps = 1; // 60ths of a second since the last frame, for what flies about
  let curDpr = 1; // the pixel ratio this frame is drawn at

  function resize() {
    const dpr = window.BoxerPerf ? window.BoxerPerf.ratio(window.devicePixelRatio) : Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }
    return dpr;
  }

  /** Stretched on the way up, squashed on landing, and the ropes twang when someone's thrown into them. */
  function feelMovement(d, was, dt) {
    if (!dt) return;
    const now = performance.now();
    const vz = (d.z - was.z) / dt;
    const up = d.z > 6;
    d.stretch = up ? -Math.max(-0.05, Math.min(0.1, vz / 9000)) : 0;
    if (d.wasUp && !up) FX.squash(d, 0.12, now);
    d.wasUp = up;
    if (flatScene()) return;
    const lo = mode === 'ring' ? G.RING_MIN : G.RING_LEFT;
    const hi = mode === 'ring' ? G.RING_MAX : G.RING_RIGHT;
    const against = [d.x < lo + 8, d.x > hi - 8, mode === 'ring' && d.y < lo + 8, mode === 'ring' && d.y > hi - 8];
    const speed = [(was.x - d.x) / dt, (d.x - was.x) / dt, (was.y - d.y) / dt, (d.y - was.y) / dt];
    const before = d.against || [];
    against.forEach((on, side) => {
      if (!on || before[side] || speed[side] < 40) return;
      const power = Math.min(1, speed[side] / 420);
      if (mode === 'ring') ringRopes[side].pluck(((side < 2 ? d.y : d.x) - 60) / 880, (side % 2 ? 1 : -1) * (3 + 6 * power), now);
      else pluckRopes(d.x, 6 + 10 * power);
    });
    d.against = against;
  }

  const rank = (f) => (f.state === 'ko' ? 0 : f.state === 'attack' ? 2 : 1);

  function frame(now) {
    if (direct && direct.ahead) direct.ahead.run(now);
    // While a heavy blow holds the picture, it's drawn from the news of that moment.
    const live = snap;
    const stopped = !!stopSnap && !!snap && performance.now() < stopUntil && snap.mode === stopSnap.mode && snap.fighters.length === stopSnap.fighters.length;
    if (stopped) snap = stopSnap;
    else stopSnap = null;
    try { drawFrame(now, stopped); } finally { if (stopped) snap = live; }
    if (TV.streaming() && fighting()) TV.picture(canvas);
    requestAnimationFrame(frame);
  }

  /** The hall or the scenery. On a TV it's a layer of its own, so it needn't be drawn for every picture. */
  function behind(draw) {
    if (!onTv) { draw(); return; }
    onTv.backdrop(ctx, curDpr, W, H, `${mode}|${scenery}`, (c) => {
      const front = ctx;
      ctx = c;
      try { draw(); } finally { ctx = front; }
    });
  }

  function drawFrame(now, stopped) {
    const dt = Math.min(0.1, (now - lastFrame) / 1000);
    steps = FX.steps(dt);
    lastFrame = now;
    // The adventure has its own canvas: this one's out of sight.
    if (window.BoxerAdventureView && window.BoxerAdventureView.active()) return;
    if (TV.showing() && !TV.streaming()) { clearEffects(); return; } // the TV has the picture
    const clock = now / 1000;
    chooseLayout();
    if (window.BoxerPerf && fighting()) window.BoxerPerf.frame(now);
    const dpr = resize();
    curDpr = dpr;
    if (fighting()) FX.setDpr(dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (!snap || !display) {
      if (mode === 'ring') drawRingScene(clock);
      else drawScene(clock);
      return;
    }

    // Paused: no guessing ahead, everyone holds still.
    const ticksSince = Math.min(2, ((now - snapAt) / 1000) * G.TICK_RATE);
    snap.fighters.forEach((f, i) => {
      const d = display[i];
      const k = stopped ? 0 : 1 - Math.exp(-dt * 30);
      const was = { x: d.x, y: d.y, z: d.z || 0 };
      if (Math.abs(f.x - d.x) > 200 || Math.abs((f.y || 0) - d.y) > 200) { d.x = f.x; d.y = f.y || 0; }
      d.x += (f.x - d.x) * k;
      d.y += ((f.y || 0) - d.y) * k;
      d.z = (d.z || 0) + ((f.z || 0) - (d.z || 0)) * k;
      // Turn the short way round.
      let turn = (f.angle || 0) - d.angle;
      while (turn > Math.PI) turn -= Math.PI * 2;
      while (turn < -Math.PI) turn += Math.PI * 2;
      d.angle += turn * k;
      // Growing into a giant (and back) takes a moment.
      const want = f.giant ? GIANT_SCALE : f.tiny ? 0.62 : 1;
      d.size = (d.size || 1) + (want - (d.size || 1)) * Math.min(1, dt * 7);
      // Coming back from Kyle: a puff where they reappear.
      if (d.wasInvisible && !f.invisible && !f.left) {
        const p = targetPos(i, 'body');
        puff(p.x, p.y, false);
        sound.poof();
      }
      d.wasInvisible = !!f.invisible;
      if (d.lastHp !== undefined && d.lastHp - f.hp >= 3) d.hitAt = performance.now();
      d.lastHp = f.hp;
      if (!stopped) feelMovement(d, was, dt);
      if (d.hpTrail > f.hp) d.hpTrail = Math.max(f.hp, d.hpTrail - dt * 30);
      else d.hpTrail = f.hp;
    });

    crowdHype = Math.max(0, crowdHype - dt * 0.8);
    if (shake > 6) crowdHype = 1;

    ctx.save();
    if (shake > 0.2) {
      FX.shakeBy(ctx, W, H, Math.min(shake, 16) * (FX.calm() ? 0.25 : 1));
      shake *= 0.86 ** steps;
    }
    const ring = snap.mode === 'ring';
    if (ring && flatScene()) {
      behind(() => drawScene(clock));
      drawUsa(clock);
      drawHotdogShadows();
      drawFistUnder();
      drawSurprisesUnder(clock);
      // Furthest back first; those down underneath.
      const order = snap.fighters.map((f, i) => i)
        .filter((i) => !snap.fighters[i].left)
        .sort((a, b) => (display[a].y - display[b].y) || (rank(snap.fighters[a]) - rank(snap.fighters[b])));
      for (const i of order) {
        const f = snap.fighters[i];
        if (hiddenFrom(i, f)) continue;
        if (f.car) { drawCar(i, f, clock); continue; }
        drawFlatFighter(i, f, f.t + ticksSince, clock);
      }
    } else if (ring) {
      behind(() => drawRingScene(clock));
      drawUsa(clock);
      drawHotdogShadows();
      drawFistUnder();
      drawSurprisesUnder(clock);
      // Those down first, then attackers last so their gloves are on top.
      const order = snap.fighters.map((f, i) => i)
        .filter((i) => !snap.fighters[i].left)
        .sort((a, b) => rank(snap.fighters[a]) - rank(snap.fighters[b]));
      for (const i of order) {
        const f = snap.fighters[i];
        if (hiddenFrom(i, f)) continue;
        if (f.car) { drawCar(i, f, clock); continue; }
        drawRingFighter(i, f, display[i], f.t + ticksSince, clock);
        if (f.spiky) drawSpikes(i, f, clock);
        if (f.giant) { const gp = toScreen(display[i].x, display[i].y); giantGlitter(gp.x, gp.y, 50 * fighterScale()); }
      }
    } else {
      behind(() => drawScene(clock));
      drawUsa(clock);
      drawHotdogShadows();
      drawFistUnder();
      drawSurprisesUnder(clock);

      // Draw the fighter who is being hit first so the puncher's glove overlaps.
      const order = snap.fighters[0].state === 'attack' ? [1, 0] : [0, 1];
      for (const i of order) {
        const f = snap.fighters[i];
        if (hiddenFrom(i, f)) continue;
        if (f.car) { drawCar(i, f, clock); continue; }
        if (scenery !== 'ring') { drawFlatFighter(i, f, f.t + ticksSince, clock); continue; }
        if (f.giant) {
          // Jemini: a see-through twin a step behind, a beat behind.
          ctx.save();
          ctx.globalAlpha = 0.22;
          const lag = 26 + Math.sin(clock * 4) * 8;
          drawFighter(i, f, display[i].x - f.facing * lag, f.t + ticksSince - 4, clock - 0.12, display[1 - i].x, true);
          ctx.restore();
          giantGlitter(display[i].x, FLOOR - 140 * (display[i].size || 1), 120);
        }
        drawFighter(i, f, display[i].x, f.t + ticksSince, clock, display[1 - i].x);
        if (f.spiky) drawSpikes(i, f, clock);
      }
    }

    for (let i = effects.length - 1; i >= 0; i--) {
      const p = effects[i];
      for (let k = 0; k < steps; k++) { p.x += p.vx; p.y += p.vy; p.vy += 0.25; p.life--; }
      ctx.globalAlpha = Math.max(0, p.life / 24);
      ctx.fillStyle = p.color;
      FX.streak(ctx, p, 3);
      if (p.life <= 0) effects.splice(i, 1);
    }
    ctx.globalAlpha = 1;
    FX.drawBursts(ctx, bursts, now);
    if (!ring && !flatScene()) drawFrontRopes(now);
    drawFistOver();
    drawSurprisesOver(clock);
    drawHotdogs(clock);
    drawRays();
    drawSlashes();
    drawSwooshes();
    drawBats(clock);
    drawBolts(clock);
    drawHoney(clock);
    drawSticky(clock);
    drawPieFaces(clock);
    drawClowns(clock);
    drawPianos(clock);
    drawNightcaps(clock);
    drawPies(clock);
    drawNaps();
    drawBurning(clock);
    drawClouds(clock);
    drawPoison();
    drawWater(clock);
    drawTyping();

    for (let i = texts.length - 1; i >= 0; i--) {
      const tx = texts[i];
      tx.age += dt * 60;
      FX.popText(ctx, tx, 'Anton, Impact, sans-serif');
      if (tx.age >= tx.life) texts.splice(i, 1);
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    if (ring) drawRingHud(snap);
    else drawHud(snap);
    drawBanner();
    drawWaterPrompt();

    if (flash > 0) {
      ctx.fillStyle = `rgba(255,255,255,${flash * 0.6})`;
      ctx.fillRect(0, 0, W, H);
      flash = Math.max(0, flash - dt * 3);
    }
  }

  // ---- Shared with adventure mode (adventure-client.js) ------------------------
  // It draws its boxers with drawFighter, on its own canvas: feet at (x, y),
  // scaled down to fit the platforms.
  const artDisplay = [{}, {}, {}, {}];
  window.BoxerArt = {
    PALETTE, sound, send, show, listNames, isYou: (i, seat) => i === seat && !shared(),
    // opts.size: a Jemini giant; opts.theme: 'usa' or 'india' (the hats).
    drawBoxer(target, i, f, t, clock, x, y, scale, opts = {}) {
      const savedCtx = ctx;
      const savedDisplay = display;
      const savedSnap = snap;
      ctx = target;
      small = true;
      display = artDisplay;
      artDisplay[i].size = opts.size || 1;
      artDisplay[i].stretch = opts.squash || 0;
      artDisplay[i].hitAt = opts.hitAt || 0;
      snap = opts.theme ? { theme: opts.theme } : null;
      ctx.save();
      try {
        ctx.translate(x, y);
        ctx.scale(scale, scale);
        ctx.translate(0, -FLOOR);
        drawFighter(i, f, 0, t, clock, 150);
      } finally {
        ctx.restore();
        ctx = savedCtx;
        small = false;
        display = savedDisplay;
        snap = savedSnap;
      }
    },
  };

  TV.listen(() => send({ t: 'tv' }));
  connect();
  requestAnimationFrame(frame);
})();
