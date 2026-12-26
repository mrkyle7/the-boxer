// Adventure mode in the browser: its own screen, canvas, keys and buttons.
// The server runs the simulation (public/adventure.js) and sends snapshots;
// this draws them, side on and scrolling, with the boxers from client.js
// (window.BoxerArt) and the creatures, the level and the boss drawn here.
(function () {
  'use strict';

  const A = window.BoxerAdventure;
  const G = window.BoxerGame;
  const FX = window.BoxerFx;
  const W = A.VIEW_W;
  const H = A.VIEW_H;
  const BOXER_SCALE = 0.47; // a ring-sized boxer, shrunk to fit the platforms
  const $ = (id) => document.getElementById(id);
  const canvas = $('adv-canvas');
  let ctx = canvas.getContext('2d'); // swapped for a moment while a creature is drawn as a sprite
  const art = () => window.BoxerArt;
  const play = (name, ...args) => {
    const s = art() && art().sound;
    if (s && typeof s[name] === 'function') s[name](...args);
  };
  const isActive = () => $('adventure').classList.contains('active');

  // ---- State ----------------------------------------------------------------

  let me = 0;
  let names = [];
  let snap = null;
  let snapAt = 0;
  let blockSaidAt = 0; // 'Blocked!' only every so often, however hard you mash
  let cam = 0;
  const pdisp = [];
  const edisp = new Map();
  const prdisp = new Map();
  const effects = [];
  const texts = [];
  const bursts = [];
  let banner = null;
  let shake = 0;
  let lastPhase = null;
  let levelOver = false;

  // ---- Running ahead -------------------------------------------------------
  //
  // On your own with the game on a TV, there's no waiting for the server
  // before a press shows (the TV's video takes long enough): the game runs
  // here, and what was pressed when goes to the server, which plays the same
  // game a moment later and keeps the score ("Running ahead" in server.js).
  // The two agree because a game's all decided by its seed and the presses.

  let ahead = null; // { g, news, sum, due, last, sent } while this phone's running the game
  const CHECK_EVERY = 60; // ticks between checks that the two still agree

  /** Something pressed or let go: straight into the game, wherever that is. */
  function press(msg) {
    if (!ahead) { art().send(msg); return; }
    const { g } = ahead;
    ahead.news.push([g.tick, msg]);
    if (msg.t === 'input') A.setHeld(g, 0, msg);
    else if (msg.t === 'action') A.pressAction(g, 0, msg.a);
    else A.typeKey(g, 0, msg.k);
  }
  function tellServer() {
    if (!ahead) return;
    const { g, news, sum } = ahead;
    if (g.tick === ahead.sent && !news.length) return;
    art().send({ t: 'ran', to: g.tick, news, ...(sum ? { sum } : {}) });
    ahead.sent = g.tick;
    ahead.news = [];
    ahead.sum = null;
  }
  function runAhead(now) {
    const { g } = ahead;
    const gone = Math.min(250, now - ahead.last) * A.TICK_RATE / 1000;
    ahead.last = now;
    if (g.over || !$('adv-menu').hidden || !$('adv-notice').hidden) return;
    ahead.due += gone;
    // One tick a picture on a 60 Hz screen, even if some come a hair early.
    const ticks = Math.floor(ahead.due + 0.15);
    if (ticks < 1) return;
    ahead.due -= ticks;
    for (let n = 0; n < ticks; n++) {
      A.step(g);
      if (g.tick % CHECK_EVERY === 0) ahead.sum = [g.tick, A.gist(g)];
    }
    const { events } = g;
    g.events = [];
    onState(A.snapshot(g), events);
    if (ahead.news.length || g.over || g.tick - ahead.sent >= 4) tellServer();
  }

  function start(msg) {
    levelOver = false;
    me = msg.you;
    names = msg.names;
    ahead = msg.ahead && !window.BoxerTv
      ? { g: A.createGame(names, msg.ahead), news: [], sum: null, due: 0, last: performance.now(), sent: 0 } : null;
    snap = null;
    cam = 0;
    pdisp.length = 0;
    edisp.clear();
    prdisp.clear();
    effects.length = 0;
    texts.length = 0;
    bursts.length = 0;
    stopSnap = null;
    FX.clearStrips();
    banner = null;
    lastPhase = null;
    coopArt.reset();
    for (const k of Object.keys(held)) held[k] = false;
    typed.length = 0;
    showKeyboard(false);
    $('adv-result').hidden = true;
    $('adv-notice').hidden = true;
    $('adv-again').disabled = false;
    $('adv-note').textContent = '';
    art().show('adventure');
    history.replaceState(null, '', location.pathname);
  }

  function onState(s, events) {
    snap = s;
    snapAt = performance.now();
    s.players.forEach((p, i) => {
      if (!pdisp[i]) pdisp[i] = { x: p.x, y: p.y };
    });
    if (lastPhase === null) cam = s.camX;
    for (const e of events) onEvent(e);
    if (s.phase !== lastPhase) {
      if (s.phase === 'ready') announce(`Level ${s.level + 1}`, A.LEVELS[s.level].name, '#ffffff', 90);
      lastPhase = s.phase;
    }
  }

  // ---- Effects -------------------------------------------------------------

  function announce(text, sub, color, life) {
    banner = { text, sub, color, life, max: life };
  }
  function sparks(x, y, color, count, speed) {
    for (let k = 0; k < count; k++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.4 + Math.random() * 0.8);
      effects.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1, life: 20 + Math.random() * 12, color, size: 4 });
    }
  }
  function dust(x, y, count) {
    for (let k = 0; k < count; k++) {
      effects.push({ x: x + (Math.random() - 0.5) * 30, y, vx: (Math.random() - 0.5) * 4, vy: -Math.random() * 2.5, life: 26, color: 'rgba(190,160,120,0.8)', size: 7, float: true });
    }
  }
  function floatText(x, y, text, color, size = 26) {
    texts.push({ x, y: y + 20, text, color, size, age: 0, life: 56 });
  }

  // Hit-stop: a big blow of yours holds the picture still for a moment. Only
  // the picture: the game, and what you press, carry on underneath.
  let stopSnap = null;
  let stopUntil = 0;
  function hitStop(ms) {
    const now = performance.now();
    if (FX.calm() || now < stopUntil + 250) return;
    stopSnap = snap;
    stopUntil = now + ms;
  }
  /** Who most likely threw a blow that landed at (x, y): the nearest player attacking. */
  function strikerAt(x, y) {
    let best = null;
    snap.players.forEach((p, i) => {
      if (p.out || p.state !== 'attack') return;
      const far = Math.hypot(p.x - x, p.y - 50 - y);
      if (far < 180 && (!best || far < best.far)) best = { i, far, dir: x >= p.x ? 0 : Math.PI };
    });
    return best;
  }
  const isYou = (i) => art().isYou(i, me);
  const nameOf = (i) => (snap && snap.players[i] ? snap.players[i].name : names[i] || 'Boxer');

  function onEvent(e) {
    if (coopArt.event(e)) return;
    switch (e.type) {
      case 'go':
        announce('Go!', null, '#ffd23f', 50);
        play('bell');
        break;
      case 'hurt':
        sparks(e.x, e.y, '#ff5a5a', 12, 5);
        floatText(e.x, e.y - 30, `-${e.damage}`, '#ff6f73', 24);
        if (pdisp[e.i] && e.damage > 0) {
          const p = snap.players[e.i];
          FX.burst(bursts, e.x + p.facing * 8, e.y + 10, p.facing > 0 ? Math.PI : 0, 17, '#ff8a5a', performance.now());
          FX.squash(pdisp[e.i], 0.12, performance.now());
          pdisp[e.i].hitAt = performance.now();
        }
        if (e.i === me) shake = Math.max(shake, 8);
        play('hit', 0.6);
        break;
      case 'block':
        sparks(e.x, e.y, '#dfe9ff', 8, 3);
        play('block');
        break;
      case 'hit':
        sparks(e.x, e.y, e.big ? '#ffd23f' : '#fff3b0', e.big ? 16 : 9, e.big ? 6 : 4);
        floatText(e.x, e.y - 20, String(e.damage), '#ffffff', e.big ? 28 : 22);
        if (!e.quiet) {
          const by = strikerAt(e.x, e.y);
          FX.burst(bursts, e.x, e.y, by ? by.dir : -Math.PI / 2, e.big ? 26 : 17, e.big ? '#ffb52e' : '#ffe27a', performance.now());
          if (e.big && by && by.i === me) {
            shake = Math.max(shake, 5);
            hitStop(60);
          }
        }
        play('hit', e.big ? 0.8 : 0.45);
        break;
      case 'bounce':
        floatText(e.x, e.y - 40, 'Dizzy!', '#ffd23f', 22);
        break;
      case 'stomp':
        sparks(e.x, e.y, '#ffffff', 10, 4);
        floatText(e.x, e.y - 10, 'Boing!', '#9fe7ff', 24);
        play('hit', 0.5);
        break;
      case 'clink':
        sparks(e.x, e.y, '#c9c9c9', 8, 4);
        floatText(e.x, e.y - 20, 'Ouch, spiky!', '#e0e0e0', 20);
        play('clang');
        break;
      case 'down':
        sparks(e.x, e.y - 20, '#ffffff', 14, 4);
        floatText(e.x, e.y - 50, `+${e.score}`, '#ffd23f', 26);
        if (e.kind !== 'rhino') play('poof');
        break;
      case 'ko':
        if (e.fell) floatText(e.x, Math.min(e.y, H) - 40, 'Whoops!', '#ffffff', 26);
        else sparks(e.x, e.y - 50, '#ff5a5a', 18, 6);
        play('slam');
        if (e.i === me) shake = 14;
        break;
      case 'out':
        if (snap && snap.players.length > 1) announce(`${nameOf(e.i)} is out`, 'No lives left', '#ff8a8a', 80);
        break;
      case 'rivalHit':
        // ('hurt' or 'block' has already shown the blow itself.)
        if (e.points) floatText(e.x, e.y - 62, `+${e.points}`, art().PALETTE[e.i].name, 24);
        if (e.i === me && e.damage >= 15) hitStop(60);
        break;
      case 'rivalDown':
        announce('Knockout!', `${nameOf(e.i)} floored ${nameOf(e.j)}: +${e.points}`, art().PALETTE[e.i].name, 80);
        play('tinkle');
        break;
      case 'respawn':
        play('poof');
        break;
      case 'pickup':
        if (e.kind === 'coin') { play('tinkle'); sparks(e.x, e.y, '#ffd23f', 5, 2); }
        if (e.kind === 'heart') { play('grow'); floatText(e.x, e.y - 10, `+${A.HEART_HEAL}`, '#7dff9a', 26); }
        if (e.kind === 'life') { play('fanfare'); floatText(e.x, e.y - 10, '1UP', '#ffd23f', 32); }
        break;
      case 'boss':
        announce(e.name, e.title, '#ff5a3a', 150);
        play('horn');
        break;
      case 'bossGuard':
        floatText(e.x, e.y - 20, 'Guard up!', '#ffd23f', 26);
        play('clang');
        break;
      case 'bossBlock':
        sparks(e.x, e.y, '#fff6c8', 6, 3);
        if (!blockSaidAt || performance.now() - blockSaidAt > 500) {
          blockSaidAt = performance.now();
          floatText(e.x, e.y - 30, 'Blocked!', '#e0e0e0', 20);
          play('clang');
        }
        break;
      case 'shove':
        shake = Math.max(shake, 14);
        dust(e.x - 90, A.GROUND_Y, 12);
        dust(e.x + 90, A.GROUND_Y, 12);
        play('slam');
        break;
      case 'quake':
        shake = Math.max(shake, e.big || e.crash ? 18 : 12);
        dust(e.x, A.GROUND_Y, e.big ? 22 : 14);
        pluckArena(e.x, e.big || e.crash ? 14 : 8);
        play('slam');
        break;
      case 'roar':
        play('roar');
        break;
      case 'paw':
        dust(e.x + 40, A.GROUND_Y, 3);
        break;
      case 'charge':
        play('screech');
        break;
      case 'angry':
        announce('He’s angry!', e.kind === 'rhino' ? 'Faster, and now he throws rocks' : 'Faster, and harder', '#ff5a3a', 90);
        play('roar');
        break;
      // Creatures from level 5 on.
      case 'rumble':
        dust(e.x, e.y, 6);
        play('slide');
        break;
      case 'burst':
        dust(e.x, e.y, 14);
        shake = Math.max(shake, 5);
        play('slam');
        break;
      case 'rear':
        floatText(e.x, A.GROUND_Y - 80, '!', '#ff5a3a', 30);
        break;
      case 'drop':
        play('whoosh');
        break;
      case 'splash':
        sparks(e.x, e.y, '#9fe7ff', 10, 4);
        play('splash');
        break;
      case 'boing':
        play('whoosh');
        break;
      case 'blink':
        sparks(e.x, e.y - 20, '#a8ff9a', 10, 3);
        play('poof');
        break;
      case 'throw':
        play('whoosh');
        break;
      case 'spit':
        play('pew');
        break;
      case 'smash':
        sparks(e.x, e.y, e.kind === 'boulder' ? '#9a948c' : '#bdf3ff', 10, 4);
        play('block');
        break;
      case 'roll':
        play('slide');
        break;
      case 'victory':
        announce('You win!', `All ${A.LEVELS.length} bosses down for the count`, '#ffd23f', 150);
        play('fanfare');
        break;
      case 'cleared':
        announce('Level complete!', `${A.BOSSES[A.LEVELS[e.level].boss].name} is down for the count`, '#ffd23f', 200);
        play('fanfare');
        break;
      case 'level':
        cam = 0;
        FX.clearStrips();
        coopArt.reset();
        pdisp.length = 0;
        edisp.clear();
        prdisp.clear();
        break;
      case 'go':
        break;
      case 'cheat':
        onCheat(e);
        break;
      case 'harrison':
        floatAbove(e.i, 'Harrison\u2026?', '#c8a2ff');
        break;
      case 'fist':
        shake = Math.max(shake, 16);
        dust(e.x, A.GROUND_Y, 16);
        play('slam');
        break;
      case 'honk':
        play('horn');
        break;
      case 'carDone':
        dust(e.x, e.y, 8);
        break;
      case 'fart':
        play('fart');
        break;
      case 'pieThrow':
        play('whoosh');
        break;
      case 'pieSplat':
        sparks(e.x, e.y, '#fff6e8', 12, 4);
        floatText(e.x, e.y - 20, 'Splat!', '#ff8ac8', 24);
        play('splash');
        break;
      case 'lullaby':
        announce('Shhh\u2026', 'Everyone\u2019s asleep', '#cfe0ff', 90);
        break;
      case 'interrupted':
        floatAbove(e.i, 'Stopped!', '#ff8a8a');
        break;
      case 'frozen':
        floatText(e.x, e.y - 50, 'Frozen!', '#bfe6ff', 24);
        play('zap');
        break;
      case 'shrunk':
        floatText(e.x, e.y - 40, 'Shrunk!', '#c8a2ff', 24);
        play('shrink');
        break;
      case 'sticky':
        floatText(e.x, e.y - 40, 'Sticky!', '#e8a020', 24);
        play('chomp');
        break;
      case 'poisoned':
        floatText(e.x, e.y - 10, 'Poisoned!', '#8ae06a', 22);
        break;
      case 'cuddle':
        play('tinkle');
        break;
      case 'snack':
        floatText(e.x, e.y - 10, `+${A.SNACK_HEAL}`, '#7dff9a', 30);
        play('chomp');
        break;
      case 'splat':
        sparks(e.x, e.y, e.kind === 'hotdog' ? '#b8382a' : '#e8b04a', 10, 3);
        break;
      case 'moustache':
        floatText(e.x, e.y - 20, 'Knockout!', '#ffd23f', 32);
        shake = Math.max(shake, 10);
        break;
      case 'nap':
        floatAbove(e.i, 'Zzz\u2026', '#cfe0ff');
        break;
      case 'reveal':
        sparks(e.x, e.y, '#fff6c8', 16, 3);
        play('tinkle');
        break;
      case 'secret':
        announce('Secret found!', null, '#ffd23f', 80);
        play('fanfare');
        break;
      case 'flowerBounce':
        floatText(e.x, e.y - 20, 'Boing!', '#ffb8e0', 26);
        play('grow');
        break;
      case 'torch':
        sparks(e.x, e.y, '#ffb03a', 14, 4);
        play('zap');
        break;
      case 'dig':
        sparks(e.x, e.y - 6, '#e8d29a', 12, 4);
        play('chomp');
        break;
      case 'jar':
        sparks(e.x, e.y - 40, ['#ff3b5c', '#5a8cff', '#ffd23f', '#3bd16f'][Math.floor(Math.random() * 4)], 12, 4);
        play('clang');
        break;
      case 'pad':
        sparks(e.x, e.y - 6, e.right ? '#8affc0' : '#ff6f73', 10, 3);
        play(e.right ? 'tinkle' : 'block');
        break;
      case 'trick':
        sparks(e.x, e.y, '#fff6c8', 24, 5);
        break;
      case 'rockHit':
        sparks(e.x, e.y, e.kind === 'ice' ? '#dff2ff' : '#b8b0a4', 8, 3);
        play('clang');
        break;
      case 'rockBreak':
        sparks(e.x, e.y, e.kind === 'ice' ? '#dff2ff' : '#b8b0a4', 26, 6);
        dust(e.x, e.y + 28, 10);
        shake = Math.max(shake, 8);
        play('slam');
        break;
      case 'enterRoom':
      case 'leaveRoom':
        cam = snap ? snap.camX : cam;
        pdisp.length = 0;
        edisp.clear();
        prdisp.clear();
        play('poof');
        break;
      case 'golden':
        announce('Golden glove!', `${e.count} of ${A.LEVELS.length}`, '#ffd23f', 120);
        play('fanfare');
        break;
      case 'goldenAll':
        setTimeout(() => announce('Every golden glove!', 'Golden gloves for everyone: your hits do more', '#ffd23f', 180), 2100);
        break;
      case 'clue':
        clueHitAt = performance.now();
        sparks(e.x, e.y, '#ffd23f', e.word ? 30 : 12, e.word ? 6 : 4);
        play(e.word ? 'fanfare' : 'clang');
        if (e.word) announce(`${e.word}!`, 'A secret code! It only works on this level', '#ffd23f', 200);
        break;
      case 'erupt':
        sparks(e.x, e.y - 20, '#ff7a1a', 16, 8);
        shake = Math.max(shake, 10);
        play('slam');
        break;
      case 'gobBounce':
        dust(e.x, e.y + 20, 3);
        play('blink');
        break;
      case 'holeShut':
        sparks(e.x, e.y, '#b090ff', 30, 7);
        play('poof');
        break;
      case 'idle': {
        const lines = ['Hello? Anyone there?', 'Shall we go then?', '\u266A Dum de dum\u2026', 'Is it lunchtime yet?'];
        floatText(e.x, e.y - A.PLAYER_H - 30, lines[Math.floor(Math.random() * lines.length)], '#ffffff', 22);
        break;
      }
      case 'promote':
        floatAbove(e.i, 'Queen!', '#ffd23f');
        play('fanfare');
        break;
      case 'gameOver':
        announce('Game over', 'Out of lives', '#ff6f73', 150);
        play('bell');
        break;
    }
  }

  /** A cheat code gone in: its word over their head, and a sound. */
  const CODE_SOUND = {
    flip: 'whoosh', vault: 'whoosh', luna: 'blink', dance: 'disco', cartwheel: 'whoosh', turbo: 'zap', charge: 'slide',
    rugby: 'slide', water: 'splash', jemini: 'grow', kyle: 'poof', shree: 'whoosh', shaan: 'pew', priya: 'pew',
    bear: 'whoosh', parimal: 'horn', daniel: 'spikes', edward: 'tapeStop', spreadbury: 'fanfare', mamtora: 'raga',
    jay: 'organ', leo: 'roar', ludo: 'clang', tony: 'organ', daddy: 'zap', mummy: 'tinkle', simon: 'blink',
    blake: 'roar', lizzie: 'slide', briony: 'tinkle', paul: 'lullaby', super: 'fanfare', boat: 'splash', swim: 'splash',
    swarm: 'zap', pumpkin: 'organ', avalanche: 'slam', eruption: 'roar', mirage: 'poof', cowabunga: 'splash',
    gobstopper: 'tinkle', blackhole: 'tapeStop',
  };
  const PIECE_NAMES = { pawn: 'Pawn', knight: 'Knight', bishop: 'Bishop', rook: 'Rook', queen: 'Queen', king: 'King' };
  function onCheat(e) {
    let word = e.code.length > 12 ? 'Super!' : `${e.code}!`;
    if (e.what === 'turbo') word = 'Grandpa: turbo!';
    if (e.what === 'charge') word = 'Grandpa: charge!';
    if (e.piece) word = `Tony: ${PIECE_NAMES[e.piece]}!`;
    floatAbove(e.i, word, '#ffd23f');
    const d = pdisp[e.i];
    if (e.what === 'luna' && e.from) { sparks(e.from.x, e.from.y - 50, '#c8a2ff', 14, 4); }
    if (d && ['kyle', 'luna', 'jemini'].includes(e.what)) sparks(d.x, d.y - 50, '#ffffff', 14, 4);
    if (e.what === 'water') announce('Flood!', 'Type BOAT or SWIM', '#7ac8ff', 100);
    if (e.what === 'edward') announce('Time stopped', null, '#fff3c8', 60);
    play(CODE_SOUND[e.what] || 'blink');
  }
  function floatAbove(i, text, color) {
    const d = pdisp[i];
    if (d) floatText(d.x, d.y - A.PLAYER_H - 40, text, color, 26);
  }

  // ---- Results ---------------------------------------------------------------

  function showResult(won) {
    if (!snap) return;
    $('adv-result-title').textContent = won ? 'Champions!' : 'Game over';
    // On your own, your score; together, each player's is in the table below.
    const team = snap.players.length > 1;
    const yours = team ? '' : ` \u00B7 Score ${(snap.players[0].stats.score || 0).toLocaleString()}`;
    $('adv-score').textContent = won
      ? `All ${A.LEVELS.length} bosses down${yours}`
      : `Reached level ${snap.level + 1}: ${A.LEVELS[snap.level].name}${yours}`;
    // Secrets only get a mention once you've found some.
    if (snap.secrets || snap.golden) {
      $('adv-score').textContent += ` \u00B7 Secrets ${snap.secrets}${snap.golden ? ` \u00B7 Golden gloves ${snap.golden}/${A.LEVELS.length}` : ''}`;
    }
    const ps = snap.players;
    const head = $('adv-stat-head');
    head.textContent = '';
    head.append(document.createElement('th'));
    ps.forEach((p, i) => {
      const th = document.createElement('th');
      th.textContent = p.name + (isYou(i) ? ' (you)' : '');
      th.style.color = art().PALETTE[i].name;
      head.append(th);
    });
    const rows = [
      ...(ps.length > 1 ? [['Score', (p) => (p.stats.score || 0).toLocaleString()]] : []),
      ...(snap.versus ? [['Rivals knocked out', (p) => p.stats.rivalKos]] : []),
      ['Creatures knocked out', (p) => p.stats.kos],
      ['Coins', (p) => p.stats.coins],
      ['Damage dealt', (p) => p.stats.damage],
      ['Fell down a hole', (p) => p.stats.falls],
      ['Cheat codes', (p) => p.stats.codes],
    ];
    if (snap.stars) $('adv-score').textContent += ` \u00B7 Team challenges ${snap.stars}/${A.LEVELS.length}`;
    const body = $('adv-stat-body');
    body.textContent = '';
    for (const [label, fn] of rows) {
      const tr = document.createElement('tr');
      for (const cell of [label, ...ps.map(fn)]) {
        const td = document.createElement('td');
        td.textContent = cell;
        tr.append(td);
      }
      body.append(tr);
    }
    $('adv-result').hidden = false;
  }

  // ---- The leaderboard ----------------------------------------------------------

  /** Fills a list with leaderboard entries (the one at `mine`, 1-based, picked out). */
  function fillBoard(list, scores, mine = 0) {
    list.textContent = '';
    if (!scores.length) {
      const li = document.createElement('li');
      li.className = 'board-empty';
      li.textContent = 'No scores yet. Be the first!';
      list.append(li);
      return;
    }
    scores.forEach((e, k) => {
      const li = document.createElement('li');
      if (k + 1 === mine) li.className = 'mine';
      const who = document.createElement('span');
      who.className = 'who';
      who.textContent = e.name;
      // One game's score says how far they got; a total is from all their games.
      if (e.level) {
        const how = document.createElement('small');
        const L = A.LEVELS[e.level - 1];
        how.textContent = (e.won ? 'Beat every boss' : `Reached level ${e.level}${L ? `: ${L.name}` : ''}`)
          + (e.from > 1 ? ` (from level ${e.from})` : '');
        who.append(how);
      }
      // Played together: who with (the score is this player's own).
      if (Array.isArray(e.with) && e.with.length) {
        const mates = document.createElement('small');
        mates.className = 'each';
        mates.textContent = `with ${art().listNames(e.with)}`;
        who.append(mates);
      }
      const pts = document.createElement('span');
      pts.className = 'pts';
      pts.textContent = e.score.toLocaleString();
      li.append(who, pts);
      list.append(li);
    });
  }

  /** The end of an adventure: where you came (with your own score). */
  function showRank(msg) {
    const rank = $('adv-rank');
    rank.hidden = false;
    const board = msg.players > 1 ? `${msg.players}-player leaderboard` : 'solo leaderboard';
    const you = isYou(me) ? `You're` : `${names[me]} is`;
    rank.textContent = msg.rank === 1 ? `${you} top of the ${board}!`
      : msg.rank ? `${you} number ${msg.rank} on the ${board}!`
        : isYou(me) ? `Not on the ${board} this time.` : '';
    const list = $('adv-board');
    fillBoard(list, msg.top.slice(0, 5), msg.rank);
    list.hidden = false;
  }

  /** The lobby's leaderboard (one board for each size of team, and total points): fetched when the page opens, and fresh whenever it's opened. */
  let boardPlayers = '1'; // or 'total'
  async function loadBoard() {
    const list = $('leaderboard-list');
    if (!list) return;
    const asked = boardPlayers;
    try {
      const res = await fetch(`/api/leaderboard?players=${asked}`, { cache: 'no-store' });
      const data = await res.json();
      if (asked !== boardPlayers) return; // they've picked another board since
      fillBoard(list, (data.scores || []).slice(0, 10));
    } catch {
      list.textContent = '';
      const li = document.createElement('li');
      li.className = 'board-empty';
      li.textContent = 'The leaderboard is taking a break. Try again in a moment.';
      list.append(li);
    }
  }
  if ($('leaderboard')) {
    $('leaderboard').addEventListener('toggle', () => { if ($('leaderboard').open) loadBoard(); });
    document.querySelectorAll('[data-board]').forEach((b) => b.addEventListener('click', () => {
      boardPlayers = b.dataset.board;
      document.querySelectorAll('[data-board]').forEach((t) => {
        const on = t === b;
        t.classList.toggle('on', on);
        t.setAttribute('aria-selected', String(on));
      });
      $('leaderboard-note').hidden = boardPlayers !== 'total';
      loadBoard();
    }));
    // From a notification: open at the board it was about.
    const linked = new URLSearchParams(location.search).get('board');
    const tab = [...document.querySelectorAll('[data-board]')].find((b) => b.dataset.board === linked);
    if (tab) {
      history.replaceState(null, '', location.pathname);
      $('leaderboard').open = true;
      tab.click();
      $('leaderboard').scrollIntoView();
    } else loadBoard();
  }

  function showNotice(text) {
    $('adv-menu').hidden = true;
    $('adv-result').hidden = true;
    $('adv-notice-text').textContent = text;
    $('adv-notice').hidden = false;
  }

  // ---- The menu: pause (on your own), save & quit, or quit ---------------------

  let savedNow = null; // your save, as the lobby shows it
  const solo = () => !!snap && snap.players.filter((p) => !p.left).length === 1;

  function openMenu() {
    if (!isActive() || !snap || !$('adv-result').hidden || !$('adv-notice').hidden) return;
    $('adv-menu-note').textContent = solo()
      ? 'Paused. Saving keeps your place at the start of this level.'
      : 'The others keep playing. Saving keeps your place at the start of this level.';
    $('adv-menu').hidden = false;
    for (const k of Object.keys(held)) if (held[k]) setHold(k, false);
    tellServer();
    if (solo()) art().send({ t: 'pause', on: true });
    $('adv-menu-back').focus();
  }
  function closeMenu() {
    if ($('adv-menu').hidden) return;
    $('adv-menu').hidden = true;
    art().send({ t: 'pause', on: false });
  }
  // Break reminders (cheetahmoongames.com/break.js): held while a level's on
  // (client.js asks), and when one shows the menu opens, which pauses if
  // you're on your own.
  window.BoxerAdventurePlaying = () => isActive() && !!snap && !levelOver && $('adv-menu').hidden && $('adv-notice').hidden;
  window.addEventListener('cheetahmoon:pause', () => { if (!levelOver) openMenu(); });
  $('adv-menu-btn').addEventListener('click', () => ($('adv-menu').hidden ? openMenu() : closeMenu()));
  $('adv-menu-back').addEventListener('click', closeMenu);
  $('adv-menu-save').addEventListener('click', () => {
    $('adv-menu').hidden = true;
    tellServer();
    ahead = null;
    art().send({ t: 'saveQuit' });
    showKeyboard(false);
    snap = null;
    art().show('lobby');
    $('adv-continue-text').textContent = 'Saving…';
    $('adv-continue').hidden = false;
  });
  $('adv-menu-quit').addEventListener('click', () => {
    $('adv-menu').hidden = true;
    toLobby();
  });

  /** The lobby's "carry on" box: where your save had got to. */
  function showSave(save, note) {
    savedNow = save || null;
    const box = $('adv-continue');
    if (!save) {
      box.hidden = !note;
      $('adv-continue-text').textContent = note || '';
      $('adv-continue-solo').hidden = $('adv-continue-team').hidden = true;
      return;
    }
    const L = A.LEVELS[save.level];
    $('adv-continue-text').textContent = `${note || (save.versus ? 'Your saved Rivals adventure:' : 'Your saved adventure:')} Level ${save.level + 1}${L ? `: ${L.name}` : ''} \u00B7 Score ${Number(save.score).toLocaleString()} \u00B7 Lives ${save.lives}`;
    $('adv-continue-solo').hidden = $('adv-continue-team').hidden = false;
    box.hidden = false;
  }
  const carryOn = (soloPlay) => {
    art().send({ t: 'resume', solo: soloPlay, ahead: window.BoxerCast.connected() });
    $('adv-continue').hidden = true;
  };
  $('adv-continue-solo').addEventListener('click', () => { play('unlock'); carryOn(true); });
  $('adv-continue-team').addEventListener('click', () => { play('unlock'); carryOn(false); });

  function toLobby() {
    showKeyboard(false);
    tellServer();
    ahead = null;
    art().send({ t: 'leave' });
    snap = null;
    $('adv-result').hidden = true;
    $('adv-notice').hidden = true;
    art().show('lobby');
  }
  $('adv-leave').addEventListener('click', toLobby);
  $('adv-notice-ok').addEventListener('click', toLobby);
  $('adv-again').addEventListener('click', () => {
    art().send({ t: 'rematch' });
    $('adv-again').disabled = true;
    if (names.length > 1) $('adv-note').textContent = 'Waiting for the others…';
  });

  // ---- Messages (routed here by client.js) ----------------------------------

  function handle(msg) {
    // Your saved adventure (or none), and what happened when you saved.
    if (msg.t === 'save') { showSave(msg.save); return true; }
    if (msg.t === 'saved') {
      showSave(msg.ok ? msg.save : savedNow, msg.ok ? 'Saved! Carry on any time.' : 'Sorry, that didn’t save.');
      return true;
    }
    if (msg.t === 'start' && msg.mode === 'adventure') {
      closeMenu();
      // A new game: last game's leaderboard place goes.
      $('adv-rank').hidden = true;
      $('adv-board').hidden = true;
      start(msg);
      return true;
    }
    if (!isActive()) return false;
    switch (msg.t) {
      case 'state': if (!ahead) onState(msg.s, msg.e || []); return true;
      case 'takeOver': // the two games don't agree, so the server's it is
        ahead = null;
        press({ t: 'input', ...held });
        return true;
      case 'adventureOver': levelOver = true; $('adv-menu').hidden = true; setTimeout(() => showResult(msg.won), 400); return true;
      case 'leaderboard': setTimeout(() => showRank(msg), 500); return true;
      case 'playerLeft':
        if (snap && $('adv-result').hidden) announce(`${msg.name} left`, 'The rest play on', '#ffffff', 90);
        else $('adv-note').textContent = `${msg.name} left.`;
        return true;
      case 'opponentLeft':
        showNotice('Everyone else has left.');
        return true;
      case 'rematchRequested':
        $('adv-note').textContent = msg.waitingFor && msg.waitingFor.length
          ? `${msg.name} wants to go again. Waiting for ${art().listNames(msg.waitingFor)}.`
          : `${msg.name} wants to go again.`;
        return true;
      case 'rematchWaiting':
        if (msg.waitingFor && msg.waitingFor.length) $('adv-note').textContent = `Waiting for ${art().listNames(msg.waitingFor)}…`;
        return true;
    }
    return false;
  }

  // ---- Input ---------------------------------------------------------------

  const held = { left: false, right: false, jump: false, block: false, down: false };
  const KEY_HOLD = {
    ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'down', KeyC: 'block',
    Space: 'jump', ArrowUp: 'jump', KeyW: 'jump',
  };
  const KEY_ACT = { KeyA: 'punch', KeyX: 'punch', KeyB: 'kick', KeyZ: 'kick' };

  function setHold(key, value) {
    if (held[key] === value) return;
    held[key] = value;
    press({ t: 'input', ...held });
  }

  // Cheat codes: every letter goes to the server, which checks the word. A
  // letter that carries on a code (the W in swim, the A in kalya) doesn't
  // also jump or punch, and the one that finishes it doesn't either.
  const typed = [];
  const CODES = Object.keys(A.CODES);
  const CODE_MAX = Math.max(...CODES.map((c) => c.length));
  function checkCheat(e) {
    if (e.repeat || !/^[a-z]$/i.test(e.key)) return false;
    const k = e.key.toLowerCase();
    press({ t: 'type', k });
    typed.push(k);
    if (typed.length > CODE_MAX) typed.shift();
    const word = typed.join('');
    const codes = [...CODES, A.LEVEL_CODES[lvl().theme].word]; // and this level's own
    if (codes.some((c) => word.endsWith(c))) { typed.length = 0; return 'done'; }
    const partway = codes.some((c) => {
      for (let n = Math.min(c.length - 1, word.length); n >= 2; n--) if (word.endsWith(c.slice(0, n))) return true;
      return false;
    });
    return partway ? 'typing' : false;
  }

  window.addEventListener('keydown', (e) => {
    if (!isActive() || e.target.tagName === 'INPUT') return;
    if (e.code === 'Escape') { e.preventDefault(); if ($('adv-menu').hidden) openMenu(); else closeMenu(); return; }
    if (!$('adv-menu').hidden) return; // the menu's open: no playing underneath it
    play('unlock');
    const letter = /^Key[A-Z]$/.test(e.code);
    const cheating = checkCheat(e);
    if (letter && cheating) { e.preventDefault(); return; }
    if (e.code === 'KeyM') { art().sound.toggle(); return; }
    const hold = KEY_HOLD[e.code];
    if (hold) {
      e.preventDefault();
      // Held first, then the press, so the server sees them in that order.
      setHold(hold, true);
      if (hold === 'jump' && !e.repeat) press({ t: 'action', a: 'jump' });
    }
    if (KEY_ACT[e.code]) {
      e.preventDefault();
      if (!e.repeat) press({ t: 'action', a: KEY_ACT[e.code] });
    }
  });
  window.addEventListener('keyup', (e) => {
    if (KEY_HOLD[e.code] && isActive()) setHold(KEY_HOLD[e.code], false);
  });
  window.addEventListener('blur', () => {
    if (isActive()) Object.keys(held).forEach((k) => setHold(k, false));
  });

  // The letter pad for cheat codes on a phone (the ⌨ button).
  const kb = $('adv-kb');
  ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'].forEach((row, r) => {
    const div = document.createElement('div');
    div.className = 'kb-row';
    for (const k of row) {
      const b = document.createElement('button');
      b.textContent = k.toUpperCase();
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        play('unlock');
        press({ t: 'type', k });
        b.classList.add('hit');
        setTimeout(() => b.classList.remove('hit'), 120);
      });
      div.append(b);
    }
    if (r === 2) {
      const close = document.createElement('button');
      close.className = 'kb-close';
      close.textContent = '\u2715';
      close.setAttribute('aria-label', 'Hide keyboard');
      close.addEventListener('pointerdown', (e) => { e.preventDefault(); showKeyboard(false); });
      div.append(close);
    }
    kb.append(div);
  });
  function showKeyboard(on) {
    kb.hidden = !on;
    $('adv-kb-toggle').classList.toggle('on', on);
  }
  $('adv-kb-toggle').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    play('unlock');
    showKeyboard(kb.hidden);
  });

  // The level to start on, in the lobby.
  const levelButtons = document.querySelectorAll('[data-adv-level]');
  const pickLevel = (n) => levelButtons.forEach((b) => {
    const on = Number(b.dataset.advLevel) === n;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(on));
  });
  try { pickLevel(Number(localStorage.getItem('boxer-adv-level')) || 0); } catch { /* ignore */ }
  levelButtons.forEach((b) => b.addEventListener('click', () => {
    pickLevel(Number(b.dataset.advLevel));
    try { localStorage.setItem('boxer-adv-level', b.dataset.advLevel); } catch { /* ignore */ }
  }));

  document.querySelectorAll('#adventure .touch button:not(#adv-kb-toggle)').forEach((btn) => {
    const hold = btn.dataset.advHold;
    const act = btn.dataset.advAct;
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      play('unlock');
      btn.classList.add('on');
      if (hold) setHold(hold, true);
      if (act) press({ t: 'action', a: act });
    });
    const release = () => {
      btn.classList.remove('on');
      if (hold) setHold(hold, false);
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('pointerleave', release);
  });

  // ---- Drawing helpers --------------------------------------------------------

  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  function mix(a, b, k) {
    const pa = parseInt(a.slice(1), 16);
    const pb = parseInt(b.slice(1), 16);
    const ch = (s) => Math.round(((pa >> s) & 255) * (1 - k) + ((pb >> s) & 255) * k);
    return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
  }
  // A cheap, steady pseudo-random number for a position, for scenery.
  const hash = (n) => {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  function ellipse(x, y, rx, ry, color, rot = 0) {
    if (ground && color.startsWith('rgba(0,0,0')) {
      // A creature's shadow lies on the ground, not on the sprite.
      const art = ctx;
      const at = ground;
      ground = null;
      ctx = at;
      try { ellipse(x, y, rx, ry, color, rot); } finally { ctx = art; ground = at; }
      return;
    }
    const w = Math.max(0.1, Math.abs(rx));
    const h = Math.max(0.1, Math.abs(ry));
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, y, w, h, rot, 0, Math.PI * 2);
    ctx.fill();
    // On a creature, anything big and solid is round, not flat.
    if (ground && w > 9 && h > 7 && !color.startsWith('rgba')) {
      FX.volume(ctx, x, y, w, h, 0.9);
      if ((w > 26 && h > 18) || (!FX.fine() && w > 12 && FX.slowness() < 2)) ink(1.6);
    }
  }
  /** Inks the edge of the path just filled. */
  function ink(width = 2) {
    ctx.strokeStyle = FX.INK;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.lineJoin = 'miter';
  }
  /** Strokes the current path as an arm: inked, with light along the top. */
  function armStroke(color, width) {
    ctx.lineCap = 'round';
    if (FX.slowness() < 2) {
      ctx.strokeStyle = FX.INK;
      ctx.lineWidth = width + 4;
      ctx.stroke();
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
    if (!FX.fine()) return;
    ctx.save();
    ctx.translate(-width * 0.16, -width * 0.14);
    for (const [w, a] of [[0.62, 0.09], [0.4, 0.1], [0.18, 0.1]]) {
      ctx.strokeStyle = `rgba(255,240,205,${a})`;
      ctx.lineWidth = width * w;
      ctx.stroke();
    }
    ctx.restore();
  }
  // While a creature is drawn as a sprite: the canvas it will go on (in the creature's own place).
  let ground = null;
  function spriteOf(box, opts, draw) {
    const real = ctx;
    FX.sprite(real, box, opts, (art) => {
      ctx = art;
      ground = real;
      try { draw(); } finally { ctx = real; ground = null; }
    });
  }
  function heartShape(x, y, s, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y + s * 0.35);
    ctx.bezierCurveTo(x - s, y - s * 0.4, x - s * 0.45, y - s * 1.05, x, y - s * 0.45);
    ctx.bezierCurveTo(x + s * 0.45, y - s * 1.05, x + s, y - s * 0.4, x, y + s * 0.35);
    ctx.fill();
  }
  function glove(x, y, s, color) {
    // s is negative for one facing left.
    const k = Math.abs(s);
    const line = Math.max(1.4, k * 1.3);
    const oval = (ox, oy, rx, ry) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(ox, oy, rx * k, ry * k, 0, 0, Math.PI * 2);
      ctx.fill();
      FX.volume(ctx, ox, oy, rx * k, ry * k, 1.1);
      ink(line);
    };
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.rect(x - 9 * s, y + 8 * s, 16 * s, 5 * s);
    ctx.fill();
    ink(line);
    oval(x, y, 11, 10);
    oval(x - 8 * s, y + 2 * s, 5, 6);
    ellipse(x + 2 * s, y - 5 * k, 4 * k, 2 * k, 'rgba(255,255,255,0.65)');
  }
  function eye(x, y, r, lookX, lookY = 0) {
    ellipse(x, y, r, r, '#ffffff');
    ellipse(x + lookX * r * 0.4, y + lookY * r * 0.3, r * 0.5, r * 0.55, '#1a1a1a');
    ellipse(x + lookX * r * 0.4 + r * 0.15, y - r * 0.2, r * 0.15, r * 0.15, '#ffffff');
  }

  // The team challenges, drawn by coop-client.js.
  const coopArt = window.BoxerCoopArt({
    ctx, ellipse, roundRect, star: drawStar, announce, floatText, sparks, dust, play,
    shake: (n) => { shake = Math.max(shake, n); },
  });

  // ---- The level --------------------------------------------------------------

  const lvl = () => A.LEVELS[snap ? snap.level : 0];
  const surf = (x, y) => A.surfaceBelow(lvl(), x, y);

  // Each level's colours.
  const THEMES = {
    meadow: {
      sky: ['#4aa8ff', '#bfe6ff', '#e8f7ff'], dusk: ['#3a2a6e', '#ff9a5a', '#ffd27a'], far: '#8fb3d9', farDusk: '#6a4f8a',
      near: '#6fc46a', nearDusk: '#4f7a3c', dirt: '#7a4a24', stone: '#5e3417', top: '#3f9b3a', topLight: '#58c24f',
      plank: '#a8662f', plankDark: '#7d4820', flowers: true, sun: true,
    },
    forest: {
      sky: ['#070b24', '#1d1f4a', '#3a2f5e'], far: '#1a2142', near: '#122a1c', dirt: '#3b2a1e', stone: '#2a1d14',
      top: '#2f5e3a', topLight: '#3f7a4a', plank: '#5e4630', plankDark: '#3d2c1c', moon: true, trees: true, fireflies: true,
    },
    snow: {
      sky: ['#8fbfe8', '#d2e8fa', '#f4fbff'], far: '#b8cde3', near: '#e3edf7', dirt: '#9cc2e2', stone: '#7fa7cb',
      top: '#e9f2fb', topLight: '#ffffff', plank: '#b98b5a', plankDark: '#8a6238', snowfall: true, sun: true, caps: true,
    },
    volcano: {
      sky: ['#1e0a0a', '#5e1f12', '#b9481c'], far: '#2c1210', near: '#3a1d18', dirt: '#463632', stone: '#2f2321',
      top: '#5c4a45', topLight: '#74605a', plank: '#5a4440', plankDark: '#3a2a27', lava: true, embers: true,
    },
  };
  Object.assign(THEMES, {
    desert: {
      sky: ['#5ab4ff', '#ffe0a0', '#fff2d0'], far: '#e8b878', near: '#d9a25a', dirt: '#c88a48', stone: '#a86c30',
      top: '#e8c078', topLight: '#f8dca0', plank: '#a8763a', plankDark: '#7a5226', sun: true, cacti: true, sand: true,
    },
    beach: {
      sky: ['#3aa0ff', '#a8e0ff', '#e8f8ff'], far: '#7ac0e0', near: '#e8d29a', dirt: '#d8b878', stone: '#b89858',
      top: '#f4e2b0', topLight: '#fff4d0', plank: '#a8763a', plankDark: '#7a5226', sun: true, sea: true, water: true, palms: true,
    },
    candy: {
      sky: ['#ff9ad8', '#ffd0ec', '#fff0fa'], far: '#c8a0ff', near: '#ffb0d8', dirt: '#8a4a2a', stone: '#6a3418',
      top: '#ff7ab8', topLight: '#ffb0dc', plank: '#ffffff', plankDark: '#e0202a', lollies: true, sprinkles: true,
    },
    moon: {
      sky: ['#02030a', '#0a0e24', '#1a1e3a'], far: '#3a3e52', near: '#6a6e80', dirt: '#8a8c98', stone: '#5e606c',
      top: '#b0b2bc', topLight: '#d0d2da', plank: '#8a94a4', plankDark: '#4a5260', space: true, craters: true,
    },
  });
  // The mist between the hills, the middle row of hills, and what platforms are made of.
  const AIR = {
    meadow: { fog: '226,242,255', a: 0.55, mid: '#7fb98f', midDusk: '#6b5a72', made: 'wood', far: 'round', near: 'round', leaf: '#4f9f52', leaf2: '#5fb060' },
    forest: { fog: '96,104,170', a: 0.34, mid: '#17263a', made: 'wood' },
    snow: { fog: '244,250,255', a: 0.6, mid: '#cddcec', made: 'wood', near: 'pine', leaf: '#6f96a8', leaf2: '#4f7c8c' },
    volcano: { fog: '214,84,34', a: 0.26, mid: '#321512', made: 'stone', near: 'spike', leaf: '#241010', leaf2: '#2c1613' },
    desert: { fog: '255,236,196', a: 0.5, mid: '#e0ac68', made: 'wood', near: 'mesa', leaf: '#c9874a', leaf2: '#d2945a' },
    beach: { fog: '226,246,255', a: 0.45, mid: '#a8d4c0', made: 'wood' },
    candy: { fog: '255,238,250', a: 0.55, mid: '#e0a4ec', made: 'candy', near: 'round', leaf: '#ff8cc6', leaf2: '#b98cff' },
    moon: { fog: '96,108,170', a: 0.22, mid: '#50546a', made: 'metal', near: 'spike', leaf: '#5a5e74', leaf2: '#74788c' },
  };
  const theme = () => THEMES[lvl().theme];
  const air = () => AIR[lvl().theme];

  const CLOUDS = Array.from({ length: 40 }, (_, k) => ({ x: k * 330 + hash(k) * 200, y: 50 + hash(k + 9) * 140, s: 0.6 + hash(k + 3) * 0.8 }));

  // The hills are in rows, each moving faster than the one behind, with mist
  // lying in front of each. A row never changes, so it's painted a piece at a
  // time and then copied (FX.strip): working out every hill, tree and layer of
  // mist again each frame is too much for an old laptop.
  const LOW = A.GROUND_Y + 2; // the hills go down behind the ground this far
  const holes = new Map();
  /** Is there a gap in the ground on screen? */
  function holeInView() {
    const L = lvl();
    if (!holes.has(L)) {
      const gaps = [];
      let end = -60;
      for (const s of [...L.solids].sort((a, b) => a.x - b.x)) {
        if (s.x > end) gaps.push([end, s.x]);
        end = Math.max(end, s.x + s.w);
      }
      gaps.push([end, Infinity]);
      holes.set(L, gaps);
    }
    return holes.get(L).some(([x0, x1]) => x1 > cam - 20 && x0 < cam + W + 20);
  }

  let nearSunset = false; // it's coming: get its hills ready
  let sunset = 0; // how far the hills have turned, on an old machine
  let sunsetAt = 0;
  /** How far the hills have turned to sunset, when the sky has by `dusk`. */
  function hillDusk(dusk) {
    nearSunset = !!theme().dusk && cam > lvl().arenaX - 3400;
    // Halfway from one painting to the other costs twice as much to draw. With
    // no time to spare, that's over with in a moment, not all the way along.
    const now = performance.now();
    const step = Math.min(50, now - sunsetAt) / 1200;
    sunsetAt = now;
    sunset = clamp01(sunset + (dusk > 0.5 ? step : -step));
    return FX.fine() ? dusk : sunset;
  }

  function hillRow(name, par, y0, y1, dusk) {
    const row = (k) => ({
      key: `hills|${lvl().theme}|${name}|${k}`,
      length: A.LEVEL_END * par + W,
      y0,
      y1,
      draw(c, x0, x1) {
        const real = ctx;
        ctx = c;
        try { for (const n of name.split('+')) paintHills(n, x0, x1, k); } finally { ctx = real; }
      },
    });
    // Sunset is a second painting, fading in over the first.
    if (dusk < 1) FX.strip(ctx, W, cam * par, row(0));
    if (dusk > 0) {
      ctx.globalAlpha = dusk;
      FX.strip(ctx, W, cam * par, row(1));
      ctx.globalAlpha = 1;
    } else if (nearSunset) FX.warm(cam * par, row(1));
  }

  /** One row, from x0 to x1 along it. dusk: 0 for day, 1 for sunset. */
  function paintHills(name, x0, x1, dusk) {
    const T = theme();
    const M = air();
    const mist = (y0, y1, k) => {
      ctx.save();
      ctx.translate(x0, 0);
      FX.fog(ctx, x1 - x0, y0, y1, M.fog, M.a * k * (1 - dusk * 0.45));
      ctx.restore();
    };
    const ridgeAt = (x, base, amp, f1, f2) => base - Math.abs(Math.sin(x * f1)) * amp - Math.sin(x * f2) * amp * 0.3;
    const from = Math.floor(x0 / 20) * 20 - 20;
    const ridge = (base, amp, color, f1, f2) => {
      const path = () => {
        ctx.beginPath();
        for (let x = from; x <= x1 + 40; x += 20) ctx.lineTo(x, ridgeAt(x, base, amp, f1, f2));
      };
      path();
      ctx.lineTo(x1 + 40, H);
      ctx.lineTo(from, H);
      ctx.fillStyle = color;
      ctx.fill();
      // Lit along the top, darker going down.
      const shade = ctx.createLinearGradient(0, base - amp * 1.2, 0, base + 40);
      shade.addColorStop(0, 'rgba(255,240,205,0.16)');
      shade.addColorStop(0.5, 'rgba(255,240,205,0)');
      shade.addColorStop(1, 'rgba(26,22,74,0.16)');
      ctx.fillStyle = shade;
      ctx.fill();
      path();
      ctx.strokeStyle = T.moon || T.lava || T.space ? 'rgba(255,248,226,0.1)' : 'rgba(255,248,226,0.26)';
      ctx.lineWidth = 2;
      ctx.stroke();
    };
    /** Trees, rocks or spires standing along a row of hills. */
    const stand = (kind, seed, base, amp, f1, f2, step, size) => {
      const first = Math.floor((x0 - 90) / step);
      for (let k = first; k * step < x1 + 90; k++) {
        if (hash(k * 3 + seed) < 0.35) continue;
        const x = k * step + hash(k) * step * 0.7;
        const y = ridgeAt(x, base, amp, f1, f2) + 5;
        const s = size * (0.7 + hash(k + 8) * 0.6);
        ctx.fillStyle = mix(k % 2 ? M.leaf : M.leaf2, '#4a3a5e', dusk * 0.5);
        ctx.beginPath();
        if (kind === 'round') {
          ctx.rect(x - s * 0.07, y - s * 0.6, s * 0.14, s * 0.6);
          for (const [ox, oy, r] of [[-0.26, -0.72, 0.28], [0.26, -0.7, 0.27], [0, -0.98, 0.33]]) {
            ctx.moveTo(x + (ox + r) * s, y + oy * s);
            ctx.arc(x + ox * s, y + oy * s, r * s, 0, Math.PI * 2);
          }
          ctx.fill();
          ctx.fillStyle = 'rgba(255,248,210,0.2)';
          ctx.beginPath();
          ctx.arc(x - s * 0.1, y - s * 1.06, s * 0.17, 0, Math.PI * 2);
          ctx.fill();
        } else if (kind === 'pine') {
          for (let n = 0; n < 3; n++) {
            const hw = s * (0.42 - n * 0.1);
            const ty = y - s * (0.15 + n * 0.36);
            ctx.moveTo(x - hw, ty);
            ctx.lineTo(x, ty - s * 0.55);
            ctx.lineTo(x + hw, ty);
          }
          ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,0.5)'; // snow on the boughs
          ctx.beginPath();
          for (let n = 0; n < 3; n++) {
            const ty = y - s * (0.15 + n * 0.36);
            ctx.moveTo(x - s * (0.2 - n * 0.045), ty - s * 0.28);
            ctx.lineTo(x, ty - s * 0.55);
            ctx.lineTo(x + s * 0.06, ty - s * 0.32);
          }
          ctx.fill();
        } else if (kind === 'mesa') {
          ctx.moveTo(x - s * 0.8, y);
          ctx.lineTo(x - s * 0.5, y - s * 0.75);
          ctx.lineTo(x + s * 0.45, y - s * 0.75);
          ctx.lineTo(x + s * 0.8, y);
          ctx.fill();
          ctx.fillStyle = 'rgba(120,60,30,0.2)';
          ctx.fillRect(x - s * 0.6, y - s * 0.5, s * 1.2, s * 0.08);
          ctx.fillRect(x - s * 0.68, y - s * 0.28, s * 1.36, s * 0.06);
        } else {
          ctx.moveTo(x - s * 0.5, y);
          ctx.lineTo(x - s * 0.22, y - s * 0.6);
          ctx.lineTo(x - s * 0.02, y - s * 1.05);
          ctx.lineTo(x + s * 0.18, y - s * 0.5);
          ctx.lineTo(x + s * 0.45, y);
          ctx.fill();
          ctx.fillStyle = 'rgba(255,230,200,0.13)';
          ctx.beginPath();
          ctx.moveTo(x - s * 0.5, y);
          ctx.lineTo(x - s * 0.22, y - s * 0.6);
          ctx.lineTo(x - s * 0.02, y - s * 1.05);
          ctx.lineTo(x - s * 0.1, y);
          ctx.fill();
        }
      }
    };
    const firs = (base, color, size) => {
      const step = 70 * size;
      for (let k = Math.floor(x0 / step) - 1; k * step < x1 + step; k++) {
        const hgt = (120 + hash(k) * 80) * size;
        // A fir, in ragged tiers, with moonlight down one side.
        const mid = (k + 0.5) * step;
        ctx.fillStyle = color;
        ctx.beginPath();
        for (let n = 0; n < 4; n++) {
          const ty = base - hgt * n * 0.22;
          const hw = step * (0.52 - n * 0.1);
          ctx.moveTo(mid - hw, ty);
          ctx.quadraticCurveTo(mid - hw * 0.3, ty - hgt * 0.12, mid, ty - hgt * (n === 3 ? 0.34 : 0.4));
          ctx.quadraticCurveTo(mid + hw * 0.3, ty - hgt * 0.12, mid + hw, ty);
        }
        ctx.fill();
        ctx.fillStyle = 'rgba(150,170,255,0.09)';
        ctx.beginPath();
        for (let n = 0; n < 4; n++) {
          const ty = base - hgt * n * 0.22;
          const hw = step * (0.52 - n * 0.1);
          ctx.moveTo(mid + hw, ty);
          ctx.quadraticCurveTo(mid + hw * 0.3, ty - hgt * 0.12, mid, ty - hgt * (n === 3 ? 0.34 : 0.4));
          ctx.lineTo(mid + hw * 0.3, ty);
        }
        ctx.fill();
      }
      ctx.fillStyle = color;
      ctx.fillRect(x0, base - 2, x1 - x0, H);
      mist(base - 150, base + 10, 0.9);
    };
    if (name === 'far') {
      ridge(380, 140, T.farDusk ? mix(T.far, T.farDusk, dusk) : T.far, 0.0031, 0.011);
      if (T.caps) {
        // Snow on the peaks: down from the ridge line, part way to the snow line.
        const ridgeY = (x) => ridgeAt(x, 380, 140, 0.0031, 0.011);
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.beginPath();
        for (let x = from; x <= x1 + 40; x += 10) ctx.lineTo(x, Math.min(ridgeY(x), 300));
        for (let x = Math.floor(x1 / 20) * 20 + 40; x >= from; x -= 10) {
          const top = ridgeY(x);
          ctx.lineTo(x, top < 300 ? top + (300 - top) * 0.45 + Math.sin(x * 0.2) * 3 : 300);
        }
        ctx.fill();
      }
      mist(250, 430, 1);
    } else if (name === 'mid') {
      ridge(408, 96, T.dusk ? mix(M.mid, M.midDusk, dusk) : M.mid, 0.0044, 0.0137);
      if (M.far) stand(M.far, 0.32, 408, 96, 0.0044, 0.0137, 74, 24);
      mist(300, 450, 0.8);
    } else if (name === 'firs') {
      firs(430, T.far, 1.2);
    } else if (name === 'nearFirs') {
      firs(470, T.near, 1.6);
      mist(400, 500, 0.4);
    } else if (name === 'shore') {
      ridge(460, 24, T.near, 0.004, 0.013);
      mist(400, 500, 0.4);
    } else {
      ridge(430, 70, T.nearDusk ? mix(T.near, T.nearDusk, dusk) : T.near, 0.006, 0.017);
      if (M.near) stand(M.near, 0.45, 430, 70, 0.006, 0.017, 118, 44);
      mist(400, 500, 0.4);
    }
  }

  function drawSky(clock) {
    const room = roomNow();
    if (room) { drawRoomBack(room, clock); return; }
    const T = theme();
    const L = lvl();
    // The meadow turns to sunset as you near the boss.
    const dusk = T.dusk ? clamp01((cam - (L.arenaX - 2400)) / 2400) : 0;
    const col = (k) => (T.dusk ? mix(T.sky[k], T.dusk[k], dusk) : T.sky[k]);
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, col(0));
    g.addColorStop(0.65, col(1));
    g.addColorStop(1, col(2));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, T.sea ? 332 : 472); // the rest is behind the hills
    if (T.sun) {
      const sy = 90 + dusk * 200;
      ellipse(800 - cam * 0.01, sy, 70, 70, 'rgba(255,240,180,0.25)');
      ellipse(800 - cam * 0.01, sy, 44, 44, mix('#fff6c8', '#ff7a3a', dusk));
    }
    if (T.moon) {
      for (let k = 0; k < 60; k++) {
        const sx = (hash(k) * 1400 - cam * 0.02) % W;
        ellipse((sx + W) % W, hash(k + 50) * 300, 1.2, 1.2, `rgba(255,255,255,${0.4 + 0.4 * Math.sin(clock * 2 + k)})`);
      }
      ellipse(780, 100, 60, 60, 'rgba(230,230,255,0.12)');
      ellipse(780, 100, 38, 38, '#f2efd8');
      ellipse(768, 92, 8, 8, '#dcd8bc');
      ellipse(792, 112, 5, 5, '#dcd8bc');
    }
    if (T.lava) {
      // A volcano far off, glowing.
      const vx = 650 - cam * 0.05;
      ctx.fillStyle = '#240c0a';
      ctx.beginPath();
      ctx.moveTo(vx - 300, 420);
      ctx.lineTo(vx - 60, 150);
      ctx.lineTo(vx + 60, 150);
      ctx.lineTo(vx + 300, 420);
      ctx.fill();
      ellipse(vx, 150, 60, 14 + Math.sin(clock * 3) * 3, `rgba(255,120,40,${0.6 + 0.2 * Math.sin(clock * 4)})`);
      for (let k = 0; k < 5; k++) {
        const up = (clock * 30 + k * 40) % 200;
        ellipse(vx + Math.sin(k * 3 + clock) * 20, 140 - up, 18 + up * 0.15, 12 + up * 0.1, `rgba(70,50,50,${0.5 - up / 400})`);
      }
    }
    if (T.space) {
      // Stars, and the Earth hanging in the sky.
      for (let k = 0; k < 90; k++) {
        const sx = (hash(k) * 1400 - cam * 0.02) % W;
        ellipse((sx + W) % W, hash(k + 50) * 380, 1.3, 1.3, `rgba(255,255,255,${0.5 + 0.4 * Math.sin(clock * 2 + k)})`);
      }
      ellipse(760, 120, 56, 56, 'rgba(120,180,255,0.15)');
      ellipse(760, 120, 44, 44, '#2f76e8');
      ellipse(744, 108, 16, 12, '#3bb04a');
      ellipse(776, 132, 14, 9, '#3bb04a');
      ellipse(752, 140, 10, 5, 'rgba(255,255,255,0.7)');
    }
    if (!T.moon && !T.lava && !T.space) {
      for (const c of CLOUDS) {
        const x = ((c.x - cam * 0.15 + clock * 6) % (40 * 330)) - 100;
        if (x < -200 || x > W + 200) continue;
        ctx.globalAlpha = 0.85;
        ellipse(x + 2, c.y + 5 * c.s, 48 * c.s, 19 * c.s, T.sprinkles ? '#e6b4e0' : '#b9cfe8');
        ellipse(x, c.y, 50 * c.s, 20 * c.s, '#ffffff');
        ellipse(x + 30 * c.s, c.y - 12 * c.s, 34 * c.s, 22 * c.s, '#ffffff');
        ellipse(x - 28 * c.s, c.y - 6 * c.s, 28 * c.s, 16 * c.s, '#ffffff');
        ctx.globalAlpha = 1;
      }
    }
    const turned = hillDusk(dusk);
    if (T.sea) {
      // The sea, out to the horizon, with waves.
      hillRow('far', 0.2, 198, 440, turned);
      ctx.fillStyle = '#2f8ad8';
      ctx.fillRect(0, 330, W, H - 330);
      ctx.fillStyle = '#5ab0f0';
      ctx.fillRect(0, 330, W, 6);
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      for (let k = 0; k < 14; k++) {
        const x = ((hash(k) * 1400 - cam * 0.3 + clock * 10) % W + W) % W;
        ctx.fillRect(x, 350 + hash(k + 3) * 70, 26, 2);
      }
      hillRow('shore', 0.5, 396, LOW, turned);
    } else {
      // An older machine has the rows at the back moving as one: fewer to copy.
      const back = T.trees ? [['far', 0.2], ['mid', 0.32], ['firs', 0.3]] : [['far', 0.2], ['mid', 0.32]];
      const [top, bottom] = T.trees ? [188, 480] : [198, 455];
      if (FX.fine()) for (const [name, par] of back) hillRow(name, par, top, bottom, turned);
      else hillRow(back.map(([name]) => name).join('+'), 0.27, top, bottom, turned);
      if (T.trees) hillRow('nearFirs', 0.55, 148, LOW, turned);
      else hillRow('near', 0.45, 270, LOW, turned);
    }
    // Further down there's only something to see in the holes.
    if (!holeInView()) return;
    const low = T.nearDusk ? mix(T.near, T.nearDusk, turned) : T.near;
    ctx.fillStyle = low;
    if (!T.water && !T.lava) ctx.fillRect(0, LOW, W, H - LOW);
    if (T.water) {
      // Sea water down in the holes.
      const wy = 515;
      ctx.fillStyle = '#1f6ab8';
      ctx.fillRect(0, wy - 10, W, H - wy + 10);
      ctx.fillStyle = '#7ac8ff';
      for (let x = 0; x < W; x += 24) ctx.fillRect(x, wy - 10 + Math.sin(clock * 3 + (x + cam) * 0.05) * 3, 14, 3);
    }
    if (T.lava) {
      // Lava down in the holes.
      const ly = 515;
      const lg = ctx.createLinearGradient(0, ly - 30, 0, H);
      lg.addColorStop(0, 'rgba(255,120,30,0)');
      lg.addColorStop(0.3, '#ff7a1a');
      lg.addColorStop(1, '#c2280c');
      ctx.fillStyle = lg;
      ctx.fillRect(0, ly - 30, W, H - ly + 30);
      ctx.fillStyle = '#ffcf4a';
      for (let x = 0; x < W; x += 24) {
        const wy = ly + Math.sin(clock * 3 + (x + cam) * 0.05) * 4;
        ctx.fillRect(x, wy, 14, 3);
      }
    }
  }

  // Snow, fireflies or embers drifting across the screen.
  function drawWeather(clock) {
    const T = theme();
    if (T.snowfall) {
      for (let k = 0; k < 70; k++) {
        const x = ((hash(k) * W + clock * (20 + hash(k + 3) * 30) * Math.sin(k) - cam * 0.6) % W + W) % W;
        const y = (hash(k + 7) * H + clock * (30 + hash(k + 1) * 40)) % H;
        ellipse(x, y, 2 + hash(k + 2) * 2, 2 + hash(k + 2) * 2, 'rgba(255,255,255,0.85)');
      }
    }
    if (T.fireflies) {
      for (let k = 0; k < 18; k++) {
        const x = ((hash(k) * 1600 - cam * 0.8 + Math.sin(clock * 0.7 + k) * 40) % W + W) % W;
        const y = 200 + hash(k + 4) * 250 + Math.cos(clock + k) * 20;
        const a = 0.5 + 0.5 * Math.sin(clock * 3 + k * 2);
        ellipse(x, y, 7, 7, `rgba(220,255,120,${0.15 * a})`);
        ellipse(x, y, 2, 2, `rgba(240,255,170,${a})`);
      }
    }
    if (T.sand) {
      // Sand blowing across in the hot wind.
      ctx.fillStyle = 'rgba(232,192,120,0.6)';
      for (let k = 0; k < 40; k++) {
        const x = ((hash(k) * W - clock * (120 + hash(k + 3) * 80) - cam * 0.6) % W + W) % W;
        const y = 250 + hash(k + 7) * 300 + Math.sin(clock * 2 + k) * 8;
        ctx.fillRect(x, y, 6, 1.5);
      }
    }
    if (T.sprinkles) {
      for (let k = 0; k < 30; k++) {
        const x = ((hash(k) * W + Math.sin(clock + k) * 20 - cam * 0.5) % W + W) % W;
        const y = (hash(k + 7) * H + clock * (25 + hash(k + 1) * 30)) % H;
        ctx.fillStyle = ['#ff3b5c', '#3bd16f', '#5a8cff', '#ffd23f'][k % 4];
        ctx.fillRect(x, y, 5, 2);
      }
    }
    if (T.embers) {
      for (let k = 0; k < 30; k++) {
        const x = ((hash(k) * W + Math.sin(clock + k) * 30 - cam * 0.7) % W + W) % W;
        const y = H - ((hash(k + 9) * H + clock * (25 + hash(k) * 30)) % H);
        ellipse(x, y, 2, 2, `rgba(255,${120 + hash(k) * 100},40,${0.5 + 0.5 * hash(k + 3)})`);
      }
    }
  }

  /**
   * Along the top of the ground: tufts of grass (dry in the desert, sprinkled
   * icing in Candy Land) and small stones. Only ever little things, and in the
   * same places whatever is hidden there, so they give no secrets away.
   */
  function drawEdging(s, x0, x1) {
    const T = theme();
    const bare = T.lava || T.craters || T.caps;
    const blades = (dark) => {
      ctx.beginPath();
      for (let x = Math.floor(x0 / 18) * 18; x < x1; x += 18) {
        if (x < x0 || x + 12 > x1 || (hash(x + 6) < 0.4) !== dark) continue;
        const hgt = 5 + hash(x) * 8;
        const sway = Math.sin(x * 0.03) * 1.6;
        for (const [ox, k, lean] of [[0, 0.65, -3], [3.5, 1, 0.5], [7, 0.75, 3.5]]) {
          ctx.moveTo(x + ox, s.y - 2);
          ctx.quadraticCurveTo(x + ox + 1, s.y - 2 - hgt * k * 0.6, x + ox + 2 + lean + sway * k, s.y - 2 - hgt * k);
          ctx.quadraticCurveTo(x + ox + 4, s.y - 2 - hgt * k * 0.5, x + ox + 4, s.y - 2);
        }
      }
    };
    if (!bare) {
      ctx.fillStyle = T.top;
      blades(true);
      ctx.fill();
      ctx.fillStyle = T.topLight;
      blades(false);
      ctx.fill();
    }
    for (let x = Math.floor(x0 / 46) * 46; x < x1; x += 46) {
      if (hash(x + 21) < 0.55 || x < s.x + 14 || x > s.x + s.w - 14) continue;
      const w = 4 + hash(x + 22) * 5;
      const px = x + hash(x + 23) * 24;
      if (px > s.x + s.w - 12) continue;
      ctx.beginPath();
      ctx.ellipse(px, s.y - 2, w, w * 0.62, 0, Math.PI, 0);
      ctx.fillStyle = mix(T.stone, '#fff4e0', 0.3);
      ctx.fill();
      ink(1.4);
      ellipse(px - w * 0.3, s.y - 2 - w * 0.34, w * 0.35, w * 0.14, 'rgba(255,248,226,0.5)');
    }
  }

  /** What platforms are made of: planks, stone, riveted metal or striped rock. */
  function drawBoard(c, w, h, T) {
    const made = air().made;
    if (made === 'metal') FX.metal(c, 0, 0, w, h, T.plank, T.plankDark, 50);
    else if (made === 'stone') FX.stone(c, 0, 0, w, h, T.plank, T.plankDark);
    else if (made === 'candy') {
      c.save();
      c.beginPath();
      c.rect(0, 0, w, h);
      c.clip();
      c.fillStyle = T.plank;
      c.fillRect(0, 0, w, h);
      c.fillStyle = T.plankDark;
      for (let x = -20; x < w + 20; x += 26) {
        c.beginPath();
        c.moveTo(x, h);
        c.lineTo(x + 12, h);
        c.lineTo(x + 24, 0);
        c.lineTo(x + 12, 0);
        c.fill();
      }
      c.fillStyle = 'rgba(255,255,255,0.6)';
      c.fillRect(0, 3, w, 2);
      c.fillStyle = 'rgba(70,10,50,0.25)';
      c.fillRect(0, h * 0.72, w, h * 0.28);
      c.restore();
    } else FX.wood(c, 0, 0, w, h, T.plank, T.plankDark, 30);
  }

  /** The ground from `from` to `to` along the level: everything on it that keeps still. */
  function paintGround(from, to) {
    const L = lvl();
    const T = theme();
    for (const s of L.solids) {
      if (s.x + s.w < from || s.x > to) continue;
      const x0 = Math.max(s.x, from);
      const x1 = Math.min(s.x + s.w, to);
      ctx.fillStyle = T.dirt;
      ctx.fillRect(x0, s.y, x1 - x0, H - s.y + 10);
      // Layers in the earth, getting darker, with stones set in them.
      const deep = ctx.createLinearGradient(0, s.y, 0, H);
      deep.addColorStop(0, 'rgba(26,18,40,0.34)');
      deep.addColorStop(0.3, 'rgba(26,18,40,0)');
      deep.addColorStop(1, 'rgba(26,18,40,0.42)');
      ctx.fillStyle = deep;
      ctx.fillRect(x0, s.y, x1 - x0, H - s.y + 10);
      ctx.strokeStyle = 'rgba(255,236,200,0.1)';
      ctx.lineWidth = 2;
      for (const down of [34, 58]) {
        ctx.beginPath();
        for (let x = Math.floor(x0 / 20) * 20; x <= x1 + 20; x += 20) ctx.lineTo(Math.max(x0, Math.min(x1, x)), s.y + down + Math.sin(x * 0.021 + down) * 4);
        ctx.stroke();
      }
      for (let x = Math.floor(x0 / 40) * 40; x < x1; x += 40) {
        for (let r = 0; r < 4; r++) {
          const hx = x + hash(x + r * 7) * 40;
          const hy = s.y + 30 + r * 22 + hash(x * 3 + r) * 12;
          if (hx <= x0 + 6 || hx >= x1 - 6 || hy >= H) continue;
          const big = 1 + hash(x + r * 13) * 0.9;
          ellipse(hx, hy + 1.5, 5.6 * big, 3.6 * big, 'rgba(26,18,40,0.4)');
          ellipse(hx, hy, 5 * big, 3 * big, T.stone);
          ellipse(hx - 1.5 * big, hy - 1 * big, 2.4 * big, 1 * big, 'rgba(255,240,210,0.25)');
        }
      }
      // Grass (or snow, or bare rock) on top.
      ctx.fillStyle = T.top;
      ctx.fillRect(x0, s.y - 2, x1 - x0, 14);
      // Its underside hangs down over the earth in ragged clumps.
      ctx.beginPath();
      for (let x = Math.floor(x0 / 14) * 14; x < x1; x += 14) {
        const drop = 4 + hash(x + 3) * 7;
        ctx.moveTo(Math.max(x0, x), s.y + 11);
        ctx.quadraticCurveTo(Math.max(x0, Math.min(x1, x + 7)), s.y + 11 + drop * 2, Math.min(x1, x + 14), s.y + 11);
      }
      ctx.fill();
      ctx.fillStyle = 'rgba(26,18,40,0.16)';
      ctx.fillRect(x0, s.y + 6, x1 - x0, 6);
      ctx.fillStyle = T.topLight;
      ctx.fillRect(x0, s.y - 4, x1 - x0, 7);
      ctx.fillStyle = 'rgba(255,255,240,0.3)';
      ctx.fillRect(x0, s.y - 4, x1 - x0, 1.5);
      drawEdging(s, x0, x1);
      for (let x = Math.floor(x0 / 18) * 18; x < x1; x += 18) {
        if (T.caps) {
          ellipse(x + 9, s.y - 3, 10, 4 + hash(x) * 2, T.topLight);
          continue;
        }
        const inside = x > s.x + 10 && x < s.x + s.w - 10;
        if (T.cacti && inside && hash(x + 0.5) > 0.96) {
          ctx.fillStyle = '#4aa050';
          ctx.fillRect(x + 2, s.y - 22, 6, 22);
          ctx.fillRect(x - 3, s.y - 16, 5, 3);
          ctx.fillRect(x - 3, s.y - 22, 3, 8);
          ctx.fillRect(x + 8, s.y - 12, 5, 3);
          ctx.fillRect(x + 10, s.y - 18, 3, 8);
        }
        if (T.palms && inside && hash(x + 0.5) > 0.975) {
          ctx.strokeStyle = '#8a5a34';
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.moveTo(x, s.y);
          ctx.quadraticCurveTo(x + 10, s.y - 40, x + 4, s.y - 70);
          ctx.stroke();
          for (let k = 0; k < 5; k++) ellipse(x + 4 + Math.cos(k * 1.25) * 18, s.y - 72 + Math.sin(k * 1.25) * 6, 18, 5, '#3f9b4a', k * 1.25);
        }
        if (T.lollies && inside && hash(x + 0.5) > 0.965) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(x + 3, s.y - 30, 3, 30);
          ellipse(x + 4.5, s.y - 34, 10, 10, ['#ff3b5c', '#5a8cff', '#ffd23f', '#3bd16f'][Math.floor(hash(x + 2) * 4)]);
          ellipse(x + 4.5, s.y - 34, 5, 5, 'rgba(255,255,255,0.6)');
        }
        if (T.craters && inside && hash(x + 0.5) > 0.95) ellipse(x + 6, s.y + 14 + hash(x) * 20, 12, 5, T.stone);
      }
      // Dark edges where the ground drops away (icicles on the Peaks).
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      if (s.x >= x0) ctx.fillRect(s.x, s.y, 6, H - s.y);
      if (s.x + s.w <= x1) ctx.fillRect(s.x + s.w - 6, s.y, 6, H - s.y);
    }
  }

  function paintPlatform(p, T) {
    if (!T.caps) {
      // Legs, going off into the shade.
      for (const lx of [p.x + 7, p.x + p.w - 15]) {
        ctx.fillStyle = FX.INK;
        ctx.globalAlpha = 0.75;
        ctx.fillRect(lx - 1, p.y + 16, 10, 25);
        ctx.globalAlpha = 1;
        ctx.fillStyle = air().made === 'candy' ? '#e8a8c8' : T.plankDark;
        ctx.fillRect(lx, p.y + 16, 8, 24);
        ctx.fillStyle = 'rgba(255,240,205,0.2)';
        ctx.fillRect(lx, p.y + 16, 2, 24);
        ctx.fillStyle = 'rgba(26,18,40,0.4)';
        ctx.fillRect(lx, p.y + 16, 8, 8);
      }
    }
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.fillStyle = FX.INK;
    ctx.beginPath();
    ctx.roundRect(-2, -3, p.w + 4, 22, 3);
    ctx.fill();
    drawBoard(ctx, p.w, 17, T);
    ctx.restore();
    ctx.fillStyle = T.top;
    ctx.beginPath();
    ctx.roundRect(p.x - 3, p.y - 4, p.w + 6, 8, 3);
    for (let x = p.x; x < p.x + p.w - 8; x += 13) {
      ctx.moveTo(x, p.y + 3);
      ctx.quadraticCurveTo(x + 6, p.y + 6 + hash(x) * 8, x + 13, p.y + 3);
    }
    ctx.fill();
    ctx.fillStyle = T.topLight;
    ctx.beginPath();
    ctx.roundRect(p.x - 3, p.y - 4, p.w + 6, 5, 2.5);
    ctx.fill();
    if (T.caps) {
      ctx.fillStyle = '#d6ecff';
      for (let x = p.x + 6; x < p.x + p.w - 4; x += 14) {
        ctx.beginPath();
        ctx.moveTo(x, p.y + 17);
        ctx.lineTo(x + 4, p.y + 28 + hash(x) * 8);
        ctx.lineTo(x + 8, p.y + 17);
        ctx.fill();
      }
    }
  }

  /** The highest anything on the ground reaches between x0 and x1. */
  const groundTop = (x0, x1) => Math.min(H - 1, ...lvl().solids.filter((s) => s.x < x1 + 60 && s.x + s.w > x0 - 60).map((s) => s.y)) - (theme().palms ? 96 : 50);

  function drawGround(clock) {
    const L = lvl();
    const T = theme();
    ctx.save();
    ctx.translate(FX.snap(cam), 0); // back to the screen's left edge
    FX.strip(ctx, W, cam, {
      key: `ground|${lvl().theme}`,
      length: A.LEVEL_END + 60,
      y0: groundTop,
      y1: H,
      draw(c, x0, x1) {
        const real = ctx;
        ctx = c;
        // A bit over each side, for what stands across a join.
        try { paintGround(x0 - 60, x1 + 60); } finally { ctx = real; }
      },
    });
    ctx.restore();
    // What moves on it: glowing cracks, flowers turning, toadstools.
    if (T.lava || T.flowers || T.trees) {
      for (const s of L.solids) {
        if (s.x + s.w < cam - 20 || s.x > cam + W + 20) continue;
        const x0 = Math.max(s.x, cam - 20);
        const x1 = Math.min(s.x + s.w, cam + W + 20);
        for (let x = Math.floor(x0 / 18) * 18; x < x1; x += 18) {
          if (T.lava && hash(x) > 0.8) {
            ctx.fillStyle = `rgba(255,110,30,${0.5 + 0.3 * Math.sin(clock * 2 + x)})`;
            ctx.fillRect(x, s.y + 6, 10, 2);
          }
          if (T.flowers && hash(x + 0.5) > 0.93 && x > s.x + 10 && x < s.x + s.w - 10) {
            ctx.strokeStyle = '#2f7a2b';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(x + 4, s.y - 2);
            ctx.lineTo(x + 4, s.y - 16);
            ctx.stroke();
            const petal = ['#ff7ab8', '#ffd23f', '#ffffff', '#b98cff'][Math.floor(hash(x + 2) * 4)];
            for (let k = 0; k < 5; k++) ellipse(x + 4 + Math.cos(k * 1.256 + clock) * 4, s.y - 18 + Math.sin(k * 1.256 + clock) * 4, 3, 3, petal);
            ellipse(x + 4, s.y - 18, 2.4, 2.4, '#e09a1a');
          }
          if (T.trees && hash(x + 0.7) > 0.95 && x > s.x + 10 && x < s.x + s.w - 10) {
            // Little glowing toadstools.
            ctx.fillStyle = '#e8e0c8';
            ctx.fillRect(x + 3, s.y - 10, 3, 8);
            ellipse(x + 4.5, s.y - 10, 7, 4, `rgba(140,230,255,${0.7 + 0.3 * Math.sin(clock * 2 + x)})`);
          }
        }
      }
    }
    L.platforms.forEach((p, k) => {
      if (p.x + p.w < cam - 20 || p.x > cam + W + 20) return;
      if (p.hidden && !(snap && snap.revealed.includes(k))) return;
      if (p.hidden) {
        // A hidden step, found: a little cloud, sparkling.
        for (let x = p.x + 12; x < p.x + p.w; x += 22) ellipse(x, p.y + 6 + Math.sin(x) * 2, 18, 11, 'rgba(255,255,255,0.92)');
        const t = performance.now() / 1000;
        for (let n = 0; n < 3; n++) drawStar(p.x + ((t * 30 + n * 37) % p.w), p.y - 4 + Math.sin(t * 3 + n) * 4, 3, '#fff6c8');
        return;
      }
      FX.picture(ctx, `platform|${lvl().theme}|${k}`, p.x, p.y, p.w, 42, 6, (c) => {
        const real = ctx;
        ctx = c;
        ctx.translate(-p.x, -p.y);
        try { paintPlatform(p, T); } finally { ctx = real; }
      });
    });
    drawSigns();
  }

  function drawSigns() {
    const L = lvl();
    const B = A.BOSSES[L.boss];
    const sign = (x, y, text) => {
      if (x < cam - 200 || x > cam + W + 200) return;
      ctx.font = '18px Bangers, Anton, Impact, sans-serif';
      ctx.textAlign = 'center';
      const w = Math.max(150, ctx.measureText(text).width + 34); // the Gingerbread Giant has a long name
      const left = x + 5 - w / 2;
      const metal = air().made === 'metal';
      FX.picture(ctx, `sign|${metal}|${text}`, left, y - 104, w + 20, 104, 5, (c) => {
        const post = w / 2 - 9;
        const face = (px, py, pw, ph, plank) => (metal ? FX.metal(c, px, py, pw, ph, '#9aa4b4', '#4a5260', plank) : FX.wood(c, px, py, pw, ph, '#c98a4a', '#7d4820', plank));
        c.fillStyle = FX.INK;
        c.fillRect(post - 2, 40, 13, 64);
        face(post, 40, 9, 64, 200);
        const arrow = () => {
          c.beginPath();
          c.moveTo(0, 3);
          c.lineTo(w, 0);
          c.lineTo(w + 18, 20);
          c.lineTo(w, 41);
          c.lineTo(1, 39);
          c.lineTo(5, 21);
          c.closePath();
        };
        c.save();
        arrow();
        c.clip();
        face(0, 0, w + 20, 21, 96);
        face(0, 20, w + 20, 22, 130);
        c.restore();
        arrow();
        c.strokeStyle = FX.INK;
        c.lineWidth = 2.5;
        c.lineJoin = 'round';
        c.stroke();
        // Painted on: a light edge below the letters, as if cut in.
        c.font = '18px Bangers, Anton, Impact, sans-serif';
        c.textAlign = 'center';
        c.fillStyle = 'rgba(255,236,200,0.55)';
        c.fillText(text, x + 9 - left, 28);
        c.fillStyle = metal ? '#1f2636' : '#3a1e0c';
        c.fillText(text, x + 9 - left, 27);
      });
    };
    sign(330, A.GROUND_Y, `To ${B.name}’s ring`);
    sign(L.arenaX - 220, A.GROUND_Y, 'Boss ahead!');
  }

  // The boss's ring has ropes too: they twang when it, or you, crash about.
  const arenaRopes = [FX.makeRope(), FX.makeRope(), FX.makeRope()];
  function pluckArena(x, power) {
    const now = performance.now();
    arenaRopes.forEach((r, k) => r.pluck((x - lvl().arenaX - 14) / (W - 28), power * (1 - k * 0.2), now));
  }

  /** The banner over the boss's ring: cloth, hung from two cords. */
  function paintBanner(ax, name) {
    ctx.strokeStyle = FX.INK;
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (const x of [ax + 330, ax + 670]) { ctx.moveTo(x, 0); ctx.lineTo(x, 62); }
    ctx.stroke();
    ctx.fillStyle = '#9c2226';
    ctx.beginPath();
    ctx.roundRect(ax + 310, 60, 380, 54, 4);
    ctx.fill();
    const cloth = ctx.createLinearGradient(ax + 310, 0, ax + 690, 0);
    for (let k = 0; k <= 8; k++) cloth.addColorStop(k / 8, k % 2 ? 'rgba(255,220,180,0.12)' : 'rgba(26,10,40,0.28)');
    ctx.fillStyle = cloth;
    ctx.fill();
    ink(3);
    ctx.strokeStyle = 'rgba(255,210,63,0.75)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(ax + 316, 66, 368, 42);
    ctx.font = '32px Bangers, Anton, Impact, sans-serif';
    ctx.textAlign = 'center';
    FX.label(ctx, `${name.toUpperCase()}’S RING`, ax + 500, 98, '#ffd23f');
  }

  function drawArenaBack(clock) {
    const L = lvl();
    const ax = L.arenaX;
    if (cam + W < ax - 40) return;
    const fy = A.GROUND_Y;
    if (snap && snap.boss) {
      for (const [x, side] of [[ax + 250, 1], [ax + 750, -1]]) {
        const swing = side * Math.sin(clock * 0.7);
        FX.beam(ctx, x + swing * 60, 0, x + swing * 120, fy, 140, '255,246,200', 0.34, clock, 18);
      }
    }
    FX.picture(ctx, `banner|${L.boss}`, ax + 310, 0, 380, 116, 4, (c) => {
      const real = ctx;
      ctx = c;
      ctx.translate(-ax - 310, 0);
      try { paintBanner(ax, A.BOSSES[L.boss].name); } finally { ctx = real; }
    });
    const now = performance.now();
    ['#e03a3e', '#f4f1ea', '#2f76e8'].forEach((c, k) => {
      FX.drawRope(ctx, arenaRopes[k], now, ax + 14, fy - 150 + k * 40, ax + W - 14, fy - 150 + k * 40, 5, c, 6);
    });
    for (const x of [ax + 14, ax + W - 14]) {
      FX.picture(ctx, 'post', x - 7, fy - 170, 14, 170, 12, (c) => {
        c.fillStyle = FX.INK;
        c.fillRect(-2, -2, 18, 174);
        FX.metal(c, 0, 0, 14, 170, '#cfd6e0', '#5a6274', 200);
        c.fillStyle = '#e03a3e';
        c.beginPath();
        c.roundRect(-3, -8, 20, 17, 4);
        c.fill();
        FX.volume(c, 7, 0, 10, 9);
        c.strokeStyle = FX.INK;
        c.lineWidth = 2;
        c.stroke();
      });
    }
  }

  // ---- Secrets -------------------------------------------------------------

  const ROOM_LOOK = {
    bunny: { wall: '#4a3020', wall2: '#5e3d28', floor: '#7a4a24', top: '#3f9b3a', glow: 'rgba(255,200,120,0.18)', say: 'Shh! This is my secret burrow.' },
    ghost: { wall: '#140a28', wall2: '#22123e', floor: '#2a1d3e', top: '#7a4aff', glow: 'rgba(180,120,255,0.15)', say: 'Wooo… welcome to the ghost disco!' },
    penguin: { wall: '#5a86b0', wall2: '#7aa4cc', floor: '#9cc2e2', top: '#e9f2fb', glow: 'rgba(255,255,255,0.15)', say: 'Ahh, the hot tub. Don’t tell the yeti.' },
    dragon: { wall: '#2a1210', wall2: '#3a1a14', floor: '#463632', top: '#c9971a', glow: 'rgba(255,170,60,0.18)', say: 'Zzz…' },
    camel: { wall: '#7a5226', wall2: '#8a6230', floor: '#c88a48', top: '#e8c078', glow: 'rgba(255,220,140,0.2)', say: 'A pharaoh’s tomb! Mind the mummies.' },
    turtle: { wall: '#16304a', wall2: '#1e4060', floor: '#d8b878', top: '#f4e2b0', glow: 'rgba(120,200,255,0.18)', say: 'Pirate treasure! Arr… I mean, hello.' },
    fairy: { wall: '#ffb0dc', wall2: '#ffc8e6', floor: '#8a4a2a', top: '#ff7ab8', glow: 'rgba(255,255,255,0.25)', say: 'Welcome to the sweet shop! Everything’s free.' },
    astronaut: { wall: '#0a0e24', wall2: '#141a3a', floor: '#8a8c98', top: '#b0b2bc', glow: 'rgba(120,200,255,0.18)', say: 'Houston, we have a visitor.' },
  };
  // The room you're in, and who lives there this game.
  const roomNow = () => (snap && snap.inRoom !== null && snap.inRoom !== undefined
    ? { ...lvl().rooms[snap.inRoom], npc: (snap.roomNpcs || [])[snap.inRoom] || 'bunny' } : null);

  /** Inside a secret room: its own walls instead of the sky. */
  function drawRoomBack(room, clock) {
    const R = ROOM_LOOK[room.npc];
    ctx.fillStyle = R.wall;
    ctx.fillRect(0, 0, W, H);
    for (let k = 0; k < 40; k++) {
      const x = hash(k) * W;
      const y = hash(k + 20) * 420;
      ellipse(x, y, 30 + hash(k + 3) * 50, 18 + hash(k + 5) * 30, R.wall2);
    }
    if (room.npc === 'bunny') {
      // Roots hanging down, and lanterns.
      ctx.strokeStyle = '#2f1e12';
      ctx.lineWidth = 4;
      for (let x = 40; x < W; x += 90) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.quadraticCurveTo(x + 20, 40 + hash(x) * 40, x + 6, 70 + hash(x + 1) * 60);
        ctx.stroke();
      }
      for (const x of [200, 500, 800]) {
        ctx.strokeStyle = '#2f1e12';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, 90);
        ctx.stroke();
        ellipse(x, 100, 40, 40, R.glow);
        ellipse(x, 100, 10, 13, '#ffcf6a');
      }
    } else if (room.npc === 'ghost') {
      // A disco ball, and coloured lights sweeping about.
      ctx.strokeStyle = '#888';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(500, 0);
      ctx.lineTo(500, 60);
      ctx.stroke();
      ellipse(500, 90, 30, 30, '#cfd6e0');
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2 + clock;
        ellipse(500 + Math.cos(a) * 18, 90 + Math.sin(a) * 18, 4, 4, k % 2 ? '#ffffff' : '#9aa4b0');
      }
      ['255,80,160', '80,200,255', '255,220,80', '140,255,120'].forEach((c, k) => {
        const a = clock * (0.8 + k * 0.2) + k * 1.6;
        ctx.fillStyle = `rgba(${c},0.12)`;
        ctx.beginPath();
        ctx.moveTo(500, 90);
        ctx.lineTo(500 + Math.cos(a) * 700 - 80, 560);
        ctx.lineTo(500 + Math.cos(a) * 700 + 80, 560);
        ctx.fill();
      });
    } else if (room.npc === 'penguin') {
      for (let x = 20; x < W; x += 50) {
        ctx.fillStyle = '#d6ecff';
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x + 10, 30 + hash(x) * 40);
        ctx.lineTo(x + 20, 0);
        ctx.fill();
      }
    } else if (room.npc === 'dragon') {
      for (let k = 0; k < 12; k++) {
        const x = hash(k + 40) * W;
        const y = 100 + hash(k + 41) * 280;
        ellipse(x, y, 4, 4, `rgba(255,200,80,${0.4 + 0.4 * Math.sin(clock * 2 + k)})`);
      }
    }
  }

  /** The room's resident, and what it has to say when you come close. */
  function drawRoomNpc(room, clock) {
    const R = ROOM_LOOK[room.npc];
    const x = room.x0 + 760;
    const y = A.GROUND_Y;
    ctx.save();
    ctx.translate(x, y);
    if (room.npc === 'bunny') {
      const hop = Math.abs(Math.sin(clock * 3)) * 8;
      ctx.translate(0, -hop);
      ellipse(0, -22, 20, 22, '#f2ece4');
      ellipse(-8, -58, 6, 20, '#f2ece4', -0.2);
      ellipse(8, -58, 6, 20, '#f2ece4', 0.2);
      ellipse(-8, -58, 3, 14, '#ffb8c8', -0.2);
      ellipse(8, -58, 3, 14, '#ffb8c8', 0.2);
      ellipse(0, -38, 15, 13, '#f2ece4');
      eye(-6, -40, 3.5, -1);
      eye(6, -40, 3.5, -1);
      ellipse(0, -33, 3, 2, '#ff8aa8');
      glove(-18, -22, 0.8, '#e03a3e');
      glove(16, -24, -0.8, '#e03a3e');
    } else if (room.npc === 'ghost') {
      for (let k = 0; k < 3; k++) {
        const gx = (k - 1) * 70 + Math.sin(clock * 2 + k) * 14;
        const gy = -50 - Math.abs(Math.sin(clock * 4 + k * 2)) * 20;
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = '#f4f0ff';
        ctx.beginPath();
        ctx.arc(gx, gy, 20, Math.PI, 0);
        for (let j = 0; j <= 4; j++) ctx.lineTo(gx + 20 - j * 10, gy + 24 + (j % 2 ? -6 : 0));
        ctx.fill();
        ctx.globalAlpha = 1;
        ellipse(gx - 7, gy - 2, 3, 4, '#222');
        ellipse(gx + 7, gy - 2, 3, 4, '#222');
        ellipse(gx, gy + 8, 4, 3 + Math.sin(clock * 6 + k), '#222');
      }
    } else if (room.npc === 'penguin') {
      // A steaming hot tub, and a penguin taking it easy.
      ellipse(0, -10, 80, 22, '#8a5a2a');
      ellipse(0, -16, 70, 14, '#5ac8e8');
      for (let k = 0; k < 4; k++) {
        const u = (clock * 0.5 + k / 4) % 1;
        ellipse(-40 + k * 26, -30 - u * 60, 10 + u * 10, 6 + u * 6, `rgba(255,255,255,${0.5 * (1 - u)})`);
      }
      ellipse(10, -30, 16, 18, '#1f2430');
      ellipse(14, -28, 10, 12, '#ffffff');
      eye(18, -38, 3, 1);
      ctx.fillStyle = '#ff9a2a';
      ctx.beginPath();
      ctx.moveTo(24, -36);
      ctx.lineTo(32, -34);
      ctx.lineTo(24, -32);
      ctx.fill();
      ctx.fillStyle = '#ff5a8a';
      ctx.fillRect(-30, -40, 4, 18);
      ellipse(-28, -42, 6, 4, '#ffd23f');
    } else if (room.npc === 'dragon') {
      // A baby dragon asleep on a pile of gold.
      for (let k = 0; k < 30; k++) ellipse(-70 + hash(k) * 140, -4 - hash(k + 9) * 26 * (1 - Math.abs(hash(k) - 0.5)), 7, 4, k % 3 ? '#ffd23f' : '#e0a400');
      const breathe = Math.sin(clock * 2) * 2;
      ellipse(0, -36 - breathe, 30, 18 + breathe, '#3fae4a');
      ellipse(28, -44, 14, 11, '#3fae4a');
      ctx.strokeStyle = '#2b7a34';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(22, -46);
      ctx.lineTo(30, -46);
      ctx.stroke();
      ctx.fillStyle = '#2b7a34';
      ctx.beginPath();
      ctx.moveTo(-10, -50);
      ctx.lineTo(-24, -70 - breathe);
      ctx.lineTo(6, -52);
      ctx.fill();
    } else if (room.npc === 'camel') {
      // A camel in sunglasses, by a pile of treasure.
      for (let k = 0; k < 24; k++) ellipse(-90 + hash(k) * 60, -4 - hash(k + 9) * 18, 7, 4, k % 3 ? '#ffd23f' : '#e0a400');
      const sway = Math.sin(clock * 2) * 3;
      ctx.fillStyle = '#c8945a';
      for (const lx of [-22, -8, 12, 26]) ctx.fillRect(lx, -40, 7, 40);
      ellipse(0, -52, 36, 18, '#c8945a');
      ellipse(-8, -70, 14, 12, '#c8945a');
      ellipse(14, -70, 12, 10, '#c8945a');
      ctx.strokeStyle = '#c8945a';
      ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.moveTo(30, -56);
      ctx.lineTo(44 + sway, -92);
      ctx.stroke();
      ellipse(52 + sway, -96, 14, 9, '#c8945a');
      ctx.fillStyle = '#1a1a1a';
      ctx.fillRect(44 + sway, -102, 18, 5);
    } else if (room.npc === 'turtle') {
      // A turtle with a pirate hat on a treasure chest.
      ctx.fillStyle = '#7a4a24';
      ctx.fillRect(-90, -34, 50, 34);
      ctx.fillStyle = '#ffd23f';
      ctx.fillRect(-90, -24, 50, 4);
      const bob = Math.sin(clock * 2) * 2;
      ellipse(0, -18 - bob, 34, 20, '#3f8a4a');
      ellipse(0, -22 - bob, 26, 14, '#5ab060');
      ellipse(38, -24 - bob, 12, 10, '#8ac070');
      eye(42, -27 - bob, 3, 1);
      ctx.fillStyle = '#1a1a1a';
      ctx.beginPath();
      ctx.moveTo(26, -32 - bob);
      ctx.lineTo(50, -32 - bob);
      ctx.lineTo(38, -46 - bob);
      ctx.fill();
    } else if (room.npc === 'fairy') {
      // A sugar fairy fluttering about.
      const fy = -70 + Math.sin(clock * 3) * 10;
      ctx.globalAlpha = 0.6;
      ellipse(-12, fy - 6, 14, 20, '#ffffff', -0.4 + Math.sin(clock * 20) * 0.2);
      ellipse(12, fy - 6, 14, 20, '#ffffff', 0.4 - Math.sin(clock * 20) * 0.2);
      ctx.globalAlpha = 1;
      ellipse(0, fy + 10, 10, 14, '#ff7ab8');
      ellipse(0, fy - 10, 9, 9, '#ffd8c0');
      eye(-3, fy - 11, 2.4, 0);
      eye(3, fy - 11, 2.4, 0);
      for (let k = 0; k < 4; k++) drawStar(Math.cos(clock * 2 + k * 1.6) * 30, fy + Math.sin(clock * 2 + k * 1.6) * 20, 3, '#fff6c8');
    } else if (room.npc === 'astronaut') {
      // An astronaut floating, waving.
      const fy = -50 + Math.sin(clock * 1.5) * 10;
      ctx.fillStyle = '#e8ecf2';
      roundRect(-16, fy - 6, 32, 36, 8);
      ctx.fill();
      ctx.fillRect(-14, fy + 28, 10, 14);
      ctx.fillRect(4, fy + 28, 10, 14);
      ellipse(0, fy - 20, 18, 18, '#e8ecf2');
      ellipse(0, fy - 20, 13, 12, '#2a3a6a');
      ellipse(-4, fy - 24, 4, 3, 'rgba(255,255,255,0.6)');
      ctx.save();
      ctx.translate(16, fy);
      ctx.rotate(-1 + Math.sin(clock * 5) * 0.4);
      ctx.fillStyle = '#e8ecf2';
      ctx.fillRect(0, -4, 22, 8);
      ctx.restore();
      ctx.fillStyle = '#e03a3e';
      ctx.fillRect(-6, fy + 4, 12, 6);
    }
    ctx.restore();
    // A speech bubble when someone's close.
    const close = snap.players.some((p) => !p.out && Math.abs(p.x - x) < 220);
    if (close) {
      // What it always says, and then a hint about the level's own code.
      const C = CLUES[lvl().theme];
      const lines = [R.say, snap.clueDone ? 'You know the word! Type it when you need it.' : snap.clue ? C.whack : C.hint];
      ctx.font = '16px Barlow, system-ui, sans-serif';
      const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 24;
      const bx = Math.min(x - w / 2, room.x0 + W - w - 8);
      const by = y - 174;
      ctx.fillStyle = '#ffffff';
      roundRect(bx, by, w, 58, 10);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x - 8, by + 58);
      ctx.lineTo(x, by + 70);
      ctx.lineTo(x + 8, by + 58);
      ctx.fill();
      ctx.textAlign = 'center';
      lines.forEach((l, k) => {
        ctx.fillStyle = k ? '#8a3ffc' : '#1a1a1a';
        ctx.fillText(l, bx + w / 2, by + 23 + k * 22);
      });
    }
  }

  // ---- Each level's own code -------------------------------------------------

  // What the residents say about it: a hint, or (in the room with the thing
  // that knows the word) what to do about it.
  const CLUES = {
    meadow: { hint: 'The bees here answer to a secret word…', whack: 'That beehive knows a word. Give it a whack!' },
    forest: { hint: 'One word here scares everything silly…', whack: 'That lantern knows a word. Give it a whack!' },
    snow: { hint: 'Say the right word and the mountain comes down…', whack: 'That snow globe knows a word. Give it a whack!' },
    volcano: { hint: 'The volcano is waiting for somebody to say it…', whack: 'That little volcano knows a word. Give it a whack!' },
    desert: { hint: 'In this heat, you can’t believe your eyes…', whack: 'That lamp knows a word. Give it a whack!' },
    beach: { hint: 'The surfers here always shout the same thing…', whack: 'That surfboard knows a word. Give it a whack!' },
    candy: { hint: 'There’s one sweet here you could never finish…', whack: 'That sweet machine knows a word. Give it a whack!' },
    moon: { hint: 'Out here, there’s something nothing escapes…', whack: 'That computer knows a word. Give it a whack!' },
  };
  let clueHitAt = -1e9;

  /** The thing that knows the word, and the letters knocked out of it so far. */
  function drawClue(room, clock) {
    const { shown, of } = snap.clue;
    const since = (performance.now() - clueHitAt) / 1000;
    const wob = since < 0.6 ? Math.sin(since * 40) * 0.15 * (1 - since / 0.6) : 0;
    const x = room.x0 + A.CLUE_X;
    ellipse(x, A.GROUND_Y + 2, 40, 7, 'rgba(0,0,0,0.3)');
    ctx.save();
    ctx.translate(x, A.GROUND_Y);
    ctx.rotate(wob);
    drawClueThing(A.LEVEL_CODES[lvl().theme].thing, clock);
    ctx.restore();
    if (!shown) return;
    const step = Math.min(30, 270 / of);
    ctx.font = `${Math.round(step * 0.9)}px Bangers, Anton, Impact, sans-serif`;
    ctx.textAlign = 'center';
    for (let k = 0; k < of; k++) {
      const lx = x + (k - (of - 1) / 2) * step;
      const ly = A.GROUND_Y - 200 + Math.sin(clock * 3 + k * 0.8) * 3;
      const known = k < shown.length;
      ctx.fillStyle = known ? '#ffd23f' : 'rgba(255,255,255,0.35)';
      roundRect(lx - step / 2 + 1.5, ly - step / 2, step - 3, step, 5);
      ctx.fill();
      ctx.fillStyle = '#1a1a1a';
      ctx.fillText(known ? shown[k].toUpperCase() : '?', lx, ly + step * 0.32);
    }
  }

  function drawClueThing(thing, clock) {
    if (thing === 'hive') {
      ctx.fillStyle = '#6a4424';
      ctx.fillRect(-5, -20, 10, 20);
      for (let k = 0; k < 5; k++) ellipse(0, -24 - k * 13, [26, 31, 29, 22, 13][k], 9, k % 2 ? '#e8a020' : '#f5b93a');
      ellipse(0, -36, 8, 9, '#3a2008');
      for (let k = 0; k < 3; k++) {
        const a = clock * 2.5 + k * 2.1;
        drawLittleBee(Math.cos(a) * 42, -50 + Math.sin(a * 1.4) * 24, clock, -Math.sin(a));
      }
    } else if (thing === 'lantern') {
      ctx.fillStyle = '#5a5a66';
      ctx.fillRect(-20, -22, 40, 22);
      drawPumpkinHead(0, -50, 32, 1, clock);
    } else if (thing === 'snowglobe') {
      ctx.fillStyle = '#7a4a24';
      roundRect(-30, -18, 60, 18, 5);
      ctx.fill();
      ellipse(0, -48, 36, 36, '#cfeaff');
      ctx.fillStyle = '#5a7aa0';
      ctx.beginPath();
      ctx.moveTo(-28, -28);
      ctx.lineTo(-2, -68);
      ctx.lineTo(28, -28);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(-10, -56);
      ctx.lineTo(-2, -68);
      ctx.lineTo(7, -56);
      ctx.fill();
      ellipse(0, -25, 27, 7, '#ffffff');
      for (let k = 0; k < 9; k++) {
        const u = (clock * 0.3 + hash(k)) % 1;
        ellipse(-20 + hash(k + 4) * 40, -72 + u * 44, 2, 2, '#ffffff');
      }
      ellipse(-14, -62, 8, 5, 'rgba(255,255,255,0.7)', -0.6);
    } else if (thing === 'volcano') {
      ctx.fillStyle = '#4a3632';
      ctx.beginPath();
      ctx.moveTo(-38, 0);
      ctx.lineTo(-13, -64);
      ctx.lineTo(13, -64);
      ctx.lineTo(38, 0);
      ctx.fill();
      ctx.fillStyle = '#ff7a1a';
      ctx.beginPath();
      ctx.moveTo(-13, -64);
      ctx.lineTo(13, -64);
      ctx.lineTo(9, -34);
      ctx.lineTo(3, -50);
      ctx.lineTo(-5, -24);
      ctx.fill();
      for (let k = 0; k < 4; k++) {
        const u = (clock * 0.7 + k / 4) % 1;
        ellipse(Math.sin(k * 5) * 14 * u, -66 - u * 24, 5 * (1 - u) + 1, 5 * (1 - u) + 1, k % 2 ? '#ffd23f' : '#ff7a1a');
      }
    } else if (thing === 'lamp') {
      ctx.fillStyle = '#a0683a';
      ctx.fillRect(-26, -26, 52, 26);
      ctx.strokeStyle = '#d99a10';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(-28, -46, 11, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ffc21a';
      ctx.beginPath();
      ctx.moveTo(-28, -50);
      ctx.quadraticCurveTo(10, -58, 40, -62);
      ctx.quadraticCurveTo(24, -26, 0, -30);
      ctx.quadraticCurveTo(-24, -28, -28, -50);
      ctx.fill();
      ellipse(-2, -57, 14, 6, '#d99a10');
      ellipse(-2, -65, 4, 4, '#ffc21a');
      for (let k = 0; k < 4; k++) {
        const u = (clock * 0.4 + k / 4) % 1;
        ellipse(40 + Math.sin(u * 7) * 8, -66 - u * 30, 4 + u * 7, 3 + u * 5, `rgba(200,160,255,${0.6 * (1 - u)})`);
      }
    } else if (thing === 'surfboard') {
      ellipse(0, -2, 28, 8, '#e8cf98');
      ellipse(0, -46, 17, 47, '#ffffff', 0.08);
      ellipse(0, -46, 14, 43, '#ff5a3a', 0.08);
      ellipse(0, -46, 5, 42, '#ffd23f', 0.08);
      drawStar(0, -52, 9, '#ffffff');
    } else if (thing === 'machine') {
      ctx.fillStyle = '#e03a3e';
      roundRect(-24, -34, 48, 34, 5);
      ctx.fill();
      ellipse(0, -16, 8, 8, '#cfd6e0');
      ellipse(0, -60, 29, 29, 'rgba(255,255,255,0.65)');
      for (let k = 0; k < 14; k++) {
        const a = hash(k) * Math.PI * 2;
        const d = Math.sqrt(hash(k + 7)) * 20;
        ellipse(Math.cos(a) * d, -56 + Math.sin(a) * d, 6, 6, GOB_COLOURS[k % GOB_COLOURS.length]);
      }
      ctx.fillStyle = '#e03a3e';
      ctx.fillRect(-13, -93, 26, 7);
    } else if (thing === 'computer') {
      ctx.fillStyle = '#8a90a4';
      roundRect(-34, -80, 68, 80, 6);
      ctx.fill();
      ctx.fillStyle = '#0a1a14';
      ctx.fillRect(-26, -72, 52, 36);
      ctx.strokeStyle = '#5aff9a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let k = 0; k <= 60; k++) {
        const a = k * 0.35 + clock * 3;
        ctx.lineTo(Math.cos(a) * k * 0.36, -54 + Math.sin(a) * k * 0.24);
      }
      ctx.stroke();
      for (let k = 0; k < 8; k++) {
        ellipse(-21 + (k % 4) * 14, -24 + Math.floor(k / 4) * 13, 4, 4, Math.sin(clock * 4 + k * 2) > 0 ? ['#ff5a5a', '#ffd23f', '#5aff9a', '#5ac8ff'][k % 4] : '#4a5064');
      }
    }
  }

  const GOB_COLOURS = ['#ff3b5c', '#ffd23f', '#3bd16f', '#5a8cff', '#c04aff', '#ff9a2a'];

  function drawLittleBee(x, y, clock, dir) {
    const f = dir < 0 ? -1 : 1;
    ellipse(x - 1, y - 6, 4, 6 + Math.sin(clock * 60) * 2, 'rgba(230,248,255,0.8)');
    ellipse(x, y, 8, 5.5, '#ffcc1a');
    ctx.fillStyle = '#222';
    ctx.fillRect(x - 3, y - 5, 2, 10);
    ctx.fillRect(x + 1, y - 5, 2, 10);
    ellipse(x + f * 6, y - 1, 1.5, 1.5, '#222');
  }

  /** The swarm: bees all round you, darting out at whatever they're stinging. */
  function drawSwarm(p, x, y, clock) {
    for (let k = 0; k < 7; k++) {
      const a = clock * 3 + (k * Math.PI * 2) / 7;
      let bx = x + Math.cos(a) * 58;
      let by = y - 60 + Math.sin(a * 1.6) * 42;
      if (p.stingAt && k < 4) {
        const u = Math.max(0, Math.sin(clock * 8 + k * 1.5));
        bx += (p.stingAt.x - bx) * u;
        by += (p.stingAt.y - by) * u;
      }
      drawLittleBee(bx, by, clock + k, -Math.sin(a));
    }
  }

  function drawPumpkinHead(x, y, r, f, clock) {
    const glow = 0.75 + 0.25 * Math.sin(clock * 9);
    ctx.fillStyle = '#3f7a2a';
    ctx.fillRect(x - 3, y - r * 1.15, 6, r * 0.4);
    for (const k of [-0.5, 0.5, 0]) ellipse(x + k * r, y, r * 0.62, r * 0.85, k ? '#e06a10' : '#ff8a1e');
    ctx.fillStyle = `rgba(255,230,90,${glow})`;
    ctx.beginPath();
    for (const s of [-1, 1]) {
      const ex = x + s * r * 0.4 + f * 2;
      ctx.moveTo(ex - r * 0.2, y - r * 0.08);
      ctx.lineTo(ex + r * 0.2, y - r * 0.08);
      ctx.lineTo(ex, y - r * 0.42);
    }
    ctx.moveTo(x - r * 0.6, y + r * 0.15);
    for (let k = 1; k <= 6; k++) ctx.lineTo(x - r * 0.6 + k * r * 0.2, y + r * (k % 2 ? 0.32 : 0.15));
    ctx.quadraticCurveTo(x, y + r * 0.85, x - r * 0.6, y + r * 0.15);
    ctx.fill();
  }

  /** The mirage: a shimmering you that isn't there. */
  function drawMirage(i, p, clock) {
    const m = p.mirage;
    ctx.save();
    ctx.globalAlpha = Math.min(1, m.t / 40) * (0.6 + 0.12 * Math.sin(clock * 7));
    const x = m.x + Math.sin(clock * 5) * 3;
    for (let k = 0; k < 4; k++) ellipse(m.x + Math.sin(clock * 3 + k * 2) * 8, m.y - k * 28, 40 - k * 4, 5, 'rgba(255,240,190,0.4)');
    art().drawBoxer(ctx, i, { state: 'idle', facing: m.facing, aim: 'body', x, hitHeight: 'head', noShadow: true }, 0, clock, x, m.y, BOXER_SCALE, { size: 1, theme: null });
    ctx.restore();
  }

  /** The wave you ride, and your board on top of it. */
  function drawSurf(x, y, f, pal, clock) {
    const base = y + A.SURF_H + 16;
    ctx.save();
    ctx.translate(x, 0);
    ctx.scale(f, 1);
    ctx.fillStyle = 'rgba(40,150,225,0.9)';
    ctx.beginPath();
    ctx.moveTo(-190, base);
    ctx.quadraticCurveTo(-80, y + 24, 0, y + 4);
    ctx.quadraticCurveTo(70, y - 14, 96, y + 28);
    ctx.quadraticCurveTo(52, y + 20, 62, base);
    ctx.fill();
    ctx.strokeStyle = 'rgba(190,235,255,0.8)';
    ctx.lineWidth = 3;
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.moveTo(-140 + k * 45, base - 6);
      ctx.quadraticCurveTo(-60 + k * 30, y + 40 + k * 6, 24 + k * 12, y + 26 + k * 8);
      ctx.stroke();
    }
    for (let k = 0; k < 9; k++) {
      const u = (clock * 1.8 + hash(k)) % 1;
      ellipse(60 + hash(k + 3) * 40, y + 22 + u * (A.SURF_H - 10), 9 - u * 4, 7 - u * 3, 'rgba(255,255,255,0.85)');
    }
    ellipse(0, y + 5, 52, 6, '#ffffff', -0.08);
    ellipse(0, y + 5, 46, 4, pal.glove, -0.08);
    ctx.restore();
  }

  /** The avalanche, the eruptions, the gobstopper and the black hole. */
  function drawLevelShot(pr, x, y, clock) {
    if (pr.type === 'avalanche') {
      for (let k = 0; k < 22; k++) {
        const u = (clock * 1.6 + hash(k)) % 1;
        const back = hash(k + 3) * 170;
        ellipse(x - pr.dir * back, y - 10 - hash(k + 6) * 120 * (1 - back / 260) - u * 14, 22 + hash(k + 8) * 20, 18 + hash(k + 9) * 16, k % 3 ? 'rgba(255,255,255,0.85)' : 'rgba(200,222,242,0.85)');
      }
      ctx.save();
      ctx.translate(x, y - 66);
      ctx.rotate(x / 66);
      ellipse(0, 0, 70, 70, '#a8c0da');
      ellipse(0, 0, 66, 66, '#f6fafd');
      for (let k = 0; k < 6; k++) ellipse(Math.cos(k * 1.9) * 38, Math.sin(k * 1.9) * 38, 14, 10, '#d6e4f2', k);
      ctx.restore();
      return true;
    }
    if (pr.type === 'eruption') {
      const t = pr.t - A.ERUPT_WARN;
      if (t < 0) {
        const u = pr.t / A.ERUPT_WARN;
        ellipse(x + Math.sin(clock * 60) * 2 * u, y, 16 + 26 * u, 5 + 5 * u, `rgba(255,120,30,${0.35 + 0.5 * u})`);
        ellipse(x, y, 8 + 16 * u, 2 + 3 * u, '#ffe07a');
        return true;
      }
      const up = clamp01(t / 6) * clamp01((35 - t) / 14);
      const h = 330 * up;
      [[34, '#d8380e'], [23, '#ff7a1a'], [11, '#ffe07a']].forEach(([w, c]) => {
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.moveTo(x - w * 1.3, y + 4);
        ctx.quadraticCurveTo(x - w * 0.6, y - h / 2, x - w + Math.sin(clock * 30) * 4, y - h);
        ctx.quadraticCurveTo(x, y - h - 26 * up, x + w + Math.sin(clock * 27) * 4, y - h);
        ctx.quadraticCurveTo(x + w * 0.6, y - h / 2, x + w * 1.3, y + 4);
        ctx.fill();
      });
      for (let k = 0; k < 8; k++) {
        const s = k % 2 ? 1 : -1;
        ellipse(x + s * (14 + t * (0.6 + hash(k) * 1.4)), y - h + hash(k + 2) * 40 + t * t * 0.12, 6, 6, k % 3 ? '#ff7a1a' : '#ffd23f');
      }
      return true;
    }
    if (pr.type === 'gobstopper') {
      const n = pr.layer || 0;
      const c = (k) => GOB_COLOURS[(n + k) % GOB_COLOURS.length];
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(pr.t * 0.12);
      ellipse(0, 0, 27, 27, 'rgba(0,0,0,0.35)');
      ellipse(0, 0, 25, 25, c(0));
      for (let k = 0; k < 7; k++) ellipse(Math.cos(k * 0.9) * 16, Math.sin(k * 0.9) * 16, 4, 3, c(1 + (k % 3)), k);
      ellipse(0, 0, 6, 6, c(2));
      ctx.restore();
      ellipse(x - 9, y - 11, 6, 4, 'rgba(255,255,255,0.75)', -0.6);
      return true;
    }
    if (pr.type === 'blackhole') {
      const k = clamp01(pr.t / 20) * clamp01((A.HOLE_TICKS - pr.t) / 12 + 0.15);
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(k, k);
      ellipse(0, 0, 110, 110, 'rgba(90,50,190,0.22)');
      ctx.lineWidth = 5;
      for (let a = 0; a < 5; a++) {
        ctx.strokeStyle = ['#ffb35a', '#ff6ad5', '#b090ff', '#6ac8ff', '#ffffff'][a];
        ctx.beginPath();
        for (let j = 0; j <= 24; j++) {
          const t = a * 1.257 + j * 0.13 - clock * 5;
          const rr = 34 + j * 3;
          ctx.lineTo(Math.cos(t) * rr, Math.sin(t) * rr * 0.8);
        }
        ctx.stroke();
      }
      ellipse(0, 0, 42, 38, '#ffd9a0');
      ellipse(0, 0, 38, 34, '#05030c');
      ctx.restore();
      return true;
    }
    return false;
  }

  /** Cracked rocks, and the doors (open or hidden behind a rock). */
  function drawDoorsAndRocks(clock) {
    const L = lvl();
    // Only this game's ways into its secret rooms (they move about).
    const inPlay = (x) => x.way === undefined || (snap.secretWays || []).includes(x.way);
    for (const d of L.doors) {
      if (!inPlay(d) || d.x < cam - 100 || d.x > cam + W + 100) continue;
      const open = d.rock === null || d.rock === undefined || snap.broken.includes(d.rock);
      drawDoor(d, open, clock);
    }
    for (const r of L.rocks) {
      if (!inPlay(r) || r.x < cam - 100 || r.x > cam + W + 100 || snap.broken.includes(r.id)) continue;
      drawRock(r, (snap.rockHits && snap.rockHits[r.id]) || 0);
    }
  }

  // Each level's own secret (what they do is in adventure.js, "One of a kind").
  const PAD_COLORS = ['#ff5a6a', '#5ab4ff', '#ffd23f'];
  function drawTrick(clock) {
    const T = lvl().trick;
    const t = snap.trick;
    if (!t || roomNow() || T.x < cam - 500 || T.x > cam + W + 500) return;
    const { x, y } = T;
    if (T.kind === 'flower') {
      // A big droopy flower with a springy middle.
      const squash = Math.max(0, 1 - snapAge(t.n) / 20) * 12;
      const top = y - A.FLOWER_H + squash;
      ctx.strokeStyle = '#2f7a2b';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x - 8, y - 14, x, top + 6);
      ctx.stroke();
      ellipse(x - 16, y - 8, 14, 5, '#3f9b3a', 0.4);
      ellipse(x + 16, y - 8, 14, 5, '#3f9b3a', -0.4);
      for (let k = -3; k <= 3; k++) ellipse(x + k * 12, top + 6 + Math.abs(k) * 2, 11, 7, k % 2 ? '#ff7ab8' : '#ff9ccc', k * 0.2);
      ellipse(x, top + 3, 20, 6, '#ffd23f');
    } else if (T.kind === 'grave') {
      ctx.fillStyle = '#6a6e80';
      roundRect(x - 24, y - 58, 48, 60, 20);
      ctx.fill();
      ctx.fillStyle = '#4e5262';
      ctx.fillRect(x - 3, y - 46, 6, 24);
      ctx.fillRect(x - 10, y - 40, 20, 6);
      ellipse(x - 14, y - 2, 14, 4, '#3f7a4a');
      ellipse(x + 16, y - 2, 12, 4, '#3f7a4a');
      // It peeps out while you keep still, then floats off, waving.
      const age = t.done ? snapAge(t.at) : 0;
      const up = t.done ? 1 : t.n / A.WAIT_TICKS;
      if (up > 0.15 && age < 240) {
        ctx.save();
        ctx.globalAlpha = 0.85 * (t.done ? clamp01(1 - (age - 150) / 90) : up);
        const gy = y - 44 - up * 30 - age * 0.6;
        const gx = x + Math.sin(clock * 2) * (t.done ? 14 : 2);
        ctx.fillStyle = '#f4f0ff';
        ctx.beginPath();
        ctx.arc(gx, gy, 20, Math.PI, 0);
        for (let j = 0; j <= 4; j++) ctx.lineTo(gx + 20 - j * 10, gy + 24 + (j % 2 ? -6 : 0));
        ctx.fill();
        ellipse(gx - 7, gy - 2, 3, 4, '#222');
        ellipse(gx + 7, gy - 2, 3, 4, '#222');
        ellipse(gx - 11, gy + 6, 4, 2, '#ffb8d0');
        ellipse(gx + 11, gy + 6, 4, 2, '#ffb8d0');
        ctx.restore();
      }
    } else if (T.kind === 'snowball') {
      const bx = T.to;
      ellipse(bx, y - 16, 26, 19, '#f4f8fc');
      ellipse(bx, y - 44, 19, 16, '#f4f8fc');
      for (const k of [0, 1]) ellipse(bx, y - 38 - k * 10, 2.4, 2.4, '#1f2430');
      ctx.strokeStyle = '#7a5226';
      ctx.lineWidth = 3;
      const wave = t.done ? Math.sin(clock * 8) * 12 : 14;
      ctx.beginPath();
      ctx.moveTo(bx - 16, y - 46);
      ctx.lineTo(bx - 38, y - 46 + (t.done ? -wave - 8 : 14));
      ctx.moveTo(bx + 16, y - 46);
      ctx.lineTo(bx + 38, y - 46 + (t.done ? wave - 8 : 14));
      ctx.stroke();
      if (t.done) {
        const hop = clamp01(snapAge(t.at) / 20);
        const hy = y - 22 - 50 * hop - Math.sin(hop * Math.PI) * 30;
        ellipse(bx, hy, 17, 16, '#f4f8fc');
        ellipse(bx - 6, hy - 3, 2.4, 2.4, '#1f2430');
        ellipse(bx + 6, hy - 3, 2.4, 2.4, '#1f2430');
        ctx.fillStyle = '#ff8a2a';
        ctx.fillRect(bx - 1, hy, 14, 4);
        ctx.fillStyle = '#1f2430';
        ctx.fillRect(bx - 14, hy - 17, 28, 4);
        ctx.fillRect(bx - 9, hy - 33, 18, 17);
      } else {
        const r = A.snowballR(T, t);
        ellipse(t.x, y + 1, r, 4, 'rgba(40,70,110,0.25)');
        ellipse(t.x, y - r, r, r, '#ffffff');
        const a = t.x / r;
        ellipse(t.x + Math.cos(a) * r * 0.5, y - r + Math.sin(a) * r * 0.5, r * 0.3, r * 0.22, '#cfe2f4', a);
        ctx.strokeStyle = '#9cc2e2';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(t.x, y - r, r, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else if (T.kind === 'torches') {
      T.at.forEach((tx, k) => {
        ctx.fillStyle = '#2a1a18';
        ctx.fillRect(tx - 4, y - 50, 8, 50);
        ctx.fillRect(tx - 12, y - 4, 24, 4);
        ctx.fillStyle = '#8a6a5a';
        ctx.beginPath();
        ctx.moveTo(tx - 17, y - 64);
        ctx.lineTo(tx + 17, y - 64);
        ctx.lineTo(tx + 9, y - 48);
        ctx.lineTo(tx - 9, y - 48);
        ctx.fill();
        if (t.lit.includes(k)) {
          const f = Math.sin(clock * 14 + k * 2) * 3;
          ellipse(tx, y - 78, 34, 34, 'rgba(255,150,40,0.2)');
          ellipse(tx, y - 78, 11, 18 + f, '#ff7a1a');
          ellipse(tx, y - 73, 6, 10 + f, '#ffe07a');
        } else {
          const u = (clock * 0.4 + k / 3) % 1;
          ellipse(tx + Math.sin(u * 6) * 4, y - 68 - u * 34, 3 + u * 5, 3 + u * 4, `rgba(190,180,175,${0.4 * (1 - u)})`);
        }
      });
    } else if (T.kind === 'lamp') {
      const rub = t.done ? 0 : t.n / A.RUB_TICKS;
      const lx = x + Math.sin(clock * 50) * 3 * rub;
      if (rub > 0) ellipse(lx, y - 16, 40, 28, `rgba(255,220,90,${0.35 * rub})`);
      ellipse(lx, y - 12, 20, 10, '#d9a520');
      ellipse(lx, y - 3, 11, 3, '#a87a10');
      ellipse(lx, y - 22, 7, 4, '#a87a10');
      ctx.strokeStyle = '#d9a520';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(lx + 16, y - 12);
      ctx.quadraticCurveTo(lx + 28, y - 10, lx + 33, y - 22);
      ctx.stroke();
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(lx - 22, y - 14, 7, 0, Math.PI * 2);
      ctx.stroke();
      ellipse(lx - 5, y - 15, 6, 2.5, 'rgba(255,255,255,0.6)');
      const age = t.done ? snapAge(t.at) : 999;
      if (age < 260) {
        // The genie, out for a stretch.
        const k = clamp01(age / 30);
        const gy = y - 60 - k * 90 + Math.sin(clock * 3) * 5;
        ctx.save();
        ctx.globalAlpha = 0.92 * clamp01((260 - age) / 60);
        ctx.fillStyle = '#5aa0ff';
        ctx.beginPath();
        ctx.moveTo(x + 33, y - 22);
        ctx.quadraticCurveTo(x + 50, gy + 60, x - 28 * k, gy + 10);
        ctx.lineTo(x + 28 * k, gy + 10);
        ctx.quadraticCurveTo(x + 60, gy + 60, x + 33, y - 22);
        ctx.fill();
        ellipse(x, gy + 8, 30 * k, 22 * k, '#5aa0ff');
        ellipse(x, gy - 24, 16 * k, 16 * k, '#7ab8ff');
        eye(x - 6, gy - 27, 3.5, 0);
        eye(x + 6, gy - 27, 3.5, 0);
        ellipse(x, gy - 17, 6, 3, '#1f3a7a');
        ellipse(x, gy - 40, 13 * k, 7 * k, '#ffffff');
        ellipse(x, gy - 40, 4, 4, '#e03a3e');
        ctx.fillStyle = '#ffd23f';
        ctx.fillRect(x - 22, gy + 6, 44, 5);
        ctx.restore();
      }
    } else if (T.kind === 'dig') {
      if (t.n > 0) ellipse(x, y - 1, 16 + t.n * 5, 4 + t.n, '#8a6a3a');
      if (!t.done) {
        ctx.strokeStyle = 'rgba(190,60,40,0.75)';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(x - 15, y - 3);
        ctx.lineTo(x + 15, y + 9);
        ctx.moveTo(x + 15, y - 3);
        ctx.lineTo(x - 15, y + 9);
        ctx.stroke();
      } else {
        ctx.fillStyle = '#7a4a24';
        ctx.fillRect(x - 28, y - 30, 56, 30);
        for (let k = 0; k < 9; k++) ellipse(x - 22 + k * 5.5, y - 32 - (k % 3) * 3, 6, 4, k % 2 ? '#ffd23f' : '#e0a400');
        ctx.fillStyle = '#5e3417';
        roundRect(x - 30, y - 62, 60, 20, 9);
        ctx.fill();
        ctx.fillStyle = '#ffd23f';
        ctx.fillRect(x - 28, y - 20, 56, 4);
        ctx.fillRect(x - 5, y - 24, 10, 12);
      }
    } else if (T.kind === 'jar') {
      if (!t.n) {
        // Invisible, but for a glint now and then.
        const u = (clock % 4) / 0.5;
        if (u < 1) drawStar(x + 14, A.JAR_Y - 50, 6 * Math.sin(u * Math.PI), '#ffffff');
        return;
      }
      const bump = Math.max(0, 1 - snapAge(t.at) / 12) * 10;
      const by = A.JAR_Y - bump;
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      roundRect(x - 30, by - 60, 60, 60, 12);
      ctx.fill();
      for (let k = 0; k < (A.SWEETS - t.n) * 2; k++) {
        ellipse(x - 20 + (k % 5) * 10, by - 9 - Math.floor(k / 5) * 11, 6, 6, ['#ff3b5c', '#5a8cff', '#ffd23f', '#3bd16f'][k % 4]);
      }
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      roundRect(x - 30, by - 60, 60, 60, 12);
      ctx.stroke();
      ctx.fillStyle = '#e0202a';
      ctx.fillRect(x - 26, by - 70, 52, 11);
    } else if (T.kind === 'pads') {
      T.at.forEach((px, k) => {
        const on = t.done || t.order.slice(0, t.n).includes(k);
        ctx.fillStyle = '#4a5260';
        ctx.fillRect(px - A.PAD_W / 2, y - 5, A.PAD_W, 7);
        if (on) ellipse(px, y - 8, 34, 14, 'rgba(255,255,255,0.25)');
        ctx.globalAlpha = on ? 1 : 0.55;
        ctx.fillStyle = PAD_COLORS[k];
        ctx.fillRect(px - A.PAD_W / 2 + 5, y - 7, A.PAD_W - 10, 5);
        ctx.globalAlpha = 1;
      });
      // The dish, its light blinking the order (then a gap).
      const dx = T.dish;
      ctx.fillStyle = '#6a7484';
      ctx.fillRect(dx - 3, y - 50, 6, 50);
      ctx.fillRect(dx - 14, y - 4, 28, 4);
      ellipse(dx - 4, y - 62, 26, 11, '#cfd6e0', -0.7);
      ellipse(dx - 7, y - 65, 20, 7, '#9aa4b4', -0.7);
      const beat = (clock / 0.7) % 5;
      const which = t.done ? Math.floor(clock * 6) % 3 : beat < 3 && beat % 1 < 0.7 ? t.order[Math.floor(beat)] : -1;
      ellipse(dx - 20, y - 80, 7, 7, which < 0 ? '#2a3040' : PAD_COLORS[which]);
      if (which >= 0) {
        ctx.globalAlpha = 0.3;
        ellipse(dx - 20, y - 80, 16, 16, PAD_COLORS[which]);
        ctx.globalAlpha = 1;
      }
    }
  }
  /** Ticks since the engine's tick `at` (never, if it hasn't happened). */
  const snapAge = (at) => (at ? snap.tick - at : Infinity);

  function drawDoor(d, open, clock) {
    const { x, y } = d;
    if (d.kind === 'tree') {
      // A big old tree with a dark hollow at the bottom (eyes blink in it).
      ctx.fillStyle = '#3a2a1e';
      ctx.fillRect(x - 34, y - 220, 68, 220);
      ellipse(x, y - 250, 80, 60, '#1c3324');
      ellipse(x - 50, y - 210, 50, 36, '#1c3324');
      ellipse(x + 50, y - 214, 50, 36, '#1c3324');
      ellipse(x, y - 34, 20, 34, '#120a06');
      if (Math.sin(clock * 0.9) > -0.85) {
        ellipse(x - 6, y - 44, 3, 3, '#ffd23f');
        ellipse(x + 6, y - 44, 3, 3, '#ffd23f');
      }
    } else if (d.kind === 'exit') {
      ctx.fillStyle = '#6a4424';
      roundRect(x - 26, y - 76, 52, 76, 18);
      ctx.fill();
      ctx.fillStyle = '#ffd23f';
      ellipse(x + 14, y - 38, 4, 4, '#ffd23f');
      ctx.font = '14px Bangers, Anton, Impact, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('WAY OUT', x, y - 84);
    } else if (open) {
      // A hole in the ground: a burrow, an ice cave or a lava tube.
      const c = { cave: '#2a4a6a', tube: '#2a0e08', tomb: '#3a2410', cove: '#16304a', cookie: '#5a2a10', hatch: '#14182a' }[d.kind] || '#1a0e06';
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.ellipse(x, y, 32, 46, 0, Math.PI, 0);
      ctx.fill();
      if (d.kind === 'tube') ellipse(x, y - 4, 22, 8, `rgba(255,120,30,${0.4 + 0.2 * Math.sin(clock * 3)})`);
    }
    // The way out of a secret room: someone standing at it gets a nudge to
    // press down. (The ways in get no such help: they're secrets.)
    if (d.kind === 'exit' && snap.players.some((p) => !p.out && Math.abs(p.x - x) < 40 && Math.abs(p.y - y) < 4)) {
      const bob = Math.sin(clock * 6) * 4;
      ctx.fillStyle = '#ffd23f';
      ctx.beginPath();
      ctx.moveTo(x - 10, y - 150 + bob);
      ctx.lineTo(x + 10, y - 150 + bob);
      ctx.lineTo(x, y - 136 + bob);
      ctx.fill();
    }
  }

  function drawRock(r, hits) {
    const ice = r.kind === 'ice';
    const { x, y } = r;
    ctx.fillStyle = ice ? '#bfe0f6' : '#8a847b';
    ctx.beginPath();
    ctx.moveTo(x - 34, y);
    ctx.lineTo(x - 30, y - 40);
    ctx.lineTo(x - 12, y - 58);
    ctx.lineTo(x + 14, y - 56);
    ctx.lineTo(x + 32, y - 36);
    ctx.lineTo(x + 34, y);
    ctx.fill();
    ellipse(x - 12, y - 42, 8, 5, ice ? 'rgba(255,255,255,0.7)' : '#a49e94');
    // Cracks: one to start with, more with every hit.
    ctx.strokeStyle = ice ? '#7aa8cc' : '#4e4a44';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - 4, y - 56);
    ctx.lineTo(x + 2, y - 40);
    ctx.lineTo(x - 6, y - 28);
    if (hits >= 1) { ctx.moveTo(x + 2, y - 40); ctx.lineTo(x + 18, y - 30); ctx.lineTo(x + 22, y - 14); }
    if (hits >= 2) { ctx.moveTo(x - 6, y - 28); ctx.lineTo(x - 20, y - 16); ctx.moveTo(x - 6, y - 28); ctx.lineTo(x, y - 6); }
    ctx.stroke();
  }

  function drawGoldenGlove(x, y, clock) {
    const bob = Math.sin(clock * 3) * 5;
    ellipse(x, y + bob, 30 + Math.sin(clock * 5) * 3, 30 + Math.sin(clock * 5) * 3, 'rgba(255,210,63,0.3)');
    glove(x, y + bob, 1.4, '#ffd23f');
    for (let k = 0; k < 3; k++) {
      const a = clock * 2 + (k * Math.PI * 2) / 3;
      drawStar(x + Math.cos(a) * 26, y + bob + Math.sin(a) * 26, 4, '#fff6c8');
    }
  }

  // ---- Pickups ---------------------------------------------------------------

  /** A coin, turned to be `w` across. */
  function drawCoin(x, y, w) {
    ellipse(x, y, w + 1.8, 14.8, FX.INK);
    ellipse(x, y, w, 13, '#e0a400');
    ellipse(x, y, Math.max(0.5, w - 3), 10, '#ffd23f');
    if (w > 5) ellipse(x - w * 0.35, y - 5, w * 0.2, 3.4, 'rgba(255,255,255,0.75)', 0.4);
    if (w > 6) {
      ctx.fillStyle = '#e0a400';
      ctx.fillRect(x - 1.5, y - 6, 3, 12);
    }
  }

  function drawPickup(pk, clock) {
    if (pk.type === 'golden') { drawGoldenGlove(pk.x, pk.y, clock); return; }
    const bob = Math.sin(clock * 3 + pk.x * 0.05) * 4;
    if (pk.type === 'coin') {
      const w = Math.abs(Math.cos(clock * 4 + pk.x * 0.02)) * 12 + 1.5;
      if (!FX.fine()) {
        // An older machine turns it through a dozen ready-made pictures.
        const near = Math.round(w);
        FX.picture(ctx, `coin|${near}`, pk.x - 16, pk.y + bob - 16, 32, 32, 0, (c) => {
          const real = ctx;
          ctx = c;
          try { drawCoin(16, 16, near); } finally { ctx = real; }
        });
        return;
      }
      drawCoin(pk.x, pk.y + bob, w);
    } else if (pk.type === 'heart') {
      ellipse(pk.x, pk.y + bob, 22, 22, 'rgba(255,90,120,0.18)');
      heartShape(pk.x, pk.y + bob + 4, 16, '#ff3b5c');
      ellipse(pk.x - 6, pk.y + bob - 4, 3, 2, 'rgba(255,255,255,0.7)');
    } else if (pk.type === 'life') {
      ellipse(pk.x, pk.y + bob, 28 + Math.sin(clock * 6) * 3, 28 + Math.sin(clock * 6) * 3, 'rgba(255,210,63,0.25)');
      glove(pk.x, pk.y + bob, 1.2, '#e03a3e');
      ctx.font = '16px Bangers, Anton, Impact, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffd23f';
      ctx.fillText('1UP', pk.x, pk.y + bob - 20);
    }
  }

  // ---- Creatures ----------------------------------------------------------------

  const flashing = (e) => e.hurt > 0 && e.hurt % 4 < 2;

  /** d: how it's being shown (see smooth), which remembers when it was last hit. */
  function drawCreature(e, x, y, clock, d) {
    const boss = A.CREATURES[e.type].kind === 'boss';
    const sz = A.sizeOf(e);
    ctx.save();
    ctx.translate(x, y);
    if (e.dead && !boss) {
      ctx.globalAlpha = clamp01(1 - e.t / 50);
      ctx.translate(0, -15);
      ctx.rotate(e.t * 0.25 * (e.facing || 1));
      ctx.translate(0, 15);
    }
    if (e.shrunk > 0) ctx.scale(0.55, 0.55);
    if (e.frozen > 0 || e.asleep) ctx.translate(0, 0);
    const f = e.facing || -1;
    const flash = flashing(e);
    if (e.hidden) drawCreatureArt(e, x, f, clock, flash);
    else {
      const w = boss ? 215 : sz.hw * 2.4 + 34;
      const top = boss ? 300 : sz.h * 1.8 + 44;
      const s = d ? FX.squashNow(d, performance.now()) * (boss ? 0.6 : 1.4) : 0;
      ctx.scale(1 + s, 1 - s);
      spriteOf([-w, -top, w, boss ? w : 30], { depth: boss ? 1.5 : 0.8, flash: d ? FX.flashAt(d.hitAt, performance.now()) : 0 }, () => drawCreatureArt(e, x, f, clock, flash));
    }
    ctx.restore();
    if (boss && (e.state === 'guard' || e.state === 'shove')) drawBossGuard(e, x, y, sz, clock);
    if (!e.dead && !e.hidden) drawStatus(e, x, y, sz, clock);
    // A health bar once it's been hit.
    if (!e.dead && !boss && !e.hidden && e.hp < e.maxHp) {
      const bw = sz.hw * 2;
      FX.bar(ctx, x - bw / 2, y - sz.h - 14, bw, 5, { frac: e.hp / e.maxHp, color: '#ff5a5a' });
    }
  }

  function drawCreatureArt(e, x, f, clock, flash) {
    switch (e.type) {
      case 'slime': drawSlime(e, f, clock, '#5ad35a', '#2f8f34'); break;
      case 'goo': drawSlime(e, f, clock, '#a65ad8', '#6a2f94'); break;
      case 'iceblob': drawSlime(e, f, clock, '#a8dcff', '#5aa0d0', true); break;
      case 'lavablob': drawSlime(e, f, clock, '#ff7a2a', '#b33a10', false, true); break;
      case 'bee': drawBee(e, f, clock); break;
      case 'bat': drawWinged(e, f, clock, 'bat', flash); break;
      case 'snowbird': drawWinged(e, f, clock, 'snowbird', flash); break;
      case 'imp': drawWinged(e, f, clock, 'imp', flash); break;
      case 'hedgehog': drawHedgehog(e, f, clock, x); break;
      case 'snail': drawSnail(e, f, clock, x, flash); break;
      case 'penguin': drawPenguin(e, f, clock, flash); break;
      case 'crab': drawCrab(e, f, clock, flash); break;
      case 'frog': drawFrog(e, f, clock); break;
      case 'mushroom': drawMushroom(e, f, clock, flash); break;
      case 'snowman': drawSnowman(e, f, clock, flash); break;
      case 'lizard': drawLizard(e, f, clock, flash); break;
      case 'rhino': drawRhino(e, f, clock); break;
      case 'owl': drawOwl(e, f, clock, flash); break;
      case 'yeti': drawBrute(e, f, clock, flash, 'yeti'); break;
      case 'gorilla': drawBrute(e, f, clock, flash, 'gorilla'); break;
      case 'kangaroo': drawBrute(e, f, clock, flash, 'kangaroo'); break;
      case 'walrus': drawBrute(e, f, clock, flash, 'walrus'); break;
      case 'gingerbread': drawBrute(e, f, clock, flash, 'gingerbread'); break;
      case 'robo': drawBrute(e, f, clock, flash, 'robo'); break;
      case 'sandworm':
      case 'moonbug':
        if (e.hidden) drawBurrowMound(e, clock, e.type === 'moonbug');
        else drawWorm(e, f, clock, flash, e.type === 'moonbug');
        break;
      case 'scorpion': drawScorpion(e, f, clock, flash); break;
      case 'vulture': drawVulture(e, f, clock, flash); break;
      case 'cactus': drawCactus(e, f, clock, flash); break;
      case 'jellyfish': drawJellyfish(e, f, clock, flash); break;
      case 'fish': if (!e.hidden) drawFish(e, f, clock, flash); break;
      case 'monkey': drawMonkey(e, f, clock, flash); break;
      case 'starfish': drawStarfish(e, f, clock, flash); break;
      case 'gummy': drawGummy(e, f, clock, flash); break;
      case 'cupcake': drawCupcake(e, f, clock, flash); break;
      case 'cottoncloud': drawCottonCloud(e, f, clock, flash); break;
      case 'peppermint': drawPeppermint(e, f, clock, flash); break;
      case 'alien': drawAlien(e, f, clock, flash); break;
      case 'ufo': drawUfo(e, f, clock, flash); break;
      case 'robot': drawRobot(e, f, clock, flash); break;
    }
  }

  /** A boss with its guard up (a shield of light), then the shove (a ring out along the ground). */
  function drawBossGuard(e, x, y, sz, clock) {
    if (e.state === 'guard') {
      const k = 0.55 + 0.25 * Math.sin(clock * 18);
      ctx.strokeStyle = `rgba(255,246,200,${k})`;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.ellipse(x, y - sz.h / 2, sz.hw + 22, sz.h / 2 + 18, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ffd23f';
      ctx.font = '34px Bangers, Anton, Impact, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('!', x, y - sz.h - 26);
    } else {
      const r = 40 + e.t * 9;
      ctx.strokeStyle = `rgba(255,255,255,${Math.max(0, 0.7 - e.t / 30)})`;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.ellipse(x, y - 6, r, r * 0.22, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  /** What the cheat codes have done to it: ice, sleep, honey, fire... */
  function drawStatus(e, x, y, sz, clock) {
    const top = y - sz.h;
    if (e.frozen > 0) {
      ctx.fillStyle = 'rgba(170,225,255,0.45)';
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 2;
      roundRect(x - sz.hw - 8, top - 10, sz.hw * 2 + 16, sz.h + 12, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.fillRect(x - sz.hw - 2, top - 4, 5, sz.h * 0.5);
    }
    if (e.asleep) {
      ctx.font = '18px Bangers, Anton, Impact, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#cfe0ff';
      for (let k = 0; k < 3; k++) {
        const u = (clock * 0.8 + k / 3) % 1;
        ctx.globalAlpha = 1 - u;
        ctx.fillText('z', x + 10 + u * 20, top - 6 - u * 30);
      }
      ctx.globalAlpha = 1;
    }
    if (e.sticky > 0) {
      ctx.fillStyle = 'rgba(230,160,20,0.8)';
      ctx.beginPath();
      ctx.ellipse(x, top + 4, sz.hw * 0.9, 7, 0, 0, Math.PI * 2);
      ctx.fill();
      for (let k = -1; k <= 1; k++) {
        const d = ((clock * 0.6 + k * 0.3) % 1) * 18;
        ellipse(x + k * sz.hw * 0.5, top + 8 + d, 3, 4, 'rgba(230,160,20,0.8)');
      }
    }
    if (e.burning > 0) {
      for (let k = 0; k < 3; k++) {
        const fx = x + (k - 1) * sz.hw * 0.6;
        const fh = 14 + Math.sin(clock * 20 + k * 2) * 5;
        ellipse(fx, top - fh / 2 + 4, 6, fh / 2, 'rgba(255,120,20,0.85)');
        ellipse(fx, top - fh / 4 + 4, 3, fh / 4, 'rgba(255,230,90,0.95)');
      }
    }
    if (e.poison) {
      for (let k = 0; k < 3; k++) {
        const u = (clock * 0.7 + k / 3) % 1;
        ellipse(x + Math.sin(k * 4 + clock * 2) * sz.hw * 0.6, top - u * 26, 3 + u * 2, 3 + u * 2, `rgba(120,220,80,${0.8 * (1 - u)})`);
      }
    }
    if (e.scared) {
      ctx.font = '22px Bangers, Anton, Impact, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ff9a2a';
      ctx.fillText('Eek!', x + Math.sin(clock * 40) * 2, top - 18);
    }
    if (e.confused > 0) {
      // A face full of pie.
      const fx = x + (e.facing || -1) * sz.hw * 0.4;
      const fy = y - sz.h * 0.65;
      const c = e.pie === 'raspberry' ? '#d8325a' : '#5a4ad8';
      ellipse(fx, fy, sz.hw * 0.55, sz.h * 0.22, '#fff6e8');
      ellipse(fx + 2, fy + 2, sz.hw * 0.35, sz.h * 0.13, c);
      for (let k = 0; k < 3; k++) {
        const a = clock * 4 + (k * Math.PI * 2) / 3;
        drawStar(x + Math.cos(a) * sz.hw, top - 8 + Math.sin(a) * 5, 5, '#ffd23f');
      }
    }
    if (e.state === 'dazed') {
      // A dizzy flyer: stars round its head, and it's safe to punch.
      for (let k = 0; k < 3; k++) {
        const a = clock * 5 + (k * Math.PI * 2) / 3;
        drawStar(x + Math.cos(a) * (sz.hw + 4), top - 10 + Math.sin(a) * 5, 5, '#ffd23f');
      }
    }
    if (e.cuddled > 0) {
      for (let k = 0; k < 3; k++) {
        const u = (clock + k / 3) % 1;
        heartShape(x + (k - 1) * 14, top - 6 - u * 24, 6, `rgba(255,90,150,${1 - u})`);
      }
    }
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  const airborne = (e) => surf(e.x, e.y) > e.y + 1;

  // ---- Creatures from level 5 on -------------------------------------------------

  /** Under the ground: a mound of earth moving along (cracking when it's about to burst up). */
  function drawBurrowMound(e, clock, moon) {
    const crack = e.state === 'crack';
    const wob = crack ? Math.sin(clock * 50) * 3 : 0;
    const sand = moon ? '#9a9aa6' : '#d9a25a';
    const dark = moon ? '#6e6e7a' : '#b07c3a';
    ellipse(wob, 0, 30, 12, dark);
    ellipse(wob, -3, 24, 9, sand);
    for (let k = 0; k < 3; k++) ellipse(wob - 16 + k * 16 + Math.sin(clock * 9 + k) * 3, -10 - Math.abs(Math.sin(clock * 7 + k)) * 6, 3, 3, sand);
    if (crack) {
      ctx.strokeStyle = '#3a2410';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (const s of [-1, 1]) { ctx.moveTo(0, -2); ctx.lineTo(s * 14, -6); ctx.lineTo(s * 26, -1); }
      ctx.stroke();
    }
  }

  /** A sandworm (or moonbug) up out of the ground: a stack of segments with a big mouth. */
  function drawWorm(e, f, clock, flash, moon) {
    const sink = e.state === 'dive' ? clamp01(e.t / 18) : 0;
    const body = flash ? '#ffffff' : moon ? '#8a6ad8' : '#c97b5a';
    const belly = moon ? '#b8a0f0' : '#e8a888';
    ctx.save();
    ctx.beginPath();
    ctx.rect(-40, -200, 80, 200);
    ctx.clip();
    ctx.translate(0, sink * 50);
    ellipse(0, 0, 30, 10, moon ? '#6e6e7a' : '#b07c3a');
    for (let k = 0; k < 4; k++) {
      const sway = Math.sin(clock * 5 + k * 0.8) * 3 * k;
      ellipse(sway * f, -6 - k * 11, 17 - k, 10, k % 2 ? belly : body);
    }
    const hx = Math.sin(clock * 5 + 3) * 8 * f;
    ellipse(hx, -48, 18, 15, body);
    if (moon) {
      // Feelers.
      ctx.strokeStyle = body;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(hx - 6, -60); ctx.lineTo(hx - 12, -74);
      ctx.moveTo(hx + 6, -60); ctx.lineTo(hx + 12, -74);
      ctx.stroke();
      ellipse(hx - 12, -75, 3, 3, '#ffd23f');
      ellipse(hx + 12, -75, 3, 3, '#ffd23f');
    }
    eye(hx - 6, -54, 4, f);
    eye(hx + 6, -54, 4, f);
    const open = e.state === 'up' && e.t < 20 ? 1 : 0.4 + 0.3 * Math.sin(clock * 8);
    ellipse(hx + f * 6, -42, 9, 5 * open + 1, '#4a1010');
    ctx.fillStyle = '#ffffff';
    for (const k of [-5, 0, 5]) ctx.fillRect(hx + f * 6 + k - 1, -44, 2, 3);
    ctx.restore();
  }

  function drawScorpion(e, f, clock, flash) {
    const c = flash ? '#ffffff' : '#c27a2c';
    const d = '#8a4e14';
    const rear = e.state === 'rear';
    const dash = e.state === 'dash';
    ellipse(0, 2, 30, 5, 'rgba(0,0,0,0.25)');
    const legs = dash ? Math.sin(clock * 34) * 4 : e.state === 'walk' ? Math.sin(clock * 14) * 3 : 0;
    ctx.strokeStyle = d;
    ctx.lineWidth = 2.5;
    for (let k = -3; k <= 3; k++) {
      if (!k) continue;
      ctx.beginPath();
      ctx.moveTo(k * 5, -8);
      ctx.lineTo(k * 9 + (k % 2 ? legs : -legs), 0);
      ctx.stroke();
    }
    ellipse(0, -12, 24, 10, c);
    // Tail: up over its back, stinger forward (right up high when it rears).
    const lift = rear ? 1.3 : 1;
    ctx.strokeStyle = c;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(-f * 18, -12);
    ctx.quadraticCurveTo(-f * 40, -40 * lift, -f * 12, -50 * lift);
    ctx.stroke();
    ctx.fillStyle = d;
    ctx.beginPath();
    ctx.moveTo(-f * 12, -56 * lift);
    ctx.lineTo(f * 4, -46 * lift);
    ctx.lineTo(-f * 10, -44 * lift);
    ctx.fill();
    // Claws.
    for (const s of [-4, 6]) {
      const cy = rear ? -26 : -14;
      ctx.strokeStyle = c;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(f * 18, -12);
      ctx.lineTo(f * 32, cy + s);
      ctx.stroke();
      ellipse(f * 36, cy + s, 6, 4, c);
    }
    eye(f * 14, -20, 3, f);
    eye(f * 6, -21, 3, f);
    if (e.state === 'puff') ellipse(f * 26, -24 - (e.t % 20), 4, 3, 'rgba(255,255,255,0.6)');
  }

  function drawVulture(e, f, clock, flash) {
    const flap = Math.sin(clock * 9 + e.id);
    const body = flash ? '#ffffff' : '#5a3e2a';
    ellipse(0, -12, 20, 12, body);
    for (const s of [-1, 1]) {
      ctx.fillStyle = s === -1 ? '#4a3020' : body;
      ctx.beginPath();
      ctx.moveTo(s * 6, -16);
      ctx.lineTo(s * 40, -16 - flap * 18);
      ctx.lineTo(s * 30, -6 - flap * 8);
      ctx.lineTo(s * 18, -6);
      ctx.fill();
    }
    ellipse(f * 18, -18, 8, 7, '#ffffff');
    ellipse(f * 24, -24, 7, 7, '#e8a0a0');
    ctx.fillStyle = '#ffd23f';
    ctx.beginPath();
    ctx.moveTo(f * 29, -26);
    ctx.lineTo(f * 38, -22);
    ctx.lineTo(f * 29, -20);
    ctx.fill();
    eye(f * 26, -27, 2.5, f);
  }

  function drawCactus(e, f, clock, flash) {
    const g = flash ? '#ffffff' : '#3f9b4a';
    const d = '#2a6e34';
    const puff = e.state === 'spit' && e.t < 24 ? Math.sin((e.t / 24) * Math.PI) : 0;
    ellipse(0, 2, 22, 5, 'rgba(0,0,0,0.25)');
    ctx.fillStyle = g;
    roundRect(-14, -58 - puff * 4, 28, 58 + puff * 4, 13);
    ctx.fill();
    roundRect(-30, -40, 12, 22, 6);
    ctx.fill();
    roundRect(18, -48, 12, 24, 6);
    ctx.fill();
    ctx.fillRect(-22, -22, 10, 6);
    ctx.fillRect(14, -28, 10, 6);
    ctx.strokeStyle = d;
    ctx.lineWidth = 1.5;
    for (let y = -52; y < -4; y += 10) {
      for (const x of [-14, 14]) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.sign(x) * 5, y - 2); ctx.stroke(); }
    }
    ellipse(0, -60 - puff * 4, 5, 4, '#ff7ab8');
    eye(f * 2 - 5, -42, 3.5, f);
    eye(f * 2 + 5, -42, 3.5, f);
    ellipse(f * 3, -32, 4, 2 + puff * 3, '#1f4a24');
  }

  function drawJellyfish(e, f, clock, flash) {
    ctx.globalAlpha = 0.85;
    const pulse = Math.sin(clock * 4 + e.id);
    const c = flash ? '#ffffff' : '#ff8ad8';
    ctx.strokeStyle = '#e060b8';
    ctx.lineWidth = 3;
    for (let k = -2; k <= 2; k++) {
      ctx.beginPath();
      ctx.moveTo(k * 7, -16);
      for (let s = 1; s <= 4; s++) ctx.lineTo(k * 7 + Math.sin(clock * 6 + s + k) * 4, -16 + s * 7);
      ctx.stroke();
    }
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.ellipse(0, -18, 22 + pulse * 2, 18 - pulse * 2, 0, Math.PI, 0);
    ctx.fill();
    ctx.globalAlpha = 1;
    ellipse(-8, -26, 5, 3, 'rgba(255,255,255,0.6)');
    eye(-6, -22, 3, f);
    eye(6, -22, 3, f);
  }

  function drawFish(e, f, clock, flash) {
    ctx.save();
    ctx.translate(0, -12);
    ctx.rotate(Math.atan2(e.vy || 0, Math.abs(e.vx || 1)) * f * 0.9);
    const c = flash ? '#ffffff' : '#ff8a2a';
    ctx.fillStyle = '#e0602a';
    ctx.beginPath();
    ctx.moveTo(-f * 14, 0);
    ctx.lineTo(-f * 26, -10 + Math.sin(clock * 20) * 3);
    ctx.lineTo(-f * 26, 10 - Math.sin(clock * 20) * 3);
    ctx.fill();
    ellipse(0, 0, 18, 11, c);
    ctx.fillStyle = '#ffffff';
    for (const k of [-4, 4]) ctx.fillRect(f * 13 + k * 0.5, 2, 2, 3);
    eye(f * 8, -3, 4, f);
    ctx.restore();
  }

  function drawMonkey(e, f, clock, flash) {
    const fur = flash ? '#ffffff' : '#8a5a34';
    const throwing = e.state === 'spit' && e.t < 18;
    ellipse(0, 2, 20, 5, 'rgba(0,0,0,0.25)');
    ctx.strokeStyle = fur;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-f * 12, -12);
    ctx.quadraticCurveTo(-f * 34, -20, -f * 28, -40 + Math.sin(clock * 3) * 4);
    ctx.stroke();
    ellipse(0, -14, 14, 14, fur);
    ellipse(0, -10, 8, 9, '#d8a878');
    ellipse(f * 2, -32, 13, 12, fur);
    ellipse(f * 6, -29, 8, 7, '#d8a878');
    ellipse(-f * 10, -36, 5, 5, '#d8a878');
    eye(f * 2, -35, 3, f);
    eye(f * 9, -35, 3, f);
    // The coconut, up over its head before it throws.
    if (throwing) ellipse(-f * 4, -54, 9, 9, '#6a4424');
    else ellipse(f * 14, -14, 8, 8, '#6a4424');
  }

  function drawStarfish(e, f, clock, flash) {
    const up = curledUp(e);
    const spin = e.state === 'roll' ? e.t * 0.4 * f : 0;
    ellipse(0, 2, 24, 5, 'rgba(0,0,0,0.25)');
    ctx.save();
    ctx.translate(0, -18);
    ctx.rotate(spin);
    const c = flash ? '#ffffff' : '#ff6a4a';
    ctx.fillStyle = c;
    ctx.beginPath();
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + (k * Math.PI) / 5;
      const r = k % 2 ? 9 : up ? 22 : 20;
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.fill();
    ctx.fillStyle = '#ffd0b0';
    for (let k = 0; k < 5; k++) {
      const a = -Math.PI / 2 + (k * Math.PI * 2) / 5;
      ellipse(Math.cos(a) * 12, Math.sin(a) * 12, 1.8, 1.8, '#ffd0b0');
    }
    if (!up) { eye(-4, -3, 3, f); eye(4, -3, 3, f); }
    ctx.restore();
  }

  function drawGummy(e, f, clock, flash) {
    const squash = e.state === 'crouch' ? 1 - 0.25 * clamp01(e.t / 20) : 1;
    const air = airborne(e);
    const colors = ['#ff3b5c', '#3bd16f', '#ffb020', '#5a8cff'];
    const c = flash ? '#ffffff' : colors[e.id % colors.length];
    ellipse(0, 2, 22, 5, 'rgba(0,0,0,0.25)');
    ctx.save();
    ctx.scale(1 / squash, squash);
    ctx.globalAlpha = 0.9;
    ellipse(-10, -6, 7, 8, c);
    ellipse(10, -6, 7, 8, c);
    ellipse(0, -16, 16, 14, c);
    ellipse(air ? -18 : -16, air ? -26 : -18, 6, 7, c);
    ellipse(air ? 18 : 16, air ? -26 : -18, 6, 7, c);
    ellipse(0, -34, 13, 11, c);
    ellipse(-10, -43, 5, 5, c);
    ellipse(10, -43, 5, 5, c);
    ctx.globalAlpha = 1;
    ellipse(-4, -38, 3, 2, 'rgba(255,255,255,0.6)');
    eye(f * 2 - 5, -35, 2.6, f);
    eye(f * 2 + 5, -35, 2.6, f);
    ctx.restore();
  }

  function drawCupcake(e, f, clock, flash) {
    const puff = e.state === 'spit' && e.t < 24 ? Math.sin((e.t / 24) * Math.PI) : 0;
    ellipse(0, 2, 22, 5, 'rgba(0,0,0,0.25)');
    ctx.fillStyle = flash ? '#ffffff' : '#ff8ab8';
    ctx.beginPath();
    ctx.moveTo(-18, -22);
    ctx.lineTo(18, -22);
    ctx.lineTo(13, 0);
    ctx.lineTo(-13, 0);
    ctx.fill();
    ctx.strokeStyle = '#e0609a';
    ctx.lineWidth = 2;
    for (let x = -12; x <= 12; x += 6) { ctx.beginPath(); ctx.moveTo(x, -21); ctx.lineTo(x * 0.75, -1); ctx.stroke(); }
    const top = -22 - puff * 6;
    ellipse(0, top - 4, 22, 10, '#fff4e8');
    ellipse(0, top - 12, 16, 9, '#fff4e8');
    ellipse(0, top - 19, 9, 7, '#fff4e8');
    ellipse(0, top - 28, 5, 5, '#e0202a');
    for (let k = 0; k < 6; k++) {
      ctx.fillStyle = ['#ff3b5c', '#3bd16f', '#5a8cff', '#ffd23f'][k % 4];
      ctx.fillRect(-14 + k * 5, top - 8 - (k % 2) * 6, 3, 2);
    }
    eye(f * 2 - 5, -13, 3, f);
    eye(f * 2 + 5, -13, 3, f);
  }

  function drawCottonCloud(e, f, clock, flash) {
    const c = flash ? '#ffffff' : '#ffb8e0';
    const bob = Math.sin(clock * 3 + e.id) * 2;
    ellipse(-18, -12 + bob, 16, 12, c);
    ellipse(18, -12 + bob, 16, 12, c);
    ellipse(0, -18 + bob, 20, 15, c);
    ellipse(0, -8 + bob, 26, 10, '#ffa0d4');
    eye(f * 2 - 7, -16 + bob, 3, f);
    eye(f * 2 + 7, -16 + bob, 3, f);
    ellipse(f * 2, -8 + bob, 4, 2, '#d0508a');
  }

  function drawPeppermint(e, f, clock, flash) {
    const up = curledUp(e);
    const spin = e.state === 'roll' ? e.t * 0.35 * f : Math.sin(clock * 2) * 0.1;
    ellipse(0, 2, 22, 5, 'rgba(0,0,0,0.25)');
    ctx.save();
    ctx.translate(0, -18);
    ctx.rotate(spin);
    ellipse(0, 0, 18, 18, flash ? '#ffffff' : '#ffffff');
    ctx.fillStyle = '#e0202a';
    for (let k = 0; k < 6; k++) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 17, (k * Math.PI) / 3, (k * Math.PI) / 3 + 0.5);
      ctx.fill();
    }
    ellipse(-5, -6, 4, 3, 'rgba(255,255,255,0.7)');
    ctx.restore();
    if (!up) {
      // Little legs and a face peeking over the top.
      ctx.fillStyle = '#e0202a';
      ctx.fillRect(-8, -2, 4, 4);
      ctx.fillRect(4, -2, 4, 4);
      eye(f * 2 - 5, -22, 3, f);
      eye(f * 2 + 5, -22, 3, f);
    } else {
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-f * 26, -10);
      ctx.lineTo(-f * 40, -10);
      ctx.stroke();
    }
  }

  function drawAlien(e, f, clock, flash) {
    let a = 1;
    if (e.state === 'blink') a = e.t < 10 ? 1 - e.t / 10 : e.t > 36 ? (e.t - 36) / 10 : 0;
    if (e.hidden && a <= 0) {
      // A shimmer where it's about to appear.
      for (let k = 0; k < 4; k++) drawStar(Math.cos(clock * 6 + k) * 14, -20 + Math.sin(clock * 6 + k) * 14, 3, '#a8ff9a');
      return;
    }
    ctx.globalAlpha = a;
    const c = flash ? '#ffffff' : '#6ae06a';
    ellipse(0, 2, 18, 4, 'rgba(0,0,0,0.25)');
    ctx.fillStyle = '#3a8a3a';
    ctx.fillRect(-8, -14, 5, 14);
    ctx.fillRect(3, -14, 5, 14);
    ellipse(0, -18, 12, 10, c);
    ellipse(0, -34, 16, 13, c);
    ctx.strokeStyle = c;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-6, -45); ctx.lineTo(-10, -56);
    ctx.moveTo(6, -45); ctx.lineTo(10, -56);
    ctx.stroke();
    ellipse(-10, -57, 3, 3, '#ffd23f');
    ellipse(10, -57, 3, 3, '#ffd23f');
    ellipse(f * 3 - 6, -35, 5, 6, '#111111');
    ellipse(f * 3 + 6, -35, 5, 6, '#111111');
    ellipse(f * 3 - 5, -37, 1.5, 1.5, '#ffffff');
    ellipse(f * 3 + 7, -37, 1.5, 1.5, '#ffffff');
    if (e.state === 'spit' && e.t < 26) ellipse(f * 20, -24, 4 + e.t * 0.2, 4 + e.t * 0.2, `rgba(160,255,140,${0.4 + e.t / 60})`);
    ctx.globalAlpha = 1;
  }

  function drawUfo(e, f, clock, flash) {
    const tilt = Math.max(-0.25, Math.min(0.25, (e.vx || 0) * 0.08));
    ctx.save();
    ctx.translate(0, -12);
    ctx.rotate(tilt);
    ellipse(0, -8, 14, 12, 'rgba(180,240,255,0.8)');
    ellipse(0, -6, 6, 6, '#6ae06a');
    eye(0, -7, 2, f);
    ellipse(0, 0, 34, 9, flash ? '#ffffff' : '#a0a8b8');
    ellipse(0, -2, 30, 5, '#c8d0dc');
    for (let k = -2; k <= 2; k++) ellipse(k * 12, 3, 3, 3, Math.floor(clock * 6 + k) % 2 ? '#ffd23f' : '#ff5a5a');
    ctx.restore();
  }

  function drawRobot(e, f, clock, flash) {
    const metal = flash ? '#ffffff' : '#9aa4b0';
    const dark = '#5a6470';
    const rear = e.state === 'rear';
    const dash = e.state === 'dash';
    ellipse(0, 2, 26, 5, 'rgba(0,0,0,0.25)');
    // Wheels (spinning when it dashes) or feet.
    for (const s of [-1, 1]) {
      ellipse(s * 12, -6, 7, 7, dark);
      ctx.strokeStyle = '#c8d0dc';
      ctx.lineWidth = 2;
      const a = dash ? clock * 30 : 0;
      ctx.beginPath();
      ctx.moveTo(s * 12 + Math.cos(a) * 6, -6 + Math.sin(a) * 6);
      ctx.lineTo(s * 12 - Math.cos(a) * 6, -6 - Math.sin(a) * 6);
      ctx.stroke();
    }
    ctx.fillStyle = metal;
    roundRect(-18, -40, 36, 30, 5);
    ctx.fill();
    ctx.fillStyle = dark;
    ctx.fillRect(-10, -32, 20, 10);
    ellipse(-5, -27, 2, 2, Math.floor(clock * 4) % 2 ? '#ff5a5a' : '#5aff7a');
    ellipse(5, -27, 2, 2, '#ffd23f');
    ctx.fillStyle = metal;
    roundRect(-14, -58, 28, 18, 5);
    ctx.fill();
    ctx.fillStyle = '#2a2f3a';
    ctx.fillRect(-10 + f * 2, -54, 20, 8);
    const eyeC = rear || dash ? '#ff3a3a' : '#5ad8ff';
    ellipse(f * 2 - 5, -50, 3, 3, eyeC);
    ellipse(f * 2 + 5, -50, 3, 3, eyeC);
    ctx.strokeStyle = dark;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -58);
    ctx.lineTo(0, -66);
    ctx.stroke();
    ellipse(0, -68, 3, 3, rear ? '#ff3a3a' : '#ffd23f');
    // Arms: boxing gloves, pulled back when it's about to go.
    const gx = rear ? -f * 10 : f * 26;
    ctx.strokeStyle = dark;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(f * 14, -32);
    ctx.lineTo(gx, -30);
    ctx.stroke();
    glove(gx, -30, 0.8 * f, '#e03a3e');
    if (e.state === 'puff') ellipse(0, -76 - (e.t % 20), 5, 4, 'rgba(220,220,220,0.6)');
  }


  function drawSlime(e, f, clock, color, outline, ice, lava) {
    const air = airborne(e) && !e.dead;
    const wob = Math.sin(clock * 7 + e.id) * 0.06;
    const sx = air ? 0.86 : 1 + wob;
    const sy = air ? 1.18 : 1 - wob;
    const body = flashing(e) ? '#ffffff' : color;
    ellipse(0, 2, 22, 5, 'rgba(0,0,0,0.25)');
    if (lava) ellipse(0, -16, 32, 26, `rgba(255,140,40,${0.15 + 0.1 * Math.sin(clock * 5)})`);
    ctx.save();
    ctx.scale(sx, sy);
    ctx.fillStyle = body;
    ctx.beginPath();
    if (ice) {
      // A wobbly ice cube.
      ctx.moveTo(-22, 0);
      ctx.lineTo(-22, -30);
      ctx.quadraticCurveTo(-22, -36, -16, -36);
      ctx.lineTo(16, -36);
      ctx.quadraticCurveTo(22, -36, 22, -30);
      ctx.lineTo(22, 0);
    } else {
      ctx.moveTo(-24, 0);
      ctx.bezierCurveTo(-26, -24, -12, -36, 0, -36);
      ctx.bezierCurveTo(12, -36, 26, -24, 24, 0);
    }
    ctx.closePath();
    ctx.fill();
    FX.volume(ctx, 0, -17, 25, 20);
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2;
    ctx.stroke();
    ellipse(-8, -26, 7, 4, 'rgba(255,255,255,0.45)', -0.5);
    if (lava) {
      ellipse(10, -8, 4, 3, '#ffd23f');
      ellipse(-12, -12, 3, 2, '#ffd23f');
    }
    eye(f * 4 - 7, -20, 5.5, f);
    eye(f * 4 + 7, -20, 5.5, f);
    ctx.strokeStyle = outline;
    ctx.beginPath();
    ctx.arc(f * 4, -11, 5, 0.2, Math.PI - 0.2);
    ctx.stroke();
    ctx.restore();
  }

  function drawBee(e, f, clock) {
    const jitter = e.state === 'aim' ? Math.sin(clock * 80) * 2 : 0;
    ctx.translate(jitter, -14);
    const tilt = e.state === 'dive' ? 0.5 * f : e.state === 'dazed' ? Math.sin(clock * 6) * 0.35 : 0;
    ctx.rotate(tilt);
    const flap = Math.sin(clock * 50) * 0.5;
    ctx.globalAlpha *= 0.75;
    ellipse(-4, -14, 9, 15, '#d6f3ff', -0.6 + flap);
    ellipse(4, -14, 9, 15, '#d6f3ff', 0.6 - flap);
    ctx.globalAlpha /= 0.75;
    const yellow = flashing(e) ? '#ffffff' : '#ffcc1a';
    ellipse(0, 0, 20, 13, yellow);
    ctx.fillStyle = '#222';
    for (const sx of [-8, 0]) ctx.fillRect(sx - f * 4 - 2, -12, 5, 24);
    // Stinger at the back.
    ctx.fillStyle = '#222';
    ctx.beginPath();
    ctx.moveTo(-f * 19, -3);
    ctx.lineTo(-f * 29, 0);
    ctx.lineTo(-f * 19, 3);
    ctx.fill();
    eye(f * 11, -3, 4.5, f);
    // Antennae.
    ctx.strokeStyle = '#222';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(f * 12, -10);
    ctx.quadraticCurveTo(f * 16, -22, f * 22, -20);
    ctx.stroke();
    ellipse(f * 22, -20, 2, 2, '#222');
    if (e.state === 'aim') {
      ctx.font = '20px Bangers, Anton, Impact, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ff5a3a';
      ctx.fillText('!', 0, -30);
    }
  }

  function drawHedgehog(e, f, clock, x) {
    ellipse(0, 2, 24, 5, 'rgba(0,0,0,0.25)');
    const curled = e.state === 'curl' || e.state === 'roll' || (e.state === 'uncurl' && e.t < 20);
    const brown = flashing(e) ? '#ffffff' : '#8a5a34';
    if (curled) {
      const roll = e.state === 'roll' ? x / 20 : (e.state === 'curl' ? e.t * 0.05 * f : 0);
      ctx.save();
      ctx.translate(0, -21);
      ctx.rotate(roll * f);
      ctx.fillStyle = '#4a2f1a';
      for (let k = 0; k < 14; k++) {
        const a = (k / 14) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a - 0.2) * 18, Math.sin(a - 0.2) * 18);
        ctx.lineTo(Math.cos(a) * 30, Math.sin(a) * 30);
        ctx.lineTo(Math.cos(a + 0.2) * 18, Math.sin(a + 0.2) * 18);
        ctx.fill();
      }
      ellipse(0, 0, 21, 21, brown);
      ellipse(-6, -7, 6, 4, 'rgba(255,255,255,0.25)');
      ctx.restore();
      return;
    }
    const step = e.state === 'walk' ? Math.sin(clock * 10 + e.id) * 3 : 0;
    ellipse(-10 + step, -3, 5, 4, '#3a2412');
    ellipse(10 - step, -3, 5, 4, '#3a2412');
    // Spikes along its back.
    ctx.fillStyle = '#4a2f1a';
    for (let k = 0; k < 7; k++) {
      const a = Math.PI + (k / 6) * Math.PI * 0.9 - (f > 0 ? 0.1 : -0.1);
      const bx = Math.cos(a) * 22 - f * 4;
      const by = -14 + Math.sin(a) * 15;
      ctx.beginPath();
      ctx.moveTo(bx - 5, by + 4);
      ctx.lineTo(bx - f * 10 + Math.cos(a) * 8, by + Math.sin(a) * 12);
      ctx.lineTo(bx + 5, by + 4);
      ctx.fill();
    }
    ellipse(-f * 3, -15, 24, 15, brown);
    // Face.
    ellipse(f * 16, -12, 11, 9, flashing(e) ? '#ffffff' : '#e8c59a');
    ellipse(f * 27, -12, 3.5, 3, '#2a1a10');
    eye(f * 15, -16, 3.5, f);
    ellipse(f * 10, -8, 3, 2, 'rgba(255,120,140,0.6)');
  }

  function drawFrog(e, f, clock) {
    const air = airborne(e) && !e.dead;
    ellipse(0, 2, 24, 5, 'rgba(0,0,0,0.25)');
    const green = flashing(e) ? '#ffffff' : '#3fb24a';
    const dark = '#2a7d33';
    if (air) {
      // Legs out behind it.
      ctx.strokeStyle = dark;
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-f * 10, -10);
      ctx.lineTo(-f * 30, 0);
      ctx.moveTo(-f * 4, -10);
      ctx.lineTo(-f * 22, 6);
      ctx.stroke();
    } else {
      ellipse(-f * 14, -6, 12, 7, dark);
      ellipse(f * 12, -2, 7, 4, dark);
    }
    const sy = air ? 0.9 : 1 + Math.sin(clock * 4 + e.id) * 0.03;
    ctx.save();
    ctx.scale(1, sy);
    ellipse(0, -16, 25, 17, green);
    ellipse(f * 4, -10, 16, 9, '#c8f0b0');
    // Eyes on top.
    ellipse(f * 4 - 8, -32, 8, 8, green);
    ellipse(f * 4 + 10, -32, 8, 8, green);
    eye(f * 4 - 8, -33, 5.5, f);
    eye(f * 4 + 10, -33, 5.5, f);
    if (e.state === 'spit' && e.t < 24) {
      ellipse(f * 18, -18, 8, 6 * clamp01(e.t / 10), '#c9405a');
    } else {
      ctx.strokeStyle = '#1f5f22';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(f * 4, -20);
      ctx.quadraticCurveTo(f * 14, -14, f * 23, -20);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Bats, snowbirds and imps: flyers like the bee, different wings. */
  function drawWinged(e, f, clock, kind, flash) {
    const jitter = e.state === 'aim' ? Math.sin(clock * 80) * 2 : 0;
    ctx.translate(jitter, -14);
    if (e.state === 'dive') ctx.rotate(0.5 * f);
    else if (e.state === 'dazed') ctx.rotate(Math.sin(clock * 6) * 0.35);
    const flap = Math.sin(clock * (kind === 'bat' ? 30 : 22));
    const body = flash ? '#ffffff' : kind === 'bat' ? '#4a3560' : kind === 'snowbird' ? '#eaf4ff' : '#d8352a';
    const wing = kind === 'bat' ? '#352448' : kind === 'snowbird' ? '#9cc8ee' : '#8a1a14';
    ctx.fillStyle = wing;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(s * 6, -4);
      if (kind === 'bat' || kind === 'imp') {
        ctx.lineTo(s * 30, -14 - flap * 14);
        ctx.lineTo(s * 24, -2 - flap * 6);
        ctx.lineTo(s * 18, 2 - flap * 4);
        ctx.lineTo(s * 12, 0);
      } else {
        ctx.quadraticCurveTo(s * 26, -18 - flap * 14, s * 30, -4 - flap * 10);
        ctx.quadraticCurveTo(s * 18, 2, s * 6, 4);
      }
      ctx.fill();
    }
    ellipse(0, 0, 15, 13, body);
    if (kind === 'bat') {
      ctx.fillStyle = body;
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(s * 4, -10);
        ctx.lineTo(s * 9, -22);
        ctx.lineTo(s * 12, -8);
        ctx.fill();
      }
      ellipse(f * 5 - 3, -2, 3, 3, '#ff4a4a');
      ellipse(f * 5 + 4, -2, 3, 3, '#ff4a4a');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(f * 4 - 3, 5, 2, 4);
      ctx.fillRect(f * 4 + 2, 5, 2, 4);
    } else if (kind === 'snowbird') {
      ellipse(f * 4, 4, 9, 7, '#ffffff');
      ctx.fillStyle = '#ff9a2a';
      ctx.beginPath();
      ctx.moveTo(f * 13, -3);
      ctx.lineTo(f * 22, 0);
      ctx.lineTo(f * 13, 3);
      ctx.fill();
      eye(f * 7, -5, 3.5, f);
      ctx.fillStyle = '#3a6ea8';
      ctx.fillRect(-10, -14, 20, 4);
    } else {
      // An imp: horns, a pointy tail and a mischievous grin.
      ctx.fillStyle = '#ffd23f';
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(s * 5, -10);
        ctx.lineTo(s * 9, -22);
        ctx.lineTo(s * 11, -9);
        ctx.fill();
      }
      ctx.strokeStyle = body;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-f * 12, 6);
      ctx.quadraticCurveTo(-f * 26, 14 + Math.sin(clock * 6) * 4, -f * 30, 4);
      ctx.stroke();
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.moveTo(-f * 30, 0);
      ctx.lineTo(-f * 36, 4);
      ctx.lineTo(-f * 28, 8);
      ctx.fill();
      eye(f * 5 - 3, -3, 3.5, f);
      eye(f * 5 + 5, -3, 3.5, f);
      ctx.strokeStyle = '#3a0a08';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(f * 4, 3, 5, 0.2, Math.PI - 0.2);
      ctx.stroke();
      ellipse(0, 0, 20, 18, `rgba(255,140,40,${0.12 + 0.08 * Math.sin(clock * 8)})`);
    }
    if (e.state === 'aim') {
      ctx.font = '20px Bangers, Anton, Impact, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ff5a3a';
      ctx.fillText('!', 0, -26);
    }
  }

  function curledUp(e) {
    return e.state === 'curl' || e.state === 'roll' || (e.state === 'uncurl' && e.t < 20);
  }

  function drawSnail(e, f, clock, x, flash) {
    ellipse(0, 2, 26, 5, 'rgba(0,0,0,0.25)');
    const shell = (cx, cy, r, spin) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(spin);
      ellipse(0, 0, r, r, flash ? '#ffffff' : '#c9772c');
      ctx.strokeStyle = '#7a3e12';
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let a = 0; a < Math.PI * 4; a += 0.2) {
        const rr = r * (1 - a / (Math.PI * 4.4));
        ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.stroke();
      ctx.restore();
    };
    if (curledUp(e)) {
      shell(0, -20, 20, e.state === 'roll' ? (x / 20) * f : 0);
      return;
    }
    const creep = Math.sin(clock * 6 + e.id) * 2;
    ctx.fillStyle = flash ? '#ffffff' : '#c8d26a';
    ctx.beginPath();
    ctx.moveTo(-f * 26, 0);
    ctx.quadraticCurveTo(0, -6 + creep, f * 26, -4);
    ctx.quadraticCurveTo(f * 32, -20, f * 22, -24);
    ctx.lineTo(f * 18, -6);
    ctx.lineTo(-f * 26, 0);
    ctx.fill();
    // Eye stalks.
    ctx.strokeStyle = '#a8b250';
    ctx.lineWidth = 3;
    for (const k of [0, 8]) {
      ctx.beginPath();
      ctx.moveTo(f * (22 + k * 0.3), -22);
      ctx.lineTo(f * (24 + k), -36 + Math.sin(clock * 4 + k) * 2);
      ctx.stroke();
      eye(f * (24 + k), -37 + Math.sin(clock * 4 + k) * 2, 3.5, f);
    }
    shell(-f * 4, -20, 17, 0);
  }

  function drawPenguin(e, f, clock, flash) {
    const black = flash ? '#ffffff' : '#1f2430';
    if (curledUp(e)) {
      // On its belly, sliding.
      ellipse(0, 2, 30, 5, 'rgba(0,0,0,0.25)');
      ellipse(0, -12, 30, 13, black);
      ellipse(0, -9, 24, 9, '#ffffff');
      ellipse(f * 26, -16, 9, 9, black);
      eye(f * 28, -18, 3, f);
      ctx.fillStyle = '#ff9a2a';
      ctx.beginPath();
      ctx.moveTo(f * 34, -16);
      ctx.lineTo(f * 42, -14);
      ctx.lineTo(f * 34, -12);
      ctx.fill();
      if (e.state === 'roll') for (let k = 0; k < 3; k++) ellipse(-f * (34 + k * 10), -2, 4 - k, 3 - k * 0.6, 'rgba(255,255,255,0.7)');
      return;
    }
    const waddle = e.state === 'walk' ? Math.sin(clock * 10 + e.id) * 0.12 : 0;
    ellipse(0, 2, 22, 5, 'rgba(0,0,0,0.25)');
    ctx.save();
    ctx.rotate(waddle);
    ellipse(-8, -2, 7, 4, '#ff9a2a');
    ellipse(8, -2, 7, 4, '#ff9a2a');
    ellipse(0, -22, 20, 22, black);
    ellipse(f * 3, -19, 14, 17, '#ffffff');
    ellipse(-f * 16, -22, 5, 14, black, -f * 0.3);
    eye(f * 6, -34, 4, f);
    ctx.fillStyle = '#ff9a2a';
    ctx.beginPath();
    ctx.moveTo(f * 12, -31);
    ctx.lineTo(f * 22, -28);
    ctx.lineTo(f * 12, -26);
    ctx.fill();
    ctx.restore();
  }

  function drawCrab(e, f, clock, flash) {
    const red = flash ? '#ffffff' : '#e0472c';
    const up = curledUp(e);
    ellipse(0, 2, 28, 5, 'rgba(0,0,0,0.25)');
    const scuttle = e.state === 'walk' || e.state === 'roll' ? Math.sin(clock * (e.state === 'roll' ? 30 : 14)) * 3 : 0;
    ctx.strokeStyle = '#a82a18';
    ctx.lineWidth = 3;
    for (let k = -2; k <= 2; k++) {
      if (!k) continue;
      ctx.beginPath();
      ctx.moveTo(k * 6, -8);
      ctx.lineTo(k * 12 + (k % 2 ? scuttle : -scuttle), 0);
      ctx.stroke();
    }
    ellipse(0, -14, 26, 13, red);
    // Claws: up and snapping when it's guarding.
    for (const s of [-1, 1]) {
      const cx = s * 30;
      const cy = up ? -40 : -22;
      ctx.strokeStyle = red;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(s * 18, -16);
      ctx.lineTo(cx, cy + 8);
      ctx.stroke();
      const snap = up ? Math.abs(Math.sin(clock * 12)) * 0.5 : 0.2;
      ctx.fillStyle = red;
      ctx.beginPath();
      ctx.arc(cx, cy, 9, -Math.PI / 2 - snap, Math.PI * 1.5 - 0.6 + snap);
      ctx.lineTo(cx, cy);
      ctx.fill();
    }
    ctx.strokeStyle = red;
    ctx.lineWidth = 2;
    for (const k of [-6, 6]) {
      ctx.beginPath();
      ctx.moveTo(k, -24);
      ctx.lineTo(k, -32);
      ctx.stroke();
      eye(k, -34, 3.5, f);
    }
  }

  function drawMushroom(e, f, clock, flash) {
    const puff = e.state === 'spit' && e.t < 24 ? Math.sin((e.t / 24) * Math.PI) : 0;
    ellipse(0, 2, 20, 5, 'rgba(0,0,0,0.25)');
    ctx.fillStyle = flash ? '#ffffff' : '#f0e2c4';
    ctx.fillRect(-10, -24, 20, 24);
    eye(f * 2 - 5, -14, 3.5, f);
    eye(f * 2 + 5, -14, 3.5, f);
    ctx.save();
    ctx.translate(0, -24);
    ctx.scale(1 + puff * 0.15, 1 - puff * 0.1);
    ctx.fillStyle = flash ? '#ffffff' : '#7a3ac8';
    ctx.beginPath();
    ctx.ellipse(0, 0, 26, 18, 0, Math.PI, 0);
    ctx.fill();
    for (const [sx, sy, r] of [[-12, -8, 4], [4, -13, 5], [15, -5, 3], [-3, -4, 3]]) ellipse(sx, sy, r, r, '#f6eaff');
    ctx.restore();
  }

  function drawSnowman(e, f, clock, flash) {
    const white = flash ? '#ffffff' : '#f4f8fc';
    ellipse(0, 2, 24, 5, 'rgba(0,0,0,0.2)');
    ellipse(0, -14, 22, 16, white);
    ellipse(0, -38, 16, 13, white);
    ellipse(0, -56, 12, 11, white);
    ctx.fillStyle = '#1f2430';
    ctx.fillRect(-11, -70, 22, 4);
    ctx.fillRect(-7, -86, 14, 16);
    ellipse(f * 3 - 4, -58, 2, 2, '#1f2430');
    ellipse(f * 3 + 4, -58, 2, 2, '#1f2430');
    ctx.fillStyle = '#ff8a1f';
    ctx.beginPath();
    ctx.moveTo(f * 8, -56);
    ctx.lineTo(f * 20, -54);
    ctx.lineTo(f * 8, -52);
    ctx.fill();
    for (const y of [-42, -34]) ellipse(f * 2, y, 2, 2, '#1f2430');
    // Stick arms: the front one winds up to throw.
    const wind = e.state === 'spit' && e.t < 18 ? -0.9 : 0.3;
    ctx.strokeStyle = '#6a4424';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-f * 14, -40);
    ctx.lineTo(-f * 32, -50);
    ctx.moveTo(f * 14, -40);
    ctx.lineTo(f * 14 + Math.cos(wind) * f * 20, -40 + Math.sin(wind) * 20);
    ctx.stroke();
    if (e.state === 'spit' && e.t < 18) ellipse(f * 14 + Math.cos(wind) * f * 22, -40 + Math.sin(wind) * 22, 6, 6, '#ffffff');
  }

  function drawLizard(e, f, clock, flash) {
    const body = flash ? '#ffffff' : '#e8701c';
    const air = airborne(e) && !e.dead;
    ellipse(0, 2, 26, 5, 'rgba(0,0,0,0.25)');
    ctx.strokeStyle = body;
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-f * 16, -10);
    ctx.quadraticCurveTo(-f * 36, -6 + Math.sin(clock * 5) * 4, -f * 44, -16);
    ctx.stroke();
    const step = e.state === 'idle' && !air ? 0 : Math.sin(clock * 12) * 4;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(-f * 10, -8);
    ctx.lineTo(-f * 14 + step, 0);
    ctx.moveTo(f * 10, -8);
    ctx.lineTo(f * 14 - step, 0);
    ctx.stroke();
    ellipse(0, -14, 22, 10, body);
    ctx.fillStyle = '#ffcf4a';
    for (let k = -2; k <= 2; k++) {
      ctx.beginPath();
      ctx.moveTo(k * 7 - 3, -22);
      ctx.lineTo(k * 7, -30);
      ctx.lineTo(k * 7 + 3, -22);
      ctx.fill();
    }
    ellipse(f * 22, -18, 12, 9, body);
    eye(f * 22, -22, 4, f);
    if (e.state === 'spit' && e.t < 24) {
      ellipse(f * 32, -16, 6, 4 * clamp01(e.t / 8), '#7a1a0a');
      ellipse(f * 38, -16, 5 + Math.sin(clock * 30) * 2, 4, 'rgba(255,170,40,0.8)');
    }
  }

  /** A leg, or a pair of trunks: a rounded block, lit from the top left. */
  function block(x, y, w, h, color, r = 8) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
    const g = ctx.createLinearGradient(x, y, x + w, y + h * 0.35);
    g.addColorStop(0, 'rgba(255,240,205,0.32)');
    g.addColorStop(0.4, 'rgba(255,240,205,0)');
    g.addColorStop(0.6, 'rgba(26,22,74,0)');
    g.addColorStop(1, 'rgba(26,22,74,0.38)');
    ctx.fillStyle = g;
    ctx.fill();
    ink(2);
  }

  function drawRhino(e, f, clock) {
    const angryRed = e.angry ? 0.3 + 0.1 * Math.sin(clock * 8) : 0;
    const skinBase = e.angry ? mix('#8d939c', '#d0453a', angryRed) : '#8d939c';
    const skin = flashing(e) ? '#ffffff' : skinBase;
    const dark = '#5f646c';
    const st = e.state;
    ellipse(0, 4, 80, 12, 'rgba(0,0,0,0.3)');
    if (st === 'dead') {
      // Flat on his back, seeing stars.
      ctx.save();
      ctx.rotate(-f * Math.PI / 2 * clamp01(e.t / 20));
      drawRhinoBody(e, f, clock, skin, dark, 'idle');
      ctx.restore();
      for (let k = 0; k < 3; k++) {
        const a = clock * 3 + (k * Math.PI * 2) / 3;
        drawStar(-f * 110 + Math.cos(a) * 30, -40 + Math.sin(a) * 10, 8, '#ffd23f');
      }
      return;
    }
    ctx.save();
    if (st === 'dizzy') ctx.rotate(Math.sin(clock * 5) * 0.08);
    drawRhinoBody(e, f, clock, skin, dark, st);
    ctx.restore();
    if (st === 'dizzy') {
      for (let k = 0; k < 4; k++) {
        const a = clock * 4 + (k * Math.PI) / 2;
        drawStar(f * 30 + Math.cos(a) * 45, -175 + Math.sin(a) * 12, 9, '#ffd23f');
      }
    }
    if (e.angry && Math.sin(clock * 6) > 0.3) {
      ellipse(f * 105 + Math.sin(clock * 9) * 4, -110, 8, 6, 'rgba(255,255,255,0.6)');
    }
  }

  function drawStar(x, y, r, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + (k * Math.PI) / 5;
      const rr = k % 2 ? r * 0.45 : r;
      ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.fill();
  }

  function drawRhinoBody(e, f, clock, skin, dark, st) {
    const lean = st === 'charge' ? 0.35 : st === 'windup' ? 0.18 : 0;
    const air = st === 'stomp' && airborne(e);
    const run = st === 'charge' || st === 'idle' ? Math.sin(clock * (st === 'charge' ? 22 : 8)) : 0;
    // Legs.
    const legL = air ? -18 : run * 14;
    const legR = air ? -18 : -run * 14;
    block(-36 + legL * 0.5 * f, -48 + (air ? 14 : 0), 28, 48 + (air ? -14 : 0), dark);
    block(8 + legR * 0.5 * f, -48 + (air ? 14 : 0), 28, 48 + (air ? -14 : 0), skin);
    ellipse(-22 + legL * 0.5 * f, -2 + (air ? -10 : 0), 18, 7, '#4a4e55');
    ellipse(22 + legR * 0.5 * f, -2 + (air ? -10 : 0), 18, 7, '#4a4e55');
    ctx.save();
    ctx.translate(0, -50);
    ctx.rotate(lean * f);
    // Trunks and belt.
    block(-46, -16, 92, 34, '#c9262c', 5);
    block(-48, -22, 96, 10, '#ffd23f', 3);
    ellipse(f * 6, -17, 12, 9, '#ffe680');
    // Big round body.
    ellipse(0, -52, 54, 46, skin);
    ellipse(f * 10, -44, 34, 30, mix('#b9bec5', '#ffffff', 0.1));
    // Back arm and glove.
    const throwing = st === 'throw' && e.t % 30 < 22;
    const punch = st === 'windup' ? (Math.floor(e.t / 8) % 2) : 0;
    const backG = throwing ? { x: -f * 10, y: -128 } : st === 'charge' ? { x: f * 50, y: -46 } : { x: -f * 32 + f * punch * 18, y: -62 + punch * 50 };
    ctx.beginPath();
    ctx.moveTo(-f * 26, -72);
    ctx.lineTo(backG.x, backG.y);
    armStroke(dark, 16);
    glove(backG.x, backG.y, 1.8 * f, '#9e1e24');
    // Head.
    const hx = f * 46;
    const hy = -100;
    ellipse(hx - f * 26, hy - 26, 9, 13, skin, -0.3 * f);
    ellipse(hx, hy, 40, 30, skin);
    ellipse(hx + f * 30, hy + 8, 26, 20, skin);
    // Horns.
    ctx.fillStyle = '#efe6d2';
    ctx.beginPath();
    ctx.moveTo(hx + f * 36, hy - 4);
    ctx.quadraticCurveTo(hx + f * 66, hy - 30, hx + f * 58, hy - 56);
    ctx.lineTo(hx + f * 52, hy - 8);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(hx + f * 14, hy - 22);
    ctx.lineTo(hx + f * 26, hy - 44);
    ctx.lineTo(hx + f * 28, hy - 20);
    ctx.fill();
    ellipse(hx + f * 46, hy + 12, 3.5, 2.5, '#3a3d42');
    // Eye: cross when dizzy, angry brow when angry.
    if (st === 'dizzy') {
      ctx.strokeStyle = '#222';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(hx + f * 4 - 5, hy - 12);
      ctx.lineTo(hx + f * 4 + 5, hy - 2);
      ctx.moveTo(hx + f * 4 + 5, hy - 12);
      ctx.lineTo(hx + f * 4 - 5, hy - 2);
      ctx.stroke();
    } else {
      eye(hx + f * 4, hy - 8, 7, f);
      ctx.strokeStyle = '#2a2c30';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(hx - f * 6, hy - (e.angry || st === 'charge' || st === 'windup' ? 22 : 18));
      ctx.lineTo(hx + f * 14, hy - 14);
      ctx.stroke();
    }
    // Front arm and glove.
    const frontG = throwing ? { x: f * 20, y: -132 } : st === 'charge' ? { x: f * 70, y: -60 } : { x: f * 46 - f * punch * 10, y: -40 - punch * 6 + (1 - punch) * 0 };
    ctx.beginPath();
    ctx.moveTo(f * 20, -70);
    ctx.lineTo(frontG.x, frontG.y);
    armStroke(skin, 18);
    glove(frontG.x, frontG.y, 2 * f, '#e03a3e');
    if (throwing) drawBoulder(f * 5, -160, 26, e.t * 0.1, 'boulder');
    ctx.restore();
  }

  // ---- The other bosses ------------------------------------------------------------

  function drawOwl(e, f, clock, flash) {
    const st = e.state;
    const brown = flash ? '#ffffff' : e.angry ? mix('#7a5232', '#c23a2a', 0.3 + 0.1 * Math.sin(clock * 8)) : '#7a5232';
    const grounded = st === 'dizzy' || st === 'dead';
    if (grounded) ellipse(0, 4, 70, 10, 'rgba(0,0,0,0.3)');
    else {
      // Its shadow on the ground far below.
      ellipse(0, A.GROUND_Y - e.y + 4, 50, 8, `rgba(0,0,0,${0.25 * clamp01(1 - (A.GROUND_Y - e.y) / 400)})`);
    }
    ctx.save();
    if (st === 'dead') ctx.rotate(-f * Math.PI / 2 * clamp01(e.t / 20));
    if (st === 'dizzy') ctx.rotate(Math.sin(clock * 5) * 0.1);
    const diving = st === 'swoop' && e.t >= 50;
    const flap = grounded ? 0.2 : diving ? -1 : Math.sin(clock * 10);
    // Wings, with boxing gloves on the tips.
    for (const s of [-1, 1]) {
      ctx.fillStyle = mix('#7a5232', '#3a2416', 0.4);
      ctx.beginPath();
      ctx.moveTo(s * 30, -80);
      const tipX = s * (diving ? 40 : 95);
      const tipY = diving ? -150 : -90 - flap * 50;
      ctx.quadraticCurveTo(s * 70, -120 - flap * 20, tipX, tipY);
      ctx.quadraticCurveTo(s * 60, -50, s * 30, -40);
      ctx.fill();
      glove(tipX, tipY, 1.5 * s, s === f ? '#e03a3e' : '#9e1e24');
    }
    // Body and face.
    ellipse(0, -60, 50, 58, brown);
    ellipse(0, -48, 34, 40, '#e8d2a8');
    for (let k = 0; k < 4; k++) for (let j = -1; j <= 1; j++) {
      ctx.strokeStyle = '#b89870';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(j * 14, -62 + k * 14, 5, 0.2, Math.PI - 0.2);
      ctx.stroke();
    }
    ellipse(0, -100, 46, 32, brown);
    // Ear tufts.
    ctx.fillStyle = brown;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(s * 20, -124);
      ctx.lineTo(s * 44, -150);
      ctx.lineTo(s * 40, -116);
      ctx.fill();
    }
    ellipse(f * 6 - 17, -102, 17, 17, '#f6ead0');
    ellipse(f * 6 + 17, -102, 17, 17, '#f6ead0');
    if (st === 'dizzy') {
      ctx.strokeStyle = '#222';
      ctx.lineWidth = 3;
      for (const cx of [f * 6 - 17, f * 6 + 17]) {
        ctx.beginPath();
        ctx.moveTo(cx - 6, -108);
        ctx.lineTo(cx + 6, -96);
        ctx.moveTo(cx + 6, -108);
        ctx.lineTo(cx - 6, -96);
        ctx.stroke();
      }
    } else {
      ellipse(f * 6 - 17 + f * 4, -102, 10, 10, '#ffb81a');
      ellipse(f * 6 + 17 + f * 4, -102, 10, 10, '#ffb81a');
      ellipse(f * 6 - 17 + f * 5, -102, 5, 6, '#111');
      ellipse(f * 6 + 17 + f * 5, -102, 5, 6, '#111');
      ctx.strokeStyle = '#3a2416';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(f * 6 - 34, -124 + (e.angry ? 0 : 4));
      ctx.lineTo(f * 6 - 4, -116);
      ctx.moveTo(f * 6 + 34, -124 + (e.angry ? 0 : 4));
      ctx.lineTo(f * 6 + 4, -116);
      ctx.stroke();
    }
    ctx.fillStyle = '#e8a01a';
    ctx.beginPath();
    ctx.moveTo(f * 6 - 6, -92);
    ctx.lineTo(f * 6 + 6, -92);
    ctx.lineTo(f * 6 + f * 4, -78);
    ctx.fill();
    // A cape: he's a count.
    ctx.fillStyle = '#5a1020';
    ctx.fillRect(-36, -76, 72, 8);
    // Talons.
    ctx.strokeStyle = '#e8a01a';
    ctx.lineWidth = 4;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(s * 16, -6);
      ctx.lineTo(s * 16, 0);
      ctx.moveTo(s * 10, 0);
      ctx.lineTo(s * 22, 0);
      ctx.stroke();
    }
    ctx.restore();
    if (st === 'dizzy' || st === 'dead') {
      for (let k = 0; k < 4; k++) {
        const a = clock * 4 + (k * Math.PI) / 2;
        drawStar((st === 'dead' ? -f * 100 : 0) + Math.cos(a) * 45, (st === 'dead' ? -40 : -150) + Math.sin(a) * 12, 9, '#ffd23f');
      }
    }
  }

  /** Frostbite the yeti and the Silverback: big, upright, gloved up. */
  // The big bosses, drawn the same way with their own colours (and their own
  // ears, tusks, icing or antenna). Furry ones have a bumpy edge.
  const BRUTE_LOOK = {
    yeti: { fur: '#eef4fb', dark: '#b8c8da', face: '#7aa8d8', glove: '#2f76e8', gloveB: '#1a4396', trunks: '#2463cc', line: '#8aa4c0', light: '#dfe9f4', foot: '#c8d6e6', furry: true },
    gorilla: { fur: '#3a3a40', dark: '#24242a', face: '#6a5a52', glove: '#f0b429', gloveB: '#a87a10', trunks: '#1a1a1a', line: '#18181c', light: '#4a4a52', foot: '#18181c', furry: true },
    kangaroo: { fur: '#c68642', dark: '#9a6230', face: '#e0b07a', glove: '#e03a3e', gloveB: '#9a1c20', trunks: '#2463cc', line: '#7a4a1e', light: '#e8c08a', foot: '#7a4a1e' },
    walrus: { fur: '#8a6248', dark: '#6a4632', face: '#b08a70', glove: '#2f76e8', gloveB: '#1a4396', trunks: '#e03a3e', line: '#4a3020', light: '#a07a60', foot: '#5a3a28' },
    gingerbread: { fur: '#c2783a', dark: '#9a5a26', face: '#c2783a', glove: '#ffffff', gloveB: '#e0e0e0', trunks: '#3bd16f', line: '#7a4218', light: '#d08a4a', foot: '#7a4218' },
    robo: { fur: '#9aa4b0', dark: '#6a7480', face: '#2a2f3a', glove: '#e03a3e', gloveB: '#9a1c20', trunks: '#2a2f3a', line: '#4a5260', light: '#c8d0dc', foot: '#4a5260' },
  };

  function drawBrute(e, f, clock, flash, kind) {
    const yeti = kind === 'yeti';
    const LK = BRUTE_LOOK[kind];
    const angry = e.angry ? 0.3 + 0.1 * Math.sin(clock * 8) : 0;
    const furBase = LK.fur;
    const fur = flash ? '#ffffff' : e.angry ? mix(furBase, '#d0453a', angry) : furBase;
    const dark = LK.dark;
    const face = LK.face;
    const gloveC = LK.glove;
    const gloveB = LK.gloveB;
    const st = e.state;
    ellipse(0, 4, 82, 12, 'rgba(0,0,0,0.3)');
    ctx.save();
    if (st === 'dead') ctx.rotate(-f * Math.PI / 2 * clamp01(e.t / 20));
    if (st === 'dizzy') ctx.rotate(Math.sin(clock * 5) * 0.08);
    const air = (st === 'stomp' || st === 'leap') && airborne(e);
    const run = st === 'charge' || st === 'idle' ? Math.sin(clock * (st === 'charge' ? 22 : 8)) : 0;
    const legY = air ? -10 : 0;
    if (kind === 'kangaroo') {
      // The tail, out behind.
      ctx.strokeStyle = dark;
      ctx.lineWidth = 16;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-f * 30, -40);
      ctx.quadraticCurveTo(-f * 80, -20, -f * 100, -4 + legY);
      ctx.stroke();
    }
    block(-40 + run * 7 * f, -52 + legY, 30, 52, dark);
    block(10 - run * 7 * f, -52 + legY, 30, 52, fur);
    ellipse(-25 + run * 7 * f, -2 + legY, 20, 8, dark);
    ellipse(25 - run * 7 * f, -2 + legY, kind === 'kangaroo' ? 30 : 20, 8, LK.foot);
    ctx.save();
    ctx.translate(0, -54);
    ctx.rotate((st === 'charge' ? 0.35 : st === 'windup' ? 0.18 : 0) * f);
    // Trunks.
    block(-48, -16, 96, 34, LK.trunks, 5);
    block(-50, -22, 100, 10, '#ffd23f', 3);
    // Furry body (bumpy edge).
    ctx.fillStyle = fur;
    ctx.strokeStyle = LK.line;
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let k = 0; k <= 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const r = 56 + (LK.furry && k % 2 ? 5 : 0) + (kind === 'walrus' ? 8 : 0);
      ctx.lineTo(Math.cos(a) * r, -56 + Math.sin(a) * r * 0.9);
    }
    ctx.fill();
    ink(5);
    ctx.strokeStyle = LK.line;
    ctx.lineWidth = 2;
    ctx.stroke();
    FX.volume(ctx, 0, -56, 58, 52);
    if (kind === 'gorilla') ellipse(-f * 10, -66, 40, 30, '#9a9aa4'); // the silver back
    ellipse(f * 12, -48, 30, 28, LK.light);
    if (kind === 'gingerbread') {
      // Gumdrop buttons and icing.
      ['#ff3b5c', '#3bd16f', '#5a8cff'].forEach((c, k) => ellipse(f * 10, -82 + k * 22, 7, 6, c));
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 4;
      ctx.beginPath();
      for (let k = -3; k <= 3; k++) ctx.lineTo(k * 14, -8 + (k % 2 ? 6 : 0));
      ctx.stroke();
    }
    if (kind === 'robo') {
      ctx.fillStyle = '#2a2f3a';
      ctx.fillRect(f * 2 - 18, -76, 36, 24);
      for (let k = 0; k < 3; k++) ellipse(f * 2 - 10 + k * 10, -64, 3, 3, Math.floor(clock * 5 + k) % 3 ? '#5ad8ff' : '#ff5a5a');
    }
    // Arms and gloves.
    const beat = st === 'beat' ? Math.floor(e.t / 6) % 2 : -1;
    const holding = st === 'roll' && e.t < 30;
    const throwing = st === 'throw' && e.t % 30 < 22;
    const armsUp = holding || throwing || (st === 'leap' && air);
    const backG = armsUp ? { x: -f * 20, y: -150 } : beat === 0 ? { x: f * 14, y: -66 } : st === 'charge' ? { x: f * 50, y: -50 } : { x: -f * 38, y: -60 };
    const frontG = armsUp ? { x: f * 24, y: -152 } : beat === 1 ? { x: f * 20, y: -60 } : st === 'charge' ? { x: f * 74, y: -64 } : { x: f * 50, y: -42 };
    ctx.beginPath();
    ctx.moveTo(-f * 28, -76);
    ctx.lineTo(backG.x, backG.y);
    armStroke(dark, 18);
    glove(backG.x, backG.y, 1.9 * f, gloveB);
    // Head.
    const hx = f * 30;
    const hy = -112;
    if (kind === 'kangaroo') {
      // Tall ears.
      for (const s of [-1, 1]) {
        ellipse(hx + s * 14 - f * 6, hy - 44, 9, 24, fur, s * 0.25);
        ellipse(hx + s * 14 - f * 6, hy - 42, 4, 16, '#e8a0a0', s * 0.25);
      }
    }
    if (kind === 'robo') {
      ctx.strokeStyle = LK.line;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(hx, hy - 30);
      ctx.lineTo(hx, hy - 58);
      ctx.stroke();
      ellipse(hx, hy - 60, 6, 6, Math.floor(clock * 3) % 2 ? '#ff5a5a' : '#ffd23f');
    }
    ctx.fillStyle = fur;
    ctx.beginPath();
    if (kind === 'robo') {
      ctx.rect(hx - 34, hy - 30, 68, 58);
    } else {
      for (let k = 0; k <= 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const r = 36 + (LK.furry && k % 2 ? 4 : 0);
        ctx.lineTo(hx + Math.cos(a) * r, hy + Math.sin(a) * r * 0.85);
      }
    }
    ctx.fill();
    ink(5);
    ctx.strokeStyle = LK.line;
    ctx.lineWidth = 2;
    ctx.stroke();
    FX.volume(ctx, hx, hy, 38, 33);
    if (kind === 'kangaroo') ellipse(hx + f * 26, hy + 8, 20, 14, face); // a long snout
    else if (kind === 'robo') { ctx.fillStyle = face; ctx.fillRect(hx - 26 + f * 4, hy - 14, 52, 22); }
    else if (kind !== 'gingerbread') ellipse(hx + f * 12, hy + 6, 24, 20, face);
    if (kind === 'walrus') {
      // Whiskery muzzle and tusks.
      ellipse(hx + f * 10, hy + 14, 14, 11, '#c8a088');
      ellipse(hx + f * 28, hy + 14, 14, 11, '#c8a088');
      ctx.fillStyle = '#fff8e8';
      for (const k of [10, 28]) {
        ctx.beginPath();
        ctx.moveTo(hx + f * k - 4, hy + 20);
        ctx.lineTo(hx + f * k + 4, hy + 20);
        ctx.lineTo(hx + f * k, hy + 52);
        ctx.fill();
      }
    }
    if (kind === 'gingerbread') {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(hx + f * 8, hy + 8, 14, 0.2, Math.PI - 0.2);
      ctx.stroke();
      ellipse(hx + f * 20, hy + 2, 5, 4, '#ff8aa8');
    }
    if (kind === 'robo') {
      // A visor: the eyes glow through it.
    } else if (!LK.furry) {
      // (No extra face features for the smooth ones.)
    } else if (yeti) {
      ctx.fillStyle = '#9aa8b8';
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(hx + s * 22, hy - 22);
        ctx.quadraticCurveTo(hx + s * 44, hy - 40, hx + s * 34, hy - 56);
        ctx.lineTo(hx + s * 30, hy - 26);
        ctx.fill();
      }
    } else {
      ellipse(hx + f * 22, hy + 12, 14, 10, '#7a6a62');
      ellipse(hx + f * 18, hy + 10, 2.5, 2, '#222');
      ellipse(hx + f * 26, hy + 10, 2.5, 2, '#222');
    }
    if (kind === 'robo' && st !== 'dizzy') {
      const glow = e.angry || st === 'charge' ? '#ff3a3a' : '#5ad8ff';
      ellipse(hx + f * 2 - 10, hy - 4, 7, 5, glow);
      ellipse(hx + f * 2 + 12, hy - 4, 7, 5, glow);
    } else if (st === 'dizzy') {
      ctx.strokeStyle = '#222';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(hx + f * 8 - 5, hy - 6);
      ctx.lineTo(hx + f * 8 + 5, hy + 4);
      ctx.moveTo(hx + f * 8 + 5, hy - 6);
      ctx.lineTo(hx + f * 8 - 5, hy + 4);
      ctx.stroke();
    } else if (kind !== 'robo') {
      eye(hx + f * 8, hy - 2, 6, f);
      ctx.strokeStyle = '#1a1a1a';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(hx - f * 2, hy - (e.angry || st === 'charge' ? 14 : 10));
      ctx.lineTo(hx + f * 16, hy - 8);
      ctx.stroke();
    }
    // Mouth: a roar when beating his chest.
    if (st === 'beat' || st === 'roar') ellipse(hx + f * 16, hy + 16, 9, 7, '#5a1a1a');
    ctx.beginPath();
    ctx.moveTo(f * 22, -74);
    ctx.lineTo(frontG.x, frontG.y);
    armStroke(fur, 20);
    glove(frontG.x, frontG.y, 2 * f, gloveC);
    if (holding) {
      const roll = A.BOSSES[kind].roll || 'snowroll';
      if (roll === 'beachball') { ellipse(f * 2, -182, 34, 34, '#e03a3e'); ellipse(f * 2, -182, 34, 12, '#ffffff'); ellipse(f * 2, -182, 12, 34, '#2f76e8'); }
      else if (roll === 'plasma') { ellipse(f * 2, -182, 34, 34, 'rgba(160,120,255,0.4)'); ellipse(f * 2, -182, 22, 22, '#b090ff'); }
      else { ellipse(f * 2, -182, 34, 34, '#ffffff'); ellipse(f * 2 - 10, -192, 10, 7, '#e0ecf8'); }
    }
    if (throwing) drawBoulder(f * 2, -172, 24, e.t * 0.1, A.BOSSES[kind].rock || (kind === 'gorilla' ? 'lavarock' : 'boulder'));
    ctx.restore();
    ctx.restore();
    if (st === 'dizzy' || st === 'dead') {
      for (let k = 0; k < 4; k++) {
        const a = clock * 4 + (k * Math.PI) / 2;
        drawStar((st === 'dead' ? -f * 110 : f * 30) + Math.cos(a) * 45, (st === 'dead' ? -40 : -185) + Math.sin(a) * 12, 9, '#ffd23f');
      }
    }
    if (e.angry && Math.sin(clock * 6) > 0.3 && st !== 'dead') ellipse(f * 70 + Math.sin(clock * 9) * 4, -170, 8, 6, 'rgba(255,255,255,0.6)');
  }

  // ---- Projectiles -------------------------------------------------------------

  // Rock colours: [body, highlight, shadow].
  const ROCK_LOOK = {
    sandrock: ['#d2a060', '#e8c088', '#a87a40'],
    moonrock: ['#8c8c96', '#b0b0ba', '#5e5e68'],
    gumball: ['#ff5ab0', '#ffb0dc', '#c03a80'],
  };

  function drawBoulder(x, y, r, spin, kind) {
    const lava = kind === 'lavarock';
    const look = ROCK_LOOK[kind];
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(spin);
    if (kind === 'gumball') {
      ellipse(0, 0, r, r, look[0]);
      ellipse(-r * 0.35, -r * 0.35, r * 0.3, r * 0.22, look[1]);
      ctx.restore();
      return;
    }
    if (lava) ellipse(0, 0, r * 1.4, r * 1.4, 'rgba(255,120,30,0.25)');
    ctx.fillStyle = lava ? '#3a2a26' : look ? look[0] : '#8a847b';
    ctx.beginPath();
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * Math.PI * 2;
      const rr = r * (0.82 + hash(k) * 0.25);
      ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
    FX.volume(ctx, 0, 0, r);
    ink(2);
    if (lava) {
      ctx.strokeStyle = '#ff8a2a';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(-r * 0.6, -r * 0.1);
      ctx.lineTo(0, r * 0.1);
      ctx.lineTo(r * 0.4, -r * 0.5);
      ctx.moveTo(0, r * 0.1);
      ctx.lineTo(r * 0.2, r * 0.6);
      ctx.stroke();
    } else {
      ellipse(-r * 0.3, -r * 0.3, r * 0.3, r * 0.2, look ? look[1] : '#a49e94');
      ellipse(r * 0.25, r * 0.2, r * 0.15, r * 0.12, look ? look[2] : '#6e6961');
    }
    ctx.restore();
  }

  function drawProjectile(pr, x, y, clock) {
    if (drawLevelShot(pr, x, y, clock)) return;
    const shake = pr.warn > 0 ? Math.sin(clock * 60) * 2 : 0;
    switch (pr.type) {
      case 'bubble':
      case 'spore': {
        const r = 12 + Math.sin(clock * 10 + pr.id) * 1.5;
        ctx.globalAlpha = 0.75;
        if (pr.type === 'spore') {
          for (let k = 0; k < 4; k++) ellipse(x + Math.cos(k * 1.6 + clock * 3) * 6, y + Math.sin(k * 1.6 + clock * 3) * 6, 8, 8, '#b98cff');
        } else ellipse(x, y, r, r, '#9fe7ff');
        ctx.globalAlpha = 1;
        if (pr.type === 'bubble') {
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.stroke();
          ellipse(x - 4, y - 4, 3, 2, '#ffffff');
        }
        break;
      }
      case 'snowball':
        ellipse(x, y, 12.5, 12.5, '#9cb8d6');
        ellipse(x, y, 11, 11, '#ffffff');
        ellipse(x - 3, y - 3, 4, 3, '#dfeaf6');
        break;
      case 'fireball':
        ellipse(x - pr.dir * 12, y, 14, 8, 'rgba(255,90,20,0.5)');
        ellipse(x, y, 11, 10, '#ff7a1a');
        ellipse(x + pr.dir * 2, y, 6, 6, '#ffe07a');
        break;
      case 'boulder':
      case 'lavarock':
      case 'gumball':
      case 'moonrock':
      case 'sandrock':
        // Thrown by a boss (big), or falling from above (smaller).
        drawBoulder(x + shake, y, pr.thrown || ['boulder', 'lavarock'].includes(pr.type) ? 24 : 17, pr.t * 0.15, pr.type);
        break;
      case 'needle':
        ctx.strokeStyle = '#2a6e34';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(x - pr.dir * 12, y);
        ctx.lineTo(x + pr.dir * 12, y);
        ctx.stroke();
        ellipse(x + pr.dir * 12, y, 2, 2, '#e8e0c8');
        break;
      case 'egg':
        ellipse(x, y, 8, 11, '#f4eee0');
        ellipse(x - 3, y - 4, 2.5, 2, '#ffffff');
        break;
      case 'coconut':
        ellipse(x + shake, y, 12, 12, '#6a4424');
        ellipse(x + shake - 3, y - 3, 2, 2, '#3a2412');
        ellipse(x + shake + 3, y - 3, 2, 2, '#3a2412');
        break;
      case 'sprinkle':
        for (let k = 0; k < 5; k++) {
          ctx.fillStyle = ['#ff3b5c', '#3bd16f', '#5a8cff', '#ffd23f', '#ffffff'][k];
          ctx.save();
          ctx.translate(x + Math.cos(k * 1.3 + pr.t * 0.2) * 7, y + Math.sin(k * 1.3 + pr.t * 0.2) * 7);
          ctx.rotate(k + pr.t * 0.1);
          ctx.fillRect(-4, -1.5, 8, 3);
          ctx.restore();
        }
        break;
      case 'gumdrop':
      case 'candy': {
        const c = ['#ff3b5c', '#3bd16f', '#ffb020', '#5a8cff'][pr.id % 4];
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.moveTo(x - 11 + shake, y + 9);
        ctx.quadraticCurveTo(x + shake, y - 18, x + 11 + shake, y + 9);
        ctx.fill();
        ellipse(x - 3 + shake, y - 2, 2.5, 2, 'rgba(255,255,255,0.7)');
        break;
      }
      case 'laser':
      case 'zap': {
        const vertical = pr.type === 'laser';
        ctx.strokeStyle = 'rgba(160,255,140,0.5)';
        ctx.lineWidth = 9;
        ctx.beginPath();
        if (vertical) { ctx.moveTo(x, y - 18); ctx.lineTo(x, y + 6); } else { ctx.moveTo(x - pr.dir * 16, y); ctx.lineTo(x + pr.dir * 6, y); }
        ctx.stroke();
        ctx.strokeStyle = '#eaffe0';
        ctx.lineWidth = 3;
        ctx.stroke();
        break;
      }
      case 'meteor':
        ellipse(x + shake, y - 16, 9, 18, 'rgba(255,150,60,0.4)');
        drawBoulder(x + shake, y, 15, pr.t * 0.2, 'moonrock');
        break;
      case 'beachball':
      case 'plasma': {
        ctx.save();
        ctx.translate(x, y - 34);
        ctx.rotate(x / 34);
        if (pr.type === 'beachball') {
          const cols = ['#e03a3e', '#ffffff', '#2f76e8', '#ffd23f', '#3bd16f', '#ffffff'];
          for (let k = 0; k < 6; k++) {
            ctx.fillStyle = cols[k];
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.arc(0, 0, 34, (k * Math.PI) / 3, ((k + 1) * Math.PI) / 3);
            ctx.fill();
          }
          ellipse(0, 0, 7, 7, '#ffffff');
        } else {
          ellipse(0, 0, 36, 36, 'rgba(160,120,255,0.35)');
          ellipse(0, 0, 26, 26, '#b090ff');
          ellipse(0, 0, 14, 14, '#f0e8ff');
        }
        ctx.restore();
        break;
      }
      case 'rock':
        drawBoulder(x + shake, y, 16, pr.t * 0.1, 'rock');
        break;
      case 'icicle':
        ctx.fillStyle = '#bfe6ff';
        ctx.beginPath();
        ctx.moveTo(x - 10 + shake, y - 20);
        ctx.lineTo(x + 10 + shake, y - 20);
        ctx.lineTo(x + shake, y + 22);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.fillRect(x - 5 + shake, y - 18, 3, 20);
        break;
      case 'feather': {
        ctx.save();
        ctx.translate(x + shake + (pr.warn > 0 ? 0 : Math.sin(pr.t * 0.12) * 14), y);
        ctx.rotate(Math.sin(pr.t * 0.12) * 0.6);
        ellipse(0, 0, 6, 20, '#8a6a46');
        ellipse(0, 0, 3, 18, '#b89870');
        ctx.strokeStyle = '#4a3420';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, -20);
        ctx.lineTo(0, 24);
        ctx.stroke();
        ctx.restore();
        break;
      }
      case 'wave':
        for (let k = 0; k < 3; k++) {
          const h = 30 - k * 8 + Math.sin(clock * 20 + k) * 3;
          ellipse(x - k * 8 * (pr.dir || 1) * -1, y - h / 2, 16 - k * 3, h / 2, `rgba(170,130,90,${0.75 - k * 0.2})`);
        }
        ctx.fillStyle = '#d9b98a';
        ctx.beginPath();
        ctx.moveTo(x - 18, y);
        ctx.lineTo(x, y - 34);
        ctx.lineTo(x + 18, y);
        ctx.fill();
        break;
      case 'snowroll':
        ctx.save();
        ctx.translate(x, y - 34);
        ctx.rotate(x / 34);
        ellipse(0, 0, 36, 36, '#8aa4c0');
        ellipse(0, 0, 34, 34, '#f4f8fc');
        ellipse(-12, -8, 8, 6, '#d6e4f2');
        ellipse(10, 12, 6, 5, '#d6e4f2');
        ellipse(14, -14, 4, 3, '#d6e4f2');
        ctx.restore();
        break;
      case 'cloud':
        for (let k = 0; k < 6; k++) {
          const a = k * 1.05 + clock * 1.5;
          ellipse(x + Math.cos(a) * 18, y + Math.sin(a) * 10, 20, 15, 'rgba(120,200,70,0.5)');
        }
        break;
      case 'honey':
        ellipse(x, y, 13, 11, '#e8a020');
        ellipse(x - 4, y - 4, 4, 3, '#ffe08a');
        ellipse(x - pr.dir * 12, y + 4, 4, 5, 'rgba(232,160,32,0.7)');
        break;
      case 'shrinkray':
      case 'freezeray': {
        const c = pr.type === 'shrinkray' ? '180,90,255' : '120,220,255';
        ctx.strokeStyle = `rgba(${c},0.6)`;
        ctx.lineWidth = 10;
        ctx.beginPath();
        ctx.moveTo(x - pr.dir * 50, y);
        ctx.lineTo(x, y);
        ctx.stroke();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 3;
        ctx.stroke();
        ellipse(x, y, 9, 9, `rgba(${c},0.9)`);
        if (pr.type === 'freezeray') drawStar(x, y, 7, '#ffffff');
        break;
      }
      case 'pie':
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(pr.t * 0.3);
        ellipse(0, 0, 14, 6, '#d49a52');
        ellipse(0, -2, 12, 4, '#fff6e8');
        ellipse(0, -3, 6, 2, '#d8325a');
        ctx.restore();
        break;
    }
  }

  /** Shree's giant fist: a shadow on the ground, then the slam. */
  function drawFist(f, clock) {
    const floor = Math.min(surf(f.x, 0), A.GROUND_Y + 40);
    const k = clamp01(f.t / A.FIST_WARN);
    if (f.t < A.FIST_WARN) {
      ellipse(f.x, floor, 30 + 40 * k, 8 + 8 * k, `rgba(0,0,0,${0.15 + 0.35 * k})`);
    }
    // Drops in over the last few ticks, stays a moment, lifts off.
    const fall = f.t < A.FIST_WARN - 12 ? -1 : f.t < A.FIST_WARN ? (f.t - (A.FIST_WARN - 12)) / 12 : 1 - Math.max(0, f.t - A.FIST_WARN - 12) / 13;
    if (fall < 0) return;
    const y = -120 + (floor - 40 + 120) * fall;
    ctx.save();
    ctx.translate(f.x, y);
    ctx.fillStyle = '#e0ac86';
    ctx.fillRect(-26, -260, 52, 220);
    glove(0, 0, 5.5, '#e03a3e');
    ctx.restore();
  }

  function drawSnack(sn, clock) {
    const floor = surf(sn.x, sn.y);
    if (!sn.splat) {
      const k = clamp01(1 - (floor - sn.y) / 500);
      ellipse(sn.x, floor + 2, 10 + 18 * k, 4 + 3 * k, `rgba(0,0,0,${0.15 + 0.25 * k})`);
    }
    ctx.save();
    ctx.translate(sn.x, sn.y);
    if (sn.splat) ctx.scale(1.4, 0.4);
    else ctx.rotate(Math.sin(clock * 3 + sn.id) * 0.3);
    if (sn.kind === 'hotdog') {
      ellipse(0, 3, 24, 9, '#e0a050');
      ellipse(0, -1, 26, 5, '#b8382a');
      ctx.strokeStyle = '#ffd23f';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let x = -18; x <= 18; x += 6) ctx.lineTo(x, -3 + (x / 6 % 2 ? 2 : -2));
      ctx.stroke();
    } else {
      ctx.fillStyle = '#e8b04a';
      ctx.beginPath();
      ctx.moveTo(-26, 4);
      ctx.lineTo(26, -6);
      ctx.lineTo(26, 6);
      ctx.closePath();
      ctx.fill();
      ellipse(24, 0, 5, 7, '#c88a2a');
    }
    ctx.restore();
  }

  /** Water: the flood rises, laps about, and drains away. */
  function drawFlood(s, clock) {
    if (!s.flood) return;
    const rise = Math.min(clamp01((A.FLOOD_TICKS - s.flood) / 60), clamp01(s.flood / 60));
    const top = H - (H - A.WATER_Y) * rise;
    ctx.fillStyle = 'rgba(40,120,220,0.42)';
    ctx.beginPath();
    ctx.moveTo(cam - 10, H);
    for (let x = cam - 10; x <= cam + W + 10; x += 20) ctx.lineTo(x, top + Math.sin(clock * 3 + x * 0.03) * 5);
    ctx.lineTo(cam + W + 10, H);
    ctx.fill();
    ctx.strokeStyle = 'rgba(220,240,255,0.8)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = cam - 10; x <= cam + W + 10; x += 20) ctx.lineTo(x, top + Math.sin(clock * 3 + x * 0.03) * 5);
    ctx.stroke();
  }

  /** Spreadbury and Mamtora: stars and stripes, or the tricolour and petals. */
  function drawThemeOverlay(s, clock) {
    if (!s.theme) return;
    ctx.save();
    if (s.theme === 'usa') {
      ctx.globalAlpha = 0.13;
      for (let k = 0; k < 7; k++) {
        ctx.fillStyle = k % 2 ? '#ffffff' : '#c8102e';
        ctx.fillRect(0, k * 16, W, 16);
      }
      ctx.fillStyle = '#0a3161';
      ctx.fillRect(0, 0, 200, 112);
      ctx.globalAlpha = 1;
      for (let k = 0; k < 3; k++) {
        const u = (clock * 0.5 + k / 3) % 1;
        const fx = 150 + hash(k + Math.floor(clock * 0.5 + k / 3)) * 700;
        for (let j = 0; j < 10; j++) {
          const a = (j / 10) * Math.PI * 2;
          ellipse(fx + Math.cos(a) * u * 60, 120 + Math.sin(a) * u * 60, 3, 3, `rgba(${k === 1 ? '255,255,255' : k ? '80,140,255' : '255,70,70'},${1 - u})`);
        }
      }
    } else {
      ctx.globalAlpha = 0.12;
      ['#ff9933', '#ffffff', '#138808'].forEach((c, k) => { ctx.fillStyle = c; ctx.fillRect(0, k * 30, W, 30); });
      ctx.globalAlpha = 1;
      for (let k = 0; k < 24; k++) {
        const x = (hash(k) * W + Math.sin(clock + k) * 30) % W;
        const y = (hash(k + 5) * H + clock * 40) % H;
        ellipse(x, y, 5, 3, k % 2 ? '#ff9933' : '#ffcc33', clock + k);
      }
    }
    ctx.restore();
  }

  // ---- Boxers ------------------------------------------------------------------

  /** Stretches this mode's frame data over game.js's, which the poses use. */
  function poseTicks(move, t) {
    const a = A.MOVES[move];
    const b = G.MOVES[move];
    if (t < a.startup) return (t / a.startup) * b.startup;
    if (t < a.startup + a.active) return b.startup + ((t - a.startup) / a.active) * b.active;
    return b.startup + b.active + clamp01((t - a.startup - a.active) / a.recovery) * b.recovery;
  }

  /** How squashed or stretched a player is: up in a jump, down on landing, and when they're hit. */
  function feelOf(d, p, now) {
    if (d.wasUp && p.onGround) FX.squash(d, 0.14, now);
    d.wasUp = !p.onGround;
    const air = p.onGround || p.state === 'ko' ? 0 : -Math.min(0.11, Math.abs(p.vy || 0) * 0.008);
    return FX.squashNow(d, now) + air;
  }

  function drawPlayer(i, p, x, y, clock, ticksSince) {
    if (p.out || (p.state === 'ko' && p.fell)) return;
    const t = p.t + ticksSince;
    const pal = art().PALETTE[i];
    let state = p.state;
    if (!p.onGround && (state === 'walk' || state === 'idle')) state = 'idle';
    if (p.car > 0) { drawCar(i, p, x, y, clock); drawTag(i, p, x, y - 30); return; }
    const f = {
      // On the ground, punches and kicks go in low, at creature height.
      state, move: p.move, facing: p.facing, aim: p.onGround ? 'body' : 'head', x, hitHeight: 'head', noShadow: true,
      // How the cheat codes make you look (drawn by client.js).
      gold: p.gold, vampire: p.vampire, lion: p.lion, sword: p.sword, piece: p.piece, chess: p.chess, dragon: p.dragon,
      shoes: p.shoes, love: p.love, hug: p.hug, moustache: p.moustache, nap: p.nap, invincible: p.invincible,
      invisible: p.invisible, turbo: p.turbo, rugby: p.dash > 0 && p.dashKind === 'rugby', charge: p.dash > 0 && p.dashKind === 'charge',
    };
    const drawT = state === 'attack' ? poseTicks(p.move, t) : t;
    // Shadow on whatever is underneath.
    const floor = surf(p.x, p.y - 2);
    if (floor < H + 50) {
      const k = clamp01(1 - (floor - y) / 300);
      ellipse(x, floor + 2, 26 * k + 4, 6 * k + 1, `rgba(0,0,0,${0.3 * k})`);
    }
    if (p.piano > 0) drawPiano(x + p.facing * 46, y, p.facing, clock);
    if (p.boat) drawBoat(x, y, pal, clock);
    if (p.surf > 0) drawSurf(x, y, p.facing, pal, clock);
    ctx.save();
    if (p.invuln > 0 && p.state !== 'ko' && Math.floor(clock * 16) % 2) ctx.globalAlpha = 0.45;
    // A little tilt in the air.
    if (!p.onGround && state === 'idle') {
      ctx.translate(x, y - 50);
      ctx.rotate(p.facing * Math.max(-0.2, Math.min(0.2, p.vy * 0.02)));
      ctx.translate(-x, -(y - 50));
    }
    const size = p.giant > 0 ? 1.5 : 1;
    art().drawBoxer(ctx, i, f, drawT, clock, x, y, BOXER_SCALE, {
      size, theme: snap.theme, squash: feelOf(pdisp[i], p, performance.now()), hitAt: pdisp[i].hitAt,
    });
    ctx.restore();
    if (p.spiky > 0) drawSpikes(x, y, size, clock);
    if (p.clown > 0) drawClown(p, x, y, clock);
    if (p.pumpkin > 0) drawPumpkinHead(x + p.facing * 4, y - 92 * size, 25 * size, p.facing, clock);
    if (p.swarm > 0) drawSwarm(p, x, y, clock);
    drawTag(i, p, x, y - (size - 1) * 100);
  }

  function drawTag(i, p, x, y) {
    const pal = art().PALETTE[i];
    const top = y - A.PLAYER_H - 16;
    ctx.font = '15px Barlow, system-ui, sans-serif';
    ctx.textAlign = 'center';
    FX.label(ctx, p.name, x, top, pal.name, 3);
    let above = top - 14;
    if (isYou(i) && snap.players.length > 1) {
      ctx.fillStyle = pal.name;
      ctx.beginPath();
      ctx.moveTo(x - 6, top - 22);
      ctx.lineTo(x + 6, top - 22);
      ctx.lineTo(x, top - 14);
      ctx.fill();
      above = top - 28;
    }
    // The cheat code going in, for everyone to see.
    if (p.typing) {
      ctx.font = '22px Bangers, Anton, Impact, sans-serif';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(0,0,0,0.75)';
      ctx.strokeText(p.typing.toUpperCase(), x, above);
      ctx.fillStyle = '#ffd23f';
      ctx.fillText(p.typing.toUpperCase(), x, above);
    }
  }

  function drawSpikes(x, y, size, clock) {
    ctx.fillStyle = '#c9ced8';
    const cy = y - 55 * size;
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2 + Math.sin(clock * 2) * 0.05;
      const r0 = 46 * size;
      const r1 = 60 * size;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a - 0.12) * r0, cy + Math.sin(a - 0.12) * r0 * 1.2);
      ctx.lineTo(x + Math.cos(a) * r1, cy + Math.sin(a) * r1 * 1.2);
      ctx.lineTo(x + Math.cos(a + 0.12) * r0, cy + Math.sin(a + 0.12) * r0 * 1.2);
      ctx.fill();
    }
  }

  /** Briony: a rainbow wig and a red nose, and the balls in the air. */
  function drawClown(p, x, y, clock) {
    const hx = x + p.facing * 4;
    const hy = y - 100;
    ['#ff4a4a', '#ffd23f', '#4ad04a', '#4a8aff', '#c04aff'].forEach((c, k) => ellipse(hx + (k - 2) * 7, hy - 4 + Math.abs(k - 2) * 3, 8, 8, c));
    ellipse(hx + p.facing * 12, hy + 12, 4, 4, '#ff2020');
    if (p.clown < A.JUGGLE_TICKS) {
      for (let k = 0; k < 3; k++) {
        const a = clock * 6 + (k * Math.PI * 2) / 3;
        ellipse(x + Math.cos(a) * 22, y - 140 + Math.sin(a) * 18, 6, 6, ['#ff4a4a', '#ffd23f', '#4a8aff'][k]);
      }
    }
  }

  function drawPiano(x, y, f, clock) {
    ctx.fillStyle = '#2a1a12';
    ctx.fillRect(x - 32, y - 70, 64, 70);
    ctx.fillStyle = '#3a2418';
    ctx.fillRect(x - 36, y - 76, 72, 10);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x - 30, y - 44, 60, 10);
    ctx.fillStyle = '#111';
    for (let k = 0; k < 7; k++) ctx.fillRect(x - 27 + k * 8.5, y - 44, 4, 6);
    ctx.font = '22px serif';
    ctx.textAlign = 'center';
    for (let k = 0; k < 3; k++) {
      const u = (clock * 0.6 + k / 3) % 1;
      ctx.globalAlpha = 1 - u;
      ctx.fillStyle = ['#ffd23f', '#ff8ac8', '#8ad8ff'][k];
      ctx.fillText(k % 2 ? '♫' : '♪', x + Math.sin(u * 6 + k) * 20, y - 90 - u * 60);
    }
    ctx.globalAlpha = 1;
  }

  function drawBoat(x, y, pal, clock) {
    const bob = Math.sin(clock * 3) * 3;
    ctx.fillStyle = '#8a5a2a';
    ctx.beginPath();
    ctx.moveTo(x - 60, y - 22 + bob);
    ctx.lineTo(x + 60, y - 22 + bob);
    ctx.lineTo(x + 40, y + 6 + bob);
    ctx.lineTo(x - 40, y + 6 + bob);
    ctx.fill();
    ctx.fillStyle = pal.glove;
    ctx.fillRect(x - 60, y - 26 + bob, 120, 5);
  }

  /** Parimal's car, with the boxer at the wheel. */
  function drawCar(i, p, x, y, clock) {
    const pal = art().PALETTE[i];
    const f = p.facing;
    ellipse(x, y + 2, 60, 8, 'rgba(0,0,0,0.3)');
    ctx.save();
    ctx.translate(x, y + Math.sin(clock * 30) * 1);
    ctx.fillStyle = pal.glove;
    roundRect(-58, -40, 116, 30, 8);
    ctx.fill();
    ctx.fillStyle = pal.gloveDark;
    roundRect(-30, -64, 56, 26, 8);
    ctx.fill();
    ctx.fillStyle = '#bfe6ff';
    ctx.fillRect(f > 0 ? 2 : -24, -60, 20, 18);
    ellipse(-6 * f, -72, 13, 13, pal.skin);
    ellipse(-6 * f, -80, 13, 6, pal.hair);
    ellipse(f * 54, -28, 6, 5, '#fff6a0');
    for (const wx of [-36, 36]) {
      ellipse(wx, -8, 13, 13, '#1a1a1a');
      ellipse(wx, -8, 6, 6, '#cfd6e0');
      ctx.strokeStyle = '#555';
      ctx.lineWidth = 2;
      const a = clock * 20 * f;
      ctx.beginPath();
      ctx.moveTo(wx + Math.cos(a) * 6, -8 + Math.sin(a) * 6);
      ctx.lineTo(wx - Math.cos(a) * 6, -8 - Math.sin(a) * 6);
      ctx.stroke();
    }
    ctx.restore();
    // Speed lines.
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 2;
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.moveTo(x - f * (70 + k * 6), y - 20 - k * 12);
      ctx.lineTo(x - f * (110 + k * 10), y - 20 - k * 12);
      ctx.stroke();
    }
  }

  const BOSS_ICON = { rhino: '\u{1F98F}', owl: '\u{1F989}', yeti: '\u2744\uFE0F', gorilla: '\u{1F98D}', kangaroo: '\u{1F998}', walrus: '\u{1F9AD}', gingerbread: '\u{1F36A}', robo: '\u{1F916}' };

  // ---- HUD ---------------------------------------------------------------------

  /** The little gloves of the HUD, always the same: painted once. */
  function hudGlove(x, y, s) {
    FX.picture(ctx, `glove|${s}`, x - 16, y - 14, 32, 32, 0, (c) => {
      const real = ctx;
      ctx = c;
      try { glove(16, 14, s, '#e03a3e'); } finally { ctx = real; }
    });
  }

  let bossTrail = null; // what the boss has just lost, draining away behind its bar
  function drawHud(s, clock, steps) {
    const pal = art().PALETTE;
    s.players.forEach((p, i) => {
      const x = 12 + i * 176;
      const y = 12;
      FX.panel(ctx, x, y, 166, 46, pal[i].glove);
      ctx.font = '15px Barlow, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillStyle = pal[i].name;
      ctx.fillText(p.name + (isYou(i) && s.players.length > 1 ? ' (you)' : ''), x + 12, y + 18);
      if (p.out) {
        ctx.fillStyle = '#ff8a8a';
        ctx.fillText(p.left ? 'Left' : 'Out', x + 12, y + 38);
        return;
      }
      const k = p.hp / A.MAX_HP;
      const d = pdisp[i];
      if (d) {
        if (d.hpTrail === undefined || d.hpTrail < p.hp) d.hpTrail = p.hp;
        d.hpTrail = Math.max(p.hp, d.hpTrail - 0.6 * steps);
      }
      FX.bar(ctx, x + 14, y + 27, 142, 10, { frac: k, trail: d ? d.hpTrail / A.MAX_HP : 0, color: k > 0.5 ? '#4fd36a' : k > 0.25 ? '#ffd23f' : '#ff5a5a' });
      if (p.state === 'ko') {
        ctx.fillStyle = '#ffffff';
        ctx.font = '13px Barlow, system-ui, sans-serif';
        ctx.fillText(s.lives > 0 ? 'Back in a moment…' : 'Down', x + 14, y + 37);
      }
    });

    // Score and the team's lives.
    ctx.textAlign = 'right';
    ctx.font = '26px Bangers, Anton, Impact, sans-serif';
    const score = `Score ${String(s.score).padStart(6, '0')}`;
    FX.label(ctx, score, W - 16, 38, FX.INK, 6);
    FX.label(ctx, score, W - 16, 36, '#ffd23f', 6);
    const lives = s.lives;
    const shown = Math.min(lives, 6);
    for (let k = 0; k < shown; k++) hudGlove(W - 26 - k * 26, 56, 0.9);
    if (lives > 6) {
      ctx.font = '18px Bangers, Anton, Impact, sans-serif';
      FX.label(ctx, `x${lives}`, W - 26 - 5 * 26 - 18, 62, '#ffffff');
    }
    if (lives === 0) {
      ctx.font = '16px Barlow, system-ui, sans-serif';
      ctx.fillStyle = '#ff8a8a';
      ctx.fillText('Last life!', W - 16, 62);
    }

    // How far to the boss (or, in a secret room, where you are).
    if (roomNow()) {
      ctx.font = '22px Bangers, Anton, Impact, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffd23f';
      ctx.fillText('SECRET ROOM', s.players.length > 2 ? 160 : W / 2, s.players.length > 2 ? 86 : 32);
    } else if (!s.boss) {
      const k = clamp01(s.camX / lvl().arenaX);
      // Top middle, or under the player cards when there are three or four.
      const bx = s.players.length > 2 ? 12 : W / 2 - (s.players.length > 1 ? 132 : 150);
      const by = s.players.length > 2 ? 72 : 18;
      FX.bar(ctx, bx, by, 300, 8, { frac: k, color: '#ffd23f' });
      hudGlove(bx + 300 * k, by + 4, 0.7);
      ctx.font = '13px Barlow, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(BOSS_ICON[lvl().boss], bx + 314, by + 9);
      ctx.textAlign = 'left';
      FX.label(ctx, `Level ${s.level + 1}: ${lvl().name}`, bx, by + 27, '#ffffff', 3.5);
    } else {
      // The boss's health.
      const b = s.boss;
      const bw = 520;
      const bx = (W - bw) / 2;
      const by = H - 40;
      FX.panel(ctx, bx - 12, by - 28, bw + 24, 50);
      ctx.font = '20px Bangers, Anton, Impact, sans-serif';
      ctx.textAlign = 'left';
      FX.label(ctx, b.name.toUpperCase(), bx, by - 7, '#ff9a7a');
      if (bossTrail === null || bossTrail.id !== s.level || bossTrail.hp < b.hp) bossTrail = { id: s.level, hp: b.hp };
      bossTrail.hp = Math.max(b.hp, bossTrail.hp - b.maxHp * 0.003 * steps);
      FX.bar(ctx, bx, by, bw, 13, { frac: b.hp / b.maxHp, trail: bossTrail.hp / b.maxHp, color: b.hp < b.maxHp / 2 ? '#ff3b3b' : '#ff8a3a' });
    }

    if (banner) {
      const k = banner.life / banner.max;
      const pop = Math.min(1, (banner.max - banner.life) / 8);
      ctx.save();
      ctx.globalAlpha = Math.min(1, banner.life / 15);
      ctx.translate(W / 2, H * 0.36);
      ctx.scale(0.6 + pop * 0.4, 0.6 + pop * 0.4);
      ctx.font = '84px Bangers, Anton, Impact, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 8;
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.strokeText(banner.text.toUpperCase(), 0, 0);
      ctx.fillStyle = banner.color;
      ctx.fillText(banner.text.toUpperCase(), 0, 0);
      if (banner.sub) {
        ctx.font = '26px Barlow, system-ui, sans-serif';
        ctx.lineWidth = 5;
        ctx.strokeText(banner.sub, 0, 44);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(banner.sub, 0, 44);
      }
      ctx.restore();
      banner.life -= steps;
      if (banner.life <= 0 || k <= 0) banner = null;
    }
  }

  // ---- Loop --------------------------------------------------------------------

  let lastFrame = performance.now();

  function resize() {
    const dpr = window.BoxerPerf ? window.BoxerPerf.ratio(window.devicePixelRatio) : Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }
    return dpr;
  }

  function smooth(map, id, x, y, k) {
    let d = map.get(id);
    if (!d || Math.abs(d.x - x) > 200 || Math.abs(d.y - y) > 200) { d = { x, y }; map.set(id, d); }
    d.x += (x - d.x) * k;
    d.y += (y - d.y) * k;
    d.seen = true;
    return d;
  }

  function frame(now) {
    requestAnimationFrame(frame);
    if (!isActive()) return;
    if (ahead) runAhead(now);
    if (window.BoxerCast.showing() && !window.BoxerCast.streaming()) { // the TV has the picture
      effects.length = texts.length = bursts.length = 0;
      banner = null;
      return;
    }
    // While a big blow holds the picture, it's drawn from the news of that moment.
    const live = snap;
    const stopped = !!stopSnap && !!snap && performance.now() < stopUntil && snap.level === stopSnap.level && snap.players.length === stopSnap.players.length;
    if (stopped) snap = stopSnap;
    else stopSnap = null;
    try { drawFrame(now, stopped); } finally { if (stopped) snap = live; }
    if (window.BoxerCast.streaming()) window.BoxerCast.picture(canvas);
  }

  function drawFrame(now, stopped) {
    const dt = Math.min(0.1, (now - lastFrame) / 1000);
    const steps = FX.steps(dt);
    lastFrame = now;
    const clock = now / 1000;
    if (window.BoxerPerf) window.BoxerPerf.frame(now);
    const dpr = resize();
    FX.setDpr(dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!snap) {
      ctx.fillStyle = '#4aa8ff';
      ctx.fillRect(0, 0, W, H);
      return;
    }
    const s = snap;
    const k = stopped ? 0 : 1 - Math.exp(-dt * 30);
    if (!stopped) cam += (s.camX - cam) * (1 - Math.exp(-dt * 12));
    const ticksSince = Math.min(2, ((now - snapAt) / 1000) * A.TICK_RATE);

    ctx.save();
    if (shake > 0.3) {
      FX.shakeBy(ctx, W, H, Math.min(shake, 16) * (FX.calm() ? 0.25 : 1));
      shake *= 0.88 ** steps;
    }
    const behind = () => { drawSky(clock); drawThemeOverlay(s, clock); };
    if (window.BoxerTv) {
      // On a layer of its own there, so it needn't be drawn for every picture.
      window.BoxerTv.backdrop(ctx, dpr, W, H, `${s.level}|${roomNow() ? 'room' : ''}`, (c) => {
        const front = ctx;
        ctx = c;
        try { behind(); } finally { ctx = front; }
      });
    } else behind();
    ctx.save();
    ctx.translate(-FX.snap(cam), 0);
    drawArenaBack(clock);
    drawGround(clock);
    drawDoorsAndRocks(clock);
    drawTrick(clock);
    coopArt.draw(s, clock);
    for (const [i, p] of s.players.entries()) if (p.mirage) drawMirage(i, p, clock);
    for (const sn of s.snacks) drawSnack(sn, clock);

    for (const id of s.pickups) drawPickup(lvl().pickups[id], clock);
    for (const pk of s.extra) drawPickup(pk, clock);
    if (roomNow()) { if (s.clue) drawClue(roomNow(), clock); drawRoomNpc(roomNow(), clock); }

    for (const d of edisp.values()) d.seen = false;
    for (const e of s.enemies) {
      const d = smooth(edisp, e.id, e.x, e.y, k);
      if (d.hp !== undefined && d.hp - e.hp >= 1 && e.hurt > 0) {
        d.hitAt = performance.now();
        FX.squash(d, 0.12, d.hitAt);
      }
      d.hp = e.hp;
      drawCreature(e, d.x, d.y, clock, d);
    }
    for (const [id, d] of edisp) if (!d.seen) edisp.delete(id);

    // Players: anyone attacking goes on top.
    const order = s.players.map((p, i) => i).sort((a, b) => (s.players[a].state === 'attack') - (s.players[b].state === 'attack'));
    for (const i of order) {
      const p = s.players[i];
      const d = pdisp[i] || (pdisp[i] = { x: p.x, y: p.y });
      if (Math.abs(p.x - d.x) > 200 || Math.abs(p.y - d.y) > 200) { d.x = p.x; d.y = p.y; }
      d.x += (p.x - d.x) * k;
      d.y += (p.y - d.y) * k;
      drawPlayer(i, p, d.x, d.y, clock, ticksSince);
    }

    for (const d of prdisp.values()) d.seen = false;
    for (const pr of s.projectiles) {
      const d = smooth(prdisp, pr.id, pr.x, pr.y, k);
      drawProjectile(pr, d.x, d.y, clock);
    }
    for (const [id, d] of prdisp) if (!d.seen) prdisp.delete(id);
    for (const f of s.fists) drawFist(f, clock);
    drawFlood(s, clock);

    for (let n = effects.length - 1; n >= 0; n--) {
      const p = effects[n];
      for (let k = 0; k < steps; k++) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += p.float ? -0.02 : 0.25;
        p.life--;
      }
      ctx.globalAlpha = clamp01(p.life / 20);
      ctx.fillStyle = p.color;
      if (p.float) ellipse(p.x, p.y, p.size, p.size * 0.8, p.color);
      else FX.streak(ctx, p, p.size * 0.75);
      if (p.life <= 0) effects.splice(n, 1);
    }
    ctx.globalAlpha = 1;
    FX.drawBursts(ctx, bursts, performance.now());
    for (let n = texts.length - 1; n >= 0; n--) {
      const tx = texts[n];
      tx.age += dt * 60;
      FX.popText(ctx, tx, 'Bangers, Anton, Impact, sans-serif');
      if (tx.age >= tx.life) texts.splice(n, 1);
    }
    ctx.globalAlpha = 1;
    ctx.restore();
    if (!roomNow()) drawWeather(clock);
    if (s.stopped > 0) {
      // Edward: the clock has stopped.
      ctx.fillStyle = 'rgba(120,100,70,0.22)';
      ctx.fillRect(0, 0, W, H);
      ctx.font = '22px Bangers, Anton, Impact, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fff3c8';
      ctx.fillText(`\u23F8 TIME STOPPED ${Math.ceil(s.stopped / A.TICK_RATE)}`, W / 2, 78);
    }
    ctx.restore();
    drawHud(s, clock, steps);
    coopArt.hud(s);
  }
  requestAnimationFrame(frame);

  window.BoxerAdventureView = { handle, showNotice, active: isActive };
})();
