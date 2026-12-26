'use strict';

// A fight between two phones on the same Wi-Fi: the server introduces them,
// follows the fight the host's phone runs, and takes it over if need be.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const WebSocket = require('ws');
const { createServer, rooms } = require('../server.js');
const Game = require('../public/game.js');

const auth = { player: async () => null, loginUrl: () => '/', guestSeen() {} };
const later = (ms) => new Promise((r) => { setTimeout(r, ms); });

function client(port, name) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const inbox = [];
  const send = (m) => ws.send(JSON.stringify(m));
  ws.on('message', (d) => inbox.push(JSON.parse(d)));
  ws.on('open', () => send({ t: 'hello', name }));
  return {
    ws, send, inbox,
    count: (t) => inbox.filter((m) => m.t === t).length,
    async next(t, pred = () => true) {
      for (let n = 0; n < 300; n++) {
        const i = inbox.findIndex((m) => m.t === t && pred(m));
        if (i >= 0) return inbox.splice(i, 1)[0];
        await later(10);
      }
      throw new Error(`timed out waiting for '${t}'`);
    },
  };
}

/** Two people in a private room, the first its host. */
async function withTwo(fn) {
  const server = createServer({ auth });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  const { port } = server.address();
  const all = [];
  const join = async (name, code) => {
    const c = client(port, name);
    all.push(c);
    await new Promise((r) => { c.ws.once('open', r); });
    c.send(code ? { t: 'join', code } : { t: 'create' });
    c.room = await c.next('room');
    return c;
  };
  try {
    const a = await join('Ann');
    const b = await join('Ben', a.room.code);
    await fn({ a, b, join, room: rooms.get(a.room.code) });
  } finally {
    all.forEach((c) => c.ws.terminate());
    await new Promise((r) => { server.close(r); });
  }
}

test('two people in a private room are introduced, and nobody else', async () => {
  await withTwo(async ({ a, b, join }) => {
    assert.strictEqual((await a.next('pair')).lead, true);
    assert.strictEqual((await b.next('pair')).lead, false);
    a.send({ t: 'peer', sdp: { type: 'offer', sdp: 'x'.repeat(2000) } });
    assert.strictEqual((await b.next('peer')).sdp.type, 'offer');
    const c = await join('Cat', a.room.code);
    assert.ok((await a.next('pair')).off);
    assert.ok((await b.next('pair')).off);
    a.send({ t: 'peer', candidate: { candidate: 'secret' } });
    await later(100);
    assert.strictEqual(b.count('peer') + c.count('peer') + c.count('pair'), 0);
    c.send({ t: 'leave' }); // two again
    assert.strictEqual((await a.next('pair')).lead, true);
    a.send({ t: 'addBot', level: 'easy' });
    assert.ok((await a.next('pair')).off);
  });
});

test('connected, the fight is the host phone\'s, and the server follows it to the end', async () => {
  await withTwo(async ({ a, b, room }) => {
    b.send({ t: 'direct', on: true }); // not the host: no
    await later(50);
    assert.ok(!room.direct);
    a.send({ t: 'direct', on: true });
    a.send({ t: 'start' });
    const start = await a.next('start');
    assert.deepStrictEqual((await b.next('start')).direct, start.direct);
    const g = Game.createGame(start.names, start.direct);
    for (let n = 0; n < 40; n++) {
      const news = [];
      if (n % 10 === 0) {
        const held = { t: 'input', right: n % 20 === 0, left: n % 20 !== 0, aim: 'body' };
        for (const seat of [0, 1]) { news.push([g.tick, held, seat]); Game.setHeld(g, seat, held); }
      }
      for (let k = 0; k < 4; k++) Game.step(g);
      a.send({ t: 'ran', to: g.tick, news, ...(g.tick % 60 === 0 ? { sum: [g.tick, Game.gist(g)] } : {}) });
      await later(66);
    }
    await later(200);
    assert.strictEqual(room.game.tick, g.tick);
    assert.strictEqual(Game.gist(room.game), Game.gist(g));
    assert.strictEqual(a.count('state') + b.count('state') + a.count('takeOver'), 0);
    // Straight to the last bell, to see how it ends.
    room.game.phase = 'matchEnd';
    assert.strictEqual((await b.next('state')).s.phase, 'matchEnd');
    a.send({ t: 'rematch' });
    b.send({ t: 'rematch' });
    assert.ok((await b.next('start')).direct, 'and so is the rematch');
  });
});

test('the server takes the fight over when the phones lose each other, or the host\'s goes quiet', async () => {
  await withTwo(async ({ a, b, room }) => {
    a.send({ t: 'direct', on: true });
    a.send({ t: 'start' });
    await b.next('start');
    b.send({ t: 'direct', on: false });
    for (const p of [a, b]) { await p.next('takeOver'); await p.next('state', (m) => m.s.tick > 5); }
    assert.ok(!room.direct);
    b.send({ t: 'input', right: true });
    await later(50);
    assert.ok(room.game.inputs[1].right, 'presses come here again');
  });
  await withTwo(async ({ a, b }) => {
    a.send({ t: 'direct', on: true });
    a.send({ t: 'start' });
    await b.next('takeOver');
    await b.next('state');
  });
});

test('one of the two leaving ends it, as ever', async () => {
  await withTwo(async ({ a, b }) => {
    a.send({ t: 'direct', on: true });
    a.send({ t: 'start' });
    await b.next('start');
    a.send({ t: 'leave' });
    await b.next('opponentLeft');
    assert.ok(b.inbox.some((m) => m.t === 'pair' && m.off));
  });
});

test('a fight is all decided by its seed and what\'s pressed', () => {
  const fight = () => {
    const g = Game.createGame(['Ann', 'Ben'], { fists: true, seed: 12345 });
    for (let n = 0; n < 6000; n++) {
      if (n % 7 === 0) Game.pressAction(g, n % 2, n % 3 ? 'punch' : 'kick');
      if (n % 40 === 0) Game.setHeld(g, (n / 40) % 2, { right: n % 80 === 0, left: n % 120 === 0 });
      Game.step(g);
    }
    return Game.gist(g);
  };
  assert.strictEqual(fight(), fight());
  for (const file of ['game.js', 'adventure.js', 'coop.js']) {
    const text = fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8');
    assert.doesNotMatch(text.replace(': Math.random :', ''), /Math\.random\b(?! : seeded)|Date\.now|performance\.now/, file);
  }
});
