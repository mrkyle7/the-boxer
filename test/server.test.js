'use strict';

const test = require('node:test');
const assert = require('node:assert');
const WebSocket = require('ws');
const { createServer, rooms } = require('../server.js');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createScores } = require('../scores.js');
const { createSaves } = require('../saves.js');

const VERSION = require('../package.json').version;

// Stands in for auth.js: the cookie "userjwt=<name>" is that player signed in.
const fakeAuth = {
  player: async (req) => {
    const m = /userjwt=([^;]+)/.exec(req.headers.cookie || '');
    return m ? { id: `id-${m[1]}`, name: decodeURIComponent(m[1]) } : null;
  },
  loginUrl: () => 'https://cheetahmoongames.com/login',
  guestsSeen: [],
  guestSeen(name) { this.guestsSeen.push(name); },
};

function client(port, cookie) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, cookie ? { headers: { cookie } } : undefined);
  const inbox = [];
  const waiters = [];
  ws.on('message', (d) => {
    const msg = JSON.parse(d);
    const i = waiters.findIndex((w) => w.pred(msg));
    if (i >= 0) waiters.splice(i, 1)[0].resolve(msg);
    else inbox.push(msg);
  });
  return {
    ws,
    open: () => new Promise((r) => ws.once('open', r)),
    send: (m) => ws.send(JSON.stringify(m)),
    next(pred, ms = 3000) {
      const i = inbox.findIndex(pred);
      if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
      return new Promise((resolve, reject) => {
        const w = { pred, resolve };
        waiters.push(w);
        setTimeout(() => reject(new Error('timed out waiting for message')), ms).unref();
      });
    },
  };
}

