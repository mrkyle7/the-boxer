'use strict';

// Casting to a TV: the phone (public/cast.js) gives a Chromecast's page
// (public/tv.html, tv.js) a key, and the TV watches that phone's game.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const WebSocket = require('ws');
const { createServer, rooms } = require('../server.js');
const Adventure = require('../public/adventure.js');
const { createScores } = require('../scores.js');
const { createSaves } = require('../saves.js');

const PUBLIC = path.join(__dirname, '..', 'public');
const read = (file) => fs.readFileSync(path.join(PUBLIC, file), 'utf8');
const auth = { player: async () => null, loginUrl: () => '/', guestSeen() {} };

function client(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  let inbox = [];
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
    forget: () => { inbox = []; },
    seen: (t) => inbox.some((m) => m.t === t),
    next(t, pred = () => true, ms = 3000) {
      const wanted = (m) => m.t === t && pred(m);
      const i = inbox.findIndex(wanted);
      if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
      return new Promise((resolve, reject) => {
        waiters.push({ pred: wanted, resolve });
        setTimeout(() => reject(new Error(`timed out waiting for '${t}'`)), ms).unref();
      });
    },
  };
}

async function withServer(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boxer-cast-'));
  const server = createServer({ auth, scores: createScores({ file: path.join(dir, 'board.json') }), saves: createSaves({ dir: path.join(dir, 'saves') }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const clients = [];
  const connect = async () => { const c = client(port); clients.push(c); await c.open(); return c; };
  /** A phone casting, and its key. */
  const phone = async () => { const c = await connect(); c.send({ t: 'tv' }); c.key = (await c.next('tvKey')).key; return c; };
  const tv = async (...phones) => { const c = await connect(); c.send({ t: 'watch', keys: phones.map((p) => p.key) }); await c.next('watching'); return c; };
  try {
    await fn({ port, connect, phone, tv });
  } finally {
    clients.forEach((c) => c.ws.terminate());
    await new Promise((r) => server.close(r));
  }
}

test('the TV shows the phone\'s game from start to finish', async () => {
  await withServer(async ({ phone, tv }) => {
    const p = await phone();
    const t = await tv(p);
    await t.next('home');
    await p.next('onTv', (m) => m.on);
    p.send({ t: 'hello', name: 'Ada' });
    p.send({ t: 'bot', level: 'easy' });
    assert.strictEqual((await t.next('start')).names[0], 'Ada');
    assert.strictEqual((await t.next('state')).s.fighters.length, 2);
    p.send({ t: 'pause', on: true });
    await t.next('paused', (m) => m.on);
    p.send({ t: 'pause', on: false });
    await t.next('paused', (m) => !m.on);
    p.send({ t: 'leave' });
    await t.next('home');
  });
});

test('a TV that joins part way through is caught up, even when paused', async () => {
  await withServer(async ({ phone, tv }) => {
    const p = await phone();
    p.send({ t: 'adventure', solo: true, level: 2 });
    await p.next('state');
    p.send({ t: 'pause', on: true });
    p.send({ t: 'ping', id: 1 });
    await p.next('pong');
    const t = await tv(p);
    assert.strictEqual((await t.next('start')).mode, 'adventure');
    assert.strictEqual((await t.next('state')).s.level, 2);
    await t.next('paused', (m) => m.on);
  });
});

test('one TV, several phones: those in the game it shows are controllers, and others keep their picture', async () => {
  await withServer(async ({ phone, tv }) => {
    const [a, b, c] = [await phone(), await phone(), await phone()];
    const t = await tv(a, b, c);
    a.send({ t: 'create' });
    const { code } = await t.next('room');
    b.send({ t: 'join', code });
    await t.next('room', (m) => m.players.length === 2);
    await b.next('onTv', (m) => m.on);
    c.send({ t: 'adventure', solo: true });
    await c.next('start');
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(!c.seen('onTv') || !(await c.next('onTv')).on, 'the third has their own game: not on the TV');
    assert.ok(!t.seen('start'), 'and the TV stays with the first');
    // The first goes: on to the next one with a game on.
    a.send({ t: 'leave' });
    await t.next('room', (m) => m.players.length === 1);
    b.send({ t: 'leave' });
    await t.next('start', (m) => m.mode === 'adventure');
    await c.next('onTv', (m) => m.on);
  });
});

test('when the TV goes, the phone gets its picture back; when the phone goes, the TV goes home', async () => {
  await withServer(async ({ phone, tv }) => {
    const p = await phone();
    let t = await tv(p);
    p.send({ t: 'bot', level: 'easy' });
    await p.next('onTv', (m) => m.on);
    t.ws.close();
    await p.next('onTv', (m) => !m.on);
    t = await tv(p);
    await t.next('start');
    t.forget();
    p.ws.close();
    await t.next('home');
  });
});

test('a TV that falls behind misses pictures instead of running late, and its phone hears how it is doing', async () => {
  await withServer(async ({ phone, tv }) => {
    const p = await phone();
    const t = await tv(p);
    let had = 0;
    t.ws.on('message', (d) => { if (JSON.parse(d).t === 'state') had++; });
    p.send({ t: 'adventure', solo: true });
    await new Promise((r) => setTimeout(r, 700));
    assert.strictEqual(had, 10, 'no more until it says it has had some');
    t.send({ t: 'got', n: had, fps: 30, size: 65 });
    const pace = await p.next('tvPace');
    assert.strictEqual(pace.fps, 30);
    assert.ok(pace.lag >= 0);
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(had > 10);
    t.send({ t: 'got', n: 1e9 }); // nonsense is ignored
    await new Promise((r) => setTimeout(r, 500));
    assert.strictEqual(had, 20);
  });
});

test('a TV hears whose picture to ask for, and needs little from the server while it shows it', async () => {
  await withServer(async ({ phone, tv }) => {
    const p = await phone();
    const t = await tv(p);
    assert.strictEqual((await t.next('lead')).key, p.key);
    let had = 0;
    t.ws.on('message', (d) => {
      if (JSON.parse(d).t === 'state') t.send({ t: 'got', n: ++had });
    });
    t.send({ t: 'video', on: true });
    p.send({ t: 'adventure', solo: true });
    await new Promise((r) => setTimeout(r, 1200));
    assert.ok(had >= 1 && had <= 5, `a couple a second, not ${had}`);
    // The picture stopped coming: it's drawing the game itself again.
    had = 0;
    t.send({ t: 'video', on: false });
    await new Promise((r) => setTimeout(r, 800));
    assert.ok(had >= 10, `plenty to draw from, not ${had}`);
  });
});

// Running ahead: casting on your own, the phone plays the game itself and the
// server plays the same one along behind it.
async function runAhead(p, options = {}) {
  p.send({ t: 'adventure', solo: true, ahead: true, ...options });
  const start = await p.next('start');
  const g = Adventure.createGame(start.names, start.ahead);
  let news = [];
  const press = (msg) => {
    news.push([g.tick, msg]);
    if (msg.t === 'input') Adventure.setHeld(g, 0, msg);
    else Adventure.pressAction(g, 0, msg.a);
  };
  const run = (ticks) => {
    let sum;
    for (let n = 0; n < ticks; n++) {
      if (g.tick % 40 === 0) press({ t: 'action', a: ['jump', 'punch', 'kick'][(g.tick / 40) % 3] });
      Adventure.step(g);
      if (g.tick % 60 === 0) sum = [g.tick, Adventure.gist(g)];
    }
    p.send({ t: 'ran', to: g.tick, news, sum });
    news = [];
  };
  return { g, press, run };
}
const later = (ms) => new Promise((r) => { setTimeout(r, ms); });

test('a phone casting a solo adventure runs it itself, and the server keeps the same game and its score', async () => {
  await withServer(async ({ phone, tv }) => {
    const p = await phone();
    const t = await tv(p);
    const { g, press, run } = await runAhead(p);
    const room = [...rooms.values()].find((r) => r.ahead);
    press({ t: 'input', right: true });
    for (let n = 0; n < 40; n++) { run(4); await later(66); }
    await later(200);
    assert.strictEqual(room.game.tick, g.tick);
    assert.strictEqual(Adventure.gist(room.game), Adventure.gist(g));
    assert.ok(room.game.players[0].x > 150, 'it moved');
    assert.ok(room.ahead, 'they agreed all the way');
    assert.ok(!p.seen('state'), 'the phone has no need of the news');
    await t.next('state'); // the TV might
  });
});

test('running ahead is no faster than real time, and only until the two games disagree', async () => {
  await withServer(async ({ phone }) => {
    const p = await phone();
    const { run } = await runAhead(p);
    const room = [...rooms.values()].find((r) => r.ahead);
    run(3000);
    await later(300);
    assert.ok(room.game.tick < 120, `not ${room.game.tick} ticks in 0.3 seconds`);
    p.send({ t: 'leave' });

    const q = await phone();
    const other = await runAhead(q);
    other.g.score = 1e6; // nice try
    other.run(60);
    await q.next('takeOver');
    await q.next('state', (m) => m.s.score === 0 && m.s.tick > 60);
  });
});

test('only a solo adventure that asks can be run ahead', async () => {
  await withServer(async ({ phone }) => {
    const p = await phone();
    p.send({ t: 'adventure', solo: true });
    assert.ok(!(await p.next('start')).ahead);
    p.send({ t: 'ran', to: 5000, news: [] });
    p.send({ t: 'adventure', ahead: true }); // with friends
    await p.next('room');
    p.send({ t: 'start' });
    assert.ok(!(await p.next('start')).ahead);
    p.send({ t: 'adventure', solo: true, ahead: true });
    await p.next('start');
    for (const news of [null, 'x', [null], [[1]], [['a', {}]], [[0, 5]], [[0, { t: 'nope' }]]]) p.send({ t: 'ran', to: 10, news, sum: 7 });
    p.send({ t: 'saveQuit' });
    await p.next('saved');
  });
});

test('a TV only watches, and only with a key', async () => {
  await withServer(async ({ connect, phone, tv }) => {
    const stranger = await connect();
    stranger.send({ t: 'watch', keys: ['nope', { a: 1 }, null] });
    assert.strictEqual((await stranger.next('watching')).missing.length, 3);
    const p = await phone();
    assert.match(p.key, /^[0-9a-f]{32}$/);
    const t = await tv(p);
    p.send({ t: 'adventure', solo: true });
    await t.next('state');
    assert.ok(!stranger.seen('start') && !stranger.seen('state'));
    const [room] = [...rooms.values()];
    assert.strictEqual(room.players.length, 1);
    t.send({ t: 'action', a: 'punch' });
    t.send({ t: 'leave' });
    t.send({ t: 'ping', id: 1 });
    await t.next('pong');
    assert.strictEqual(room.players.length, 1);
    assert.ok(rooms.has(room.code));
  });
});

test('the TV page and everything on it is served', async () => {
  await withServer(async ({ port }) => {
    const base = `http://127.0.0.1:${port}`;
    const page = await (await fetch(`${base}/tv.html`)).text();
    assert.match(page, /cast_receiver_framework\.js/);
    const files = [...page.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]);
    assert.ok(files.includes('/tv.js') && files.includes('/tv.css'));
    files.push(`/${/new Worker\('([^']+)'\)/.exec(read('cast.js'))[1]}`);
    for (const file of files) assert.strictEqual((await fetch(base + file)).status, 200, file);
  });
});

test('phone and TV talk on the same channel, and the app ID is one, or empty', () => {
  const channel = (file) => /'(urn:x-cast:[^']+)'/.exec(read(file))[1];
  assert.strictEqual(channel('cast.js'), channel('tv.js'));
  assert.match(read('cast.js'), /const APP_ID = '([0-9A-F]{8})?';/);
});

test('no two things on a page share an id', () => {
  const ids = ['index.html', 'tv.html'].flatMap((page) => [...read(page).matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
  assert.deepStrictEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
});