async function withServer(fn) {
  const board = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'boxer-test-')), 'board.json');
  const server = createServer({ auth: fakeAuth, scores: createScores({ file: board }), saves: createSaves({ dir: path.join(path.dirname(board), 'saves') }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const clients = [];
  try {
    await fn(port, async (cookie) => { const c = client(port, cookie); clients.push(c); await c.open(); return c; });
  } finally {
    clients.forEach((c) => c.ws.terminate());
    await new Promise((r) => server.close(r));
  }
}

test('serves the page and blocks path traversal', async () => {
  await withServer(async (port) => {
    const res = await fetch(`http://127.0.0.1:${port}/`);
    assert.strictEqual(res.status, 200);
    assert.match(await res.text(), /The Boxer/);
    const js = await fetch(`http://127.0.0.1:${port}/game.js`);
    assert.strictEqual(js.status, 200);
    const bad = await fetch(`http://127.0.0.1:${port}/..%2fserver.js`);
    assert.notStrictEqual(bad.status, 200);
  });
});

test('two players meet in a private room and trade punches', async () => {
  await withServer(async (port, connect) => {
    const a = await connect();
    const b = await connect();
    a.send({ t: 'hello', name: 'Ali<script>' });
    b.send({ t: 'hello', name: 'Frazier' });
    a.send({ t: 'create' });
    const waiting = await a.next((m) => m.t === 'room');
    assert.match(waiting.code, /^[A-Z0-9]{4}$/);
    assert.strictEqual(waiting.host, true);

    b.send({ t: 'join', code: waiting.code.toLowerCase() });
    const joined = await b.next((m) => m.t === 'room');
    assert.deepStrictEqual(joined.players, ['Aliscript', 'Frazier']);
    assert.strictEqual(joined.host, false);
    b.send({ t: 'start' }); // only the host can start
    await a.next((m) => m.t === 'room' && m.players.length === 2);
    a.send({ t: 'start' });
    const [sa, sb] = await Promise.all([a.next((m) => m.t === 'start'), b.next((m) => m.t === 'start')]);
    assert.strictEqual(sa.you, 0);
    assert.strictEqual(sb.you, 1);
    assert.deepStrictEqual(sa.names, ['Aliscript', 'Frazier']);

    await a.next((m) => m.t === 'state' && m.s.phase === 'fight');
    // Walk into range, then punch the tummy.
    a.send({ t: 'input', right: true });
    b.send({ t: 'input', left: true });
    await new Promise((r) => setTimeout(r, 1200));
    a.send({ t: 'input', right: false });
    b.send({ t: 'input', left: false });
    a.send({ t: 'input', aim: 'body' });
    a.send({ t: 'action', a: 'punch' });
    const hit = await b.next((m) => m.t === 'state' && m.e.some((e) => e.type === 'hit' && e.target === 1));
    assert.ok(hit.s.fighters[1].hp < 100);
    assert.ok(hit.e.some((e) => e.type === 'hit' && e.height === 'body'));
  });
});

test('quick match pairs two strangers', async () => {
  await withServer(async (port, connect) => {
    const a = await connect();
    const b = await connect();
    a.send({ t: 'quick' });
    await a.next((m) => m.t === 'waiting' && m.private === false);
    b.send({ t: 'quick' });
    await Promise.all([a.next((m) => m.t === 'start'), b.next((m) => m.t === 'start')]);
  });
});

test('joining a missing room reports an error, full rooms are refused', async () => {
  await withServer(async (port, connect) => {
    const a = await connect();
    a.send({ t: 'join', code: 'ZZZZ' });
    const err = await a.next((m) => m.t === 'error');
    assert.match(err.msg, /No room/);

    const others = [await connect(), await connect(), await connect(), await connect()];
    a.send({ t: 'create' });
    const { code } = await a.next((m) => m.t === 'room');
    for (const p of others.slice(0, 3)) {
      p.send({ t: 'join', code });
      await p.next((m) => m.t === 'room');
    }
    others[3].send({ t: 'join', code });
    const full = await others[3].next((m) => m.t === 'error');
    assert.match(full.msg, /full/);

    a.send({ t: 'start' });
    await a.next((m) => m.t === 'start');
    const late = await connect();
    late.send({ t: 'join', code });
    assert.match((await late.next((m) => m.t === 'error')).msg, /already started/);
  });
});

test('the other fighter is told when their opponent leaves', async () => {
  await withServer(async (port, connect) => {
    const a = await connect();
    const b = await connect();
    a.send({ t: 'create' });
    const { code } = await a.next((m) => m.t === 'room');
    b.send({ t: 'join', code });
    await b.next((m) => m.t === 'room');
    a.send({ t: 'start' });
    await a.next((m) => m.t === 'start');
    b.ws.close();
    await a.next((m) => m.t === 'opponentLeft');
  });
});

test('junk messages do not crash the server', async () => {
  await withServer(async (port, connect) => {
    const a = await connect();
    a.ws.send('not json');
    a.ws.send('null');
    a.send({ t: 'constructor' });
    a.send({ t: 'action', a: 'punch' });
    a.send({ t: 'ping', id: 7 });
    const pong = await a.next((m) => m.t === 'pong');
    assert.strictEqual(pong.id, 7);
  });
});

test('signed-in players fight under their account name, guests under the one they type', async () => {
  await withServer(async (port, connect) => {
    const kyle = await connect('userjwt=Kyle%20H');
    const guest = await connect();
    kyle.send({ t: 'hello', name: 'Imposter' });
    guest.send({ t: 'hello', name: 'Guesty' });
    kyle.send({ t: 'create' });
    const { code } = await kyle.next((m) => m.t === 'room');
    guest.send({ t: 'join', code });
    await guest.next((m) => m.t === 'room');
    kyle.send({ t: 'start' });
    const start = await kyle.next((m) => m.t === 'start');
    assert.deepStrictEqual(start.names, ['Kyle H', 'Guesty']);
  });
});

test('/api/me says who is signed in', async () => {
  await withServer(async (port) => {
    const me = await (await fetch(`http://127.0.0.1:${port}/api/me`, { headers: { cookie: 'userjwt=Ann' } })).json();
    assert.deepStrictEqual(me, { signedIn: true, name: 'Ann', version: VERSION });
    const guest = await (await fetch(`http://127.0.0.1:${port}/api/me`)).json();
    assert.deepStrictEqual(guest, { signedIn: false, loginUrl: 'https://cheetahmoongames.com/login', version: VERSION });
  });
});

test('installable: icons, manifest and service worker are served and linked', async () => {
  await withServer(async (port) => {
    const base = `http://127.0.0.1:${port}`;
    const html = await (await fetch(`${base}/`)).text();
    for (const ref of ['/icon.svg', '/icons/apple-touch-icon.png', '/manifest.webmanifest']) {
      assert.ok(html.includes(`href="${ref}"`), `page links ${ref}`);
    }
    assert.match(html, /href="https:\/\/cheetahmoongames\.com\/"/, 'links back to Cheetah Moon Games');
    assert.match(html, /serviceWorker\.register\('\/sw\.js'\)/);
    const res = await fetch(`${base}/manifest.webmanifest`);
    assert.strictEqual(res.headers.get('content-type'), 'application/manifest+json');
    const manifest = await res.json();
    assert.strictEqual(manifest.display, 'standalone');
    const sizes = manifest.icons.map((i) => i.sizes);
    assert.ok(sizes.includes('192x192') && sizes.includes('512x512'));
    for (const icon of [...manifest.icons, { src: '/icons/apple-touch-icon.png' }]) {
      const r = await fetch(base + icon.src);
      assert.strictEqual(r.status, 200, icon.src);
      if (icon.src.endsWith('.png')) assert.strictEqual(r.headers.get('content-type'), 'image/png');
    }
    const sw = await fetch(`${base}/sw.js`);
    assert.match(sw.headers.get('content-type'), /javascript/);
    assert.match(await sw.text(), /mode !== 'navigate'/);
    assert.strictEqual((await fetch(`${base}/offline.html`)).status, 200);
  });
});

// --- Three and four players ---------------------------------------------------

async function room(connect, count) {
  const players = [];
  for (let i = 0; i < count; i++) {
    const p = await connect();
    p.send({ t: 'hello', name: `P${i}` });
    players.push(p);
  }
  players[0].send({ t: 'create' });
  const { code } = await players[0].next((m) => m.t === 'room');
  for (const p of players.slice(1)) {
    p.send({ t: 'join', code });
    await p.next((m) => m.t === 'room');
  }
  await players[0].next((m) => m.t === 'room' && m.players.length === count);
  return { players, code };
}

test('three or four friends fight in the ring', async () => {
  await withServer(async (port, connect) => {
    const { players } = await room(connect, 4);
    players[0].send({ t: 'start' });
    const starts = await Promise.all(players.map((p) => p.next((m) => m.t === 'start')));
    assert.deepStrictEqual(starts.map((s) => s.you), [0, 1, 2, 3]);
    assert.ok(starts.every((s) => s.mode === 'ring'));
    assert.deepStrictEqual(starts[0].names, ['P0', 'P1', 'P2', 'P3']);
    const st = await players[2].next((m) => m.t === 'state' && m.s.phase === 'fight');
    assert.strictEqual(st.s.mode, 'ring');
    assert.strictEqual(st.s.fighters.length, 4);
    // Up and down move you in the ring.
    const y0 = st.s.fighters[2].y;
    players[2].send({ t: 'input', up: true });
    const moved = await players[2].next((m) => m.t === 'state' && m.s.fighters[2].y < y0 - 20);
    assert.ok(moved);
  });
});

test('in the ring, someone leaving mid-fight is out, and the rest fight on', async () => {
  await withServer(async (port, connect) => {
    const { players } = await room(connect, 3);
    players[0].send({ t: 'start' });
    await Promise.all(players.map((p) => p.next((m) => m.t === 'start')));
    players[1].ws.close();
    const told = await players[0].next((m) => m.t === 'playerLeft');
    assert.strictEqual(told.name, 'P1');
    const st = await players[2].next((m) => m.t === 'state' && m.s.fighters[1].left);
    assert.strictEqual(st.s.phase === 'matchEnd', false, 'the fight goes on');
    // When the next one goes, the last one's told.
    players[2].ws.close();
    await players[0].next((m) => m.t === 'opponentLeft');
  });
});

test('before the fight, the next player becomes host if the host leaves', async () => {
  await withServer(async (port, connect) => {
    const { players } = await room(connect, 3);
    players[0].send({ t: 'leave' });
    const update = await players[1].next((m) => m.t === 'room' && m.players.length === 2);
    assert.strictEqual(update.host, true);
    players[1].send({ t: 'start' });
    const [s1, s2] = await Promise.all([players[1].next((m) => m.t === 'start'), players[2].next((m) => m.t === 'start')]);
    assert.strictEqual(s1.mode, 'side', 'two left: the side view');
    assert.deepStrictEqual([s1.you, s2.you], [0, 1]);
  });
});

test('a guest who starts playing is reported to the owner once; signed-in players are not', async () => {
  fakeAuth.guestsSeen.length = 0;
  await withServer(async (port, connect) => {
    const guest = await connect();
    const member = await connect('userjwt=Ann');
    guest.send({ t: 'hello', name: 'Bob' });
    member.send({ t: 'hello', name: 'ignored' });
    guest.send({ t: 'create' });
    const room = await guest.next((m) => m.t === 'room');
    member.send({ t: 'join', code: room.code });
    await member.next((m) => m.t === 'room');
    guest.send({ t: 'leave' });
    guest.send({ t: 'create' });
    await guest.next((m) => m.t === 'room');
    assert.deepStrictEqual(fakeAuth.guestsSeen, ['Bob']);
  });
});

test('on your own against a bot, the fight pauses (break reminders)', async () => {
  await withServer(async (port, connect) => {
    const a = await connect();
    a.send({ t: 'hello', name: 'Solo' });
    a.send({ t: 'bot', level: 'easy' });
    const start = await a.next((m) => m.t === 'start');
    assert.strictEqual(start.pausable, true);
    const room = [...rooms.values()].find((r) => r.game);
    a.send({ t: 'pause', on: true });
    await new Promise((r) => setTimeout(r, 50));
    const t0 = room.game.tick;
    await new Promise((r) => setTimeout(r, 100));
    assert.strictEqual(room.game.tick, t0, 'paused');
    a.send({ t: 'pause', on: false });
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(room.game.tick > t0, 'carries on');
  });
});

test('fight a bot straight from the lobby', async () => {
  await withServer(async (port, connect) => {
    const a = await connect();
    a.send({ t: 'hello', name: 'Solo' });
    a.send({ t: 'bot', level: 'hard' });
    const start = await a.next((m) => m.t === 'start');
    assert.deepStrictEqual(start.names, ['Solo', 'Champ Bot']);
    assert.strictEqual(start.mode, 'side');
    // The bot moves on its own.
    let first = null;
    let moved = false;
    for (let k = 0; k < 120 && !moved; k++) {
      const s = (await a.next((m) => m.t === 'state')).s;
      if (s.phase !== 'fight') continue;
      if (first === null) first = s.fighters[1].x;
      else if (Math.abs(s.fighters[1].x - first) > 20) moved = true;
    }
    assert.ok(moved, 'the bot came at me');
  });
});

test('the host adds and removes bots in a private room; bots never host', async () => {
  await withServer(async (port, connect) => {
    const a = await connect();
    a.send({ t: 'hello', name: 'Host' });
    a.send({ t: 'create' });
    await a.next((m) => m.t === 'room');
    a.send({ t: 'addBot', level: 'easy' });
    a.send({ t: 'addBot', level: 'easy' });
    let room = await a.next((m) => m.t === 'room' && m.players.length === 3);
    assert.deepStrictEqual(room.players, ['Host', 'Rookie Bot', 'Rookie Bot 2']);
    assert.deepStrictEqual(room.bots, [null, 'easy', 'easy']);

    const b = await connect();
    b.send({ t: 'hello', name: 'Pal' });
    b.send({ t: 'join', code: room.code });
    await b.next((m) => m.t === 'room');
    b.send({ t: 'addBot', level: 'hard' }); // only the host can
    a.send({ t: 'removeBot', index: 1 });
    room = await a.next((m) => m.t === 'room' && m.players.length === 3 && !m.players.includes('Rookie Bot'));
    assert.deepStrictEqual(room.players, ['Host', 'Rookie Bot 2', 'Pal']);
    a.send({ t: 'removeBot', index: 2 }); // not a bot: nothing happens

    // The host leaves: Pal runs the room, not the bot ahead of them.
    a.send({ t: 'leave' });
    const now = await b.next((m) => m.t === 'room' && m.players.length === 2);
    assert.strictEqual(now.host, true);
    assert.strictEqual(now.hostIndex, 1);
    b.send({ t: 'start' });
    const start = await b.next((m) => m.t === 'start');
    assert.deepStrictEqual(start.names, ['Rookie Bot 2', 'Pal']);
  });
});

test('the host picks where a private fight happens, and everyone is told', async () => {
  await withServer(async (port, connect) => {
    const a = await connect();
    const b = await connect();
    a.send({ t: 'hello', name: 'Ann' });
    a.send({ t: 'create', venue: 'snow' });
    const room = await a.next((m) => m.t === 'room');
    assert.strictEqual(room.venue, 'snow');
    b.send({ t: 'hello', name: 'Bob' });
    b.send({ t: 'join', code: room.code });
    await b.next((m) => m.t === 'room' && m.venue === 'snow');
    b.send({ t: 'venue', venue: 'volcano' }); // not the host: ignored
    a.send({ t: 'venue', venue: 'nonsense' }); // not a venue: back to the ring
    await a.next((m) => m.t === 'room' && m.venue === 'ring');
    a.send({ t: 'venue', venue: 'forest' });
    await b.next((m) => m.t === 'room' && m.venue === 'forest');
    a.send({ t: 'start' });
    const start = await b.next((m) => m.t === 'start');
    assert.strictEqual(start.venue, 'forest');
  });
});

test('a fight against the computer can be in an adventure setting', async () => {
  await withServer(async (port, connect) => {
    const a = await connect();
    a.send({ t: 'hello', name: 'Ann' });
    a.send({ t: 'bot', level: 'easy', venue: 'meadow' });
    const start = await a.next((m) => m.t === 'start');
    assert.strictEqual(start.venue, 'meadow');
  });
});

test('an adventure that ends goes on the leaderboard, for everyone to see', async () => {
  await withServer(async (port, connect) => {
    const before = await (await fetch(`http://127.0.0.1:${port}/api/leaderboard`)).json();
    assert.deepStrictEqual(before.scores, []);
    const a = await connect();
    a.send({ t: 'hello', name: 'Ann' });
    a.send({ t: 'adventure', solo: true, level: 2 });
    await a.next((m) => m.t === 'start' && m.mode === 'adventure');
    // Reach in and end the game, with a score.
    const room = [...rooms.values()].find((r) => r.kind === 'adventure');
    room.game.score = 4321;
    room.game.players[0].stats.score = 4321;
    room.game.over = true;
    await a.next((m) => m.t === 'adventureOver');
    const lb = await a.next((m) => m.t === 'leaderboard');
    assert.strictEqual(lb.rank, 1);
    assert.strictEqual(lb.top[0].name, 'Ann');
    assert.strictEqual(lb.top[0].score, 4321);
    assert.strictEqual(lb.top[0].from, 3);
    assert.strictEqual(lb.top[0].players, 1);
    const after = await (await fetch(`http://127.0.0.1:${port}/api/leaderboard`)).json();
    assert.strictEqual(after.scores.length, 1);
    assert.strictEqual(after.scores[0].score, 4321);
    // That was a solo game: the two-player board is still empty.
    const pairs = await (await fetch(`http://127.0.0.1:${port}/api/leaderboard?players=2`)).json();
    assert.strictEqual(pairs.players, 2);
    assert.deepStrictEqual(pairs.scores, []);
  });
});

test('a game together: each player goes on the board for that size, with their own score', async () => {
  await withServer(async (port, connect) => {
    const a = await connect();
    const b = await connect();
    a.send({ t: 'hello', name: 'Ann' });
    a.send({ t: 'adventure', level: 0 });
    const room = await a.next((m) => m.t === 'room');
    b.send({ t: 'hello', name: 'Bob' });
    b.send({ t: 'join', code: room.code });
    await a.next((m) => m.t === 'room' && m.players.length === 2);
    a.send({ t: 'start' });
    await a.next((m) => m.t === 'start' && m.mode === 'adventure');
    const r = [...rooms.values()].find((x) => x.kind === 'adventure' && x.game);
    r.game.score = 1000;
    r.game.players[0].stats.score = 700;
    r.game.players[1].stats.score = 250;
    r.game.over = true;
    // Each player hears where they came, with their own score.
    const la = await a.next((m) => m.t === 'leaderboard');
    const lb = await b.next((m) => m.t === 'leaderboard');
    assert.strictEqual(lb.players, 2);
    assert.strictEqual(la.rank, 1);
    assert.strictEqual(lb.rank, 2);
    assert.deepStrictEqual(lb.top.map((e) => [e.name, e.score, e.with]), [['Ann', 700, ['Bob']], ['Bob', 250, ['Ann']]]);
    const pairs = await (await fetch(`http://127.0.0.1:${port}/api/leaderboard?players=2`)).json();
    assert.deepStrictEqual(pairs.scores.map((e) => e.name), ['Ann', 'Bob']);
    const solo = await (await fetch(`http://127.0.0.1:${port}/api/leaderboard`)).json();
    assert.deepStrictEqual(solo.scores, []);
  });
});

test('save & quit: your place is kept, and carrying on uses it up', async () => {
  await withServer(async (port, connect) => {
    const guest = 'abcdef0123456789abcdef';
    const a = await connect();
    a.send({ t: 'hello', name: 'Ann', guest });
    assert.strictEqual((await a.next((m) => m.t === 'save')).save, null, 'nothing saved yet');
    a.send({ t: 'adventure', solo: true, level: 1 });
    await a.next((m) => m.t === 'start' && m.mode === 'adventure');
    const room = [...rooms.values()].find((r) => r.kind === 'adventure');
    room.game.score = 777; // what the level started with
    room.game.checkpoint.score = 777;
    // Pausing, on your own, stops the game.
    a.send({ t: 'pause', on: true });
    await new Promise((r) => setTimeout(r, 50));
    const t0 = room.game.tick;
    await new Promise((r) => setTimeout(r, 100));
    assert.strictEqual(room.game.tick, t0, 'paused');
    a.send({ t: 'saveQuit' });
    const saved = await a.next((m) => m.t === 'saved');
    assert.ok(saved.ok);
    assert.strictEqual(saved.save.level, 1);
    assert.strictEqual(saved.save.score, 777);
    assert.ok(![...rooms.values()].includes(room), 'out of the adventure');

    // Another day, another connection: the lobby hears about the save.
    const b = await connect();
    b.send({ t: 'hello', name: 'Ann', guest });
    const got = await b.next((m) => m.t === 'save');
    assert.strictEqual(got.save.level, 1);
    b.send({ t: 'resume', solo: true });
    const start = await b.next((m) => m.t === 'start' && m.mode === 'adventure');
    assert.ok(start);
    const again = [...rooms.values()].find((r) => r.kind === 'adventure' && r.players.length);
    assert.strictEqual(again.game.level, 1);
    assert.strictEqual(again.game.score, 777);
    // Used up: it isn't there to carry on from twice.
    const c = await connect();
    c.send({ t: 'hello', name: 'Ann', guest });
    assert.strictEqual((await c.next((m) => m.t === 'save')).save, null);
  });
});

test("one guest's save isn't another's; a signed-in player's goes with their account", async () => {
  await withServer(async (port, connect) => {
    const a = await connect('userjwt=Kim');
    a.send({ t: 'hello', name: 'whatever' });
    await a.next((m) => m.t === 'save');
    a.send({ t: 'adventure', solo: true, level: 0 });
    await a.next((m) => m.t === 'start' && m.mode === 'adventure');
    a.send({ t: 'saveQuit' });
    assert.ok((await a.next((m) => m.t === 'saved')).ok);
    const other = await connect();
    other.send({ t: 'hello', name: 'Kim', guest: 'zzzzzzzzzzzzzzzzzzzz' });
    assert.strictEqual((await other.next((m) => m.t === 'save')).save, null);
    const kim = await connect('userjwt=Kim');
    kim.send({ t: 'hello', name: 'x' });
    assert.strictEqual((await kim.next((m) => m.t === 'save')).save.level, 0);
  });
});

test('total points: games, quits and saves all add up, and nothing counts twice', async () => {
  await withServer(async (port, connect) => {
    const total = async () => (await (await fetch(`http://127.0.0.1:${port}/api/leaderboard?players=total`)).json()).scores;
    const until = async (want) => {
      for (let k = 0; k < 100 && JSON.stringify(await total()) !== JSON.stringify(want); k++) await new Promise((r) => setTimeout(r, 20));
      assert.deepStrictEqual(await total(), want);
    };
    const running = () => [...rooms.values()].find((r) => r.kind === 'adventure' && r.game && !r.game.over).game;
    const started = (c) => c.next((m) => m.t === 'start' && m.mode === 'adventure');
    const a = await connect('userjwt=Kim');
    // A game that ends.
    a.send({ t: 'adventure', solo: true, level: 0 });
    await started(a);
    running().players[0].stats.score = 500;
    running().over = true;
    await a.next((m) => m.t === 'leaderboard');
    await until([{ name: 'Kim', score: 500 }]);
    // One they quit.
    a.send({ t: 'adventure', solo: true, level: 0 });
    await started(a);
    running().players[0].stats.score = 40;
    a.send({ t: 'leave' });
    await until([{ name: 'Kim', score: 540 }]);
    // One they save with 300 (200 of it from before the level), and carry on to 1000.
    a.send({ t: 'adventure', solo: true, level: 0 });
    await started(a);
    const g = running();
    g.score = 300;
    g.players[0].stats.score = 300;
    g.checkpoint.score = 200;
    g.checkpoint.mine = [200];
    a.send({ t: 'saveQuit' });
    assert.ok((await a.next((m) => m.t === 'saved')).ok);
    await until([{ name: 'Kim', score: 840 }]);
    a.send({ t: 'resume', solo: true });
    await started(a);
    assert.strictEqual(running().players[0].stats.score, 200);
    running().players[0].stats.score = 1000;
    running().over = true;
    await a.next((m) => m.t === 'leaderboard');
    await until([{ name: 'Kim', score: 1640 }]);
    // Leaving after it's over adds nothing more; nor does playing again start from there.
    a.send({ t: 'rematch' });
    await started(a);
    running().players[0].stats.score = 10;
    a.send({ t: 'leave' });
    await until([{ name: 'Kim', score: 1650 }]);
  });
});

test('total points: someone who leaves a team game keeps theirs, once', async () => {
  await withServer(async (port, connect) => {
    const a = await connect('userjwt=Ann');
    const b = await connect('userjwt=Bob');
    a.send({ t: 'adventure', level: 0 });
    const { code } = await a.next((m) => m.t === 'room');
    b.send({ t: 'join', code });
    await a.next((m) => m.t === 'room' && m.players.length === 2);
    a.send({ t: 'start' });
    await a.next((m) => m.t === 'start');
    const g = rooms.get(code).game;
    g.players[0].stats.score = 700;
    g.players[1].stats.score = 250;
    b.send({ t: 'leave' });
    await a.next((m) => m.t === 'playerLeft');
    g.over = true;
    await a.next((m) => m.t === 'leaderboard');
    const { scores } = await (await fetch(`http://127.0.0.1:${port}/api/leaderboard?players=total`)).json();
    assert.deepStrictEqual(scores, [{ name: 'Ann', score: 700 }, { name: 'Bob', score: 250 }]);
  });
});

test('Rivals: saved, carried on and on the leaderboards like any adventure', async () => {
  await withServer(async (port, connect) => {
    const a = await connect('userjwt=Ann');
    const b = await connect('userjwt=Bob');
    const pair = async (first) => {
      a.send(first);
      const room = await a.next((m) => m.t === 'room');
      assert.strictEqual(room.versus, true);
      b.send({ t: 'join', code: room.code });
      await a.next((m) => m.t === 'room' && m.players.length === 2);
      a.send({ t: 'start' });
      await a.next((m) => m.t === 'start' && m.mode === 'adventure');
      await b.next((m) => m.t === 'start');
      const g = rooms.get(room.code).game;
      assert.strictEqual(g.versus, true);
      return g;
    };
    await pair({ t: 'adventure', versus: true, level: 1 });
    a.send({ t: 'saveQuit' });
    const saved = await a.next((m) => m.t === 'saved');
    assert.strictEqual(saved.ok, true);
    assert.strictEqual(saved.save.versus, true);
    const g = await pair({ t: 'resume' });
    assert.strictEqual(g.level, 1);
    g.players[0].stats.score = 700;
    g.players[1].stats.score = 250;
    g.over = true;
    assert.strictEqual((await a.next((m) => m.t === 'leaderboard')).rank, 1);
    const board = async (n) => (await (await fetch(`http://127.0.0.1:${port}/api/leaderboard?players=${n}`)).json()).scores.map((e) => [e.name, e.score]);
    assert.deepStrictEqual(await board(2), [['Ann', 700], ['Bob', 250]]);
    assert.deepStrictEqual(await board('total'), [['Ann', 700], ['Bob', 250]]);
  });
});

// Every game's logo has the Cheetah Moon in it: a gold moon with a cheetah's
// dark spots (ADDING_A_GAME.md, "The Cheetah Moon").
test('the icon has the Cheetah Moon in it', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const svg = fs.readFileSync(path.join(__dirname, '..', 'public', 'icon.svg'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const moon = /<g class="cheetah-moon"[^>]*>([\s\S]*?)<\/g>/.exec(svg);
  assert.ok(moon, 'icon.svg needs a <g class="cheetah-moon">');
  const shapes = moon[1].match(/<(circle|ellipse|path)\b/g) || [];
  assert.ok(shapes.length >= 4, 'the Cheetah Moon is a moon and at least three spots');
});
