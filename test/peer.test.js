'use strict';

// Friends on the same Wi-Fi: the server introduces their phones, follows the
// game the host's phone runs, and takes it over if need be.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const WebSocket = require('ws');
const { createServer, rooms } = require('../server.js');
const { createScores } = require('../scores.js');
const Game = require('../public/game.js');
const Bot = require('../public/bot.js');
const Adventure = require('../public/adventure.js');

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

/** People in a private room, the first its host. */
async function withRoom(names, kind, fn) {
  const server = createServer({ auth, scores: createScores({ file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'boxer-peer-')), 'board.json') }) });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  const { port } = server.address();
  const all = [];
  let code = null;
  const join = async (name) => {
    const c = client(port, name);
    all.push(c);
    await new Promise((r) => { c.ws.once('open', r); });
    c.send(code ? { t: 'join', code } : kind);
    code = (await c.next('room')).code;
    return c;
  };
  try {
    const people = [];
    for (const name of names) people.push(await join(name));
    await fn(people, rooms.get(code), join);
  } finally {
    all.forEach((c) => c.ws.terminate());
    await new Promise((r) => { server.close(r); });
  }
}
const FIGHT = { t: 'create' };
const TEAM = { t: 'adventure' };
const idsOf = (room) => room.group.slice(1).map((p) => p.pid);

/** The host's phone: runs the game as public/peer.js and ahead.js do. */
function running(phone, start) {
  const options = start.direct || start.ahead;
  const sim = start.mode === 'adventure' ? Adventure : Game;
  const g = sim.createGame(start.names, options);
  const bots = (options.bots || []).map((level) => level && Bot.createBot(level, g.random));
  let news = [];
  return {
    g, sim,
    press(msg, seat = options.lead) {
      news.push([g.tick, msg, seat]);
      if (msg.t === 'input') sim.setHeld(g, seat, msg);
      else if (msg.t === 'action') sim.pressAction(g, seat, msg.a);
      else if (msg.t === 'gone') (sim.removePlayer || sim.removeFighter)(g, seat);
    },
    async run(times) {
      for (let n = 0; n < times; n++) {
        for (let k = 0; k < 4; k++) {
          bots.forEach((bot, i) => { if (bot) Bot.botTick(g, i, bot); });
          sim.step(g);
        }
        phone.send({ t: 'ran', to: g.tick, news, ...(g.tick % 60 === 0 ? { sum: [g.tick, sim.gist(g)] } : {}) });
        news = [];
        await later(66);
      }
      await later(150);
    },
  };
}
const agree = (room, game) => {
  assert.strictEqual(room.game.tick, game.g.tick);
  assert.strictEqual(game.sim.gist(room.game), game.sim.gist(game.g));
  assert.ok(room.ahead, 'still run by the phone');
};

test('everyone in a private room is introduced to the host, and nobody to anyone else', async () => {
  await withRoom(['Ann', 'Ben'], FIGHT, async ([a, b], room, join) => {
    const first = await a.next('pair');
    assert.strictEqual(first.lead, true);
    assert.strictEqual(first.to.length, 1);
    const [host] = (await b.next('pair')).to;
    a.send({ t: 'peer', to: first.to[0], sdp: { type: 'offer', sdp: 'x'.repeat(2000) } });
    const got = await b.next('peer');
    assert.strictEqual(got.from, host);
    assert.strictEqual(got.sdp.type, 'offer');
    const c = await join('Cat');
    const both = (await a.next('pair')).to;
    assert.strictEqual(both.length, 2);
    assert.deepStrictEqual((await c.next('pair')).to, [host]);
    b.send({ t: 'peer', to: both[1], candidate: { candidate: 'secret' } }); // not to each other
    await later(80);
    assert.strictEqual(c.count('peer') + b.count('pair'), 0);
    // The host goes: the next one's the host.
    a.send({ t: 'leave' });
    assert.ok((await a.next('pair')).off);
    assert.strictEqual((await b.next('pair')).lead, true);
    assert.strictEqual((await c.next('pair')).lead, false);
    // Nothing for a stranger in a quick match.
    c.send({ t: 'quick' });
    a.send({ t: 'quick' });
    await a.next('start');
    await later(50);
    assert.strictEqual(a.count('pair'), 0);
  });
});

test('they play this way only when the host says everybody is connected', async () => {
  await withRoom(['Ann', 'Ben'], FIGHT, async ([a, b], room, join) => {
    const with1 = idsOf(room);
    b.send({ t: 'direct', on: true, with: with1 }); // not the host
    await later(50);
    assert.ok(!room.direct);
    a.send({ t: 'direct', on: true, with: with1 });
    assert.strictEqual((await b.next('direct')).on, true);
    await join('Cat');
    assert.strictEqual((await b.next('direct')).on, false);
    a.send({ t: 'direct', on: true, with: with1 }); // sent before it heard about Cat
    await later(50);
    assert.ok(!room.direct);
    a.send({ t: 'start' });
    assert.ok(!(await a.next('start')).direct);
  });
});

test('two fighters: the host phone runs it, and the server follows to the end and into the rematch', async () => {
  await withRoom(['Ann', 'Ben'], FIGHT, async ([a, b], room) => {
    a.send({ t: 'direct', on: true, with: idsOf(room) });
    a.send({ t: 'start' });
    const game = running(a, await a.next('start'));
    assert.deepStrictEqual((await b.next('start')).direct, { seed: game.g.random.seed, lead: 0 });
    for (const right of [true, false]) {
      for (const seat of [0, 1]) game.press({ t: 'input', right, left: !right, aim: 'body' }, seat);
      await game.run(18);
    }
    agree(room, game);
    assert.strictEqual(a.count('state') + b.count('state') + a.count('takeOver'), 0);
    room.game.phase = 'matchEnd';
    const end = await b.next('state');
    assert.ok(end.last && end.s.phase === 'matchEnd');
    a.send({ t: 'rematch' });
    b.send({ t: 'rematch' });
    assert.ok((await b.next('start')).direct);
  });
});

test('three people and a bot in the ring, and one leaves', async () => {
  await withRoom(['Ann', 'Ben', 'Cat'], FIGHT, async ([a, b, c], room) => {
    a.send({ t: 'addBot', level: 'hard' });
    a.send({ t: 'direct', on: true, with: idsOf(room) });
    a.send({ t: 'start' });
    const start = await a.next('start');
    assert.deepStrictEqual(start.direct.bots, [null, null, null, 'hard']);
    assert.deepStrictEqual(start.direct.ids.slice(1, 3), idsOf(room));
    const game = running(a, start);
    game.press({ t: 'input', right: true }, 2);
    await game.run(35); // past the countdown, so the bot's at it
    agree(room, game);
    c.send({ t: 'leave' });
    const { seat } = await a.next('playerLeft');
    assert.strictEqual(seat, 2);
    assert.ok(!room.game.fighters[2].left, 'when the phone running it says');
    game.press({ t: 'gone' }, seat);
    game.press({ t: 'gone' }, 1); // Ben's still here
    game.g.fighters[1].left = false;
    await game.run(1);
    assert.ok(room.game.fighters[2].left);
    assert.ok(!room.game.fighters[1].left);
    assert.strictEqual(b.count('takeOver'), 0);
  });
});

test('a team of four on an adventure: one leaves, then the host, and the server takes over', async () => {
  await withRoom(['Ann', 'Ben', 'Cat', 'Dan'], TEAM, async ([a, b, c, d], room) => {
    a.send({ t: 'direct', on: true, with: idsOf(room) });
    a.send({ t: 'start' });
    const game = running(a, await a.next('start'));
    assert.ok((await d.next('start')).direct);
    for (const seat of [0, 1, 2, 3]) game.press({ t: 'input', right: true }, seat);
    await game.run(35);
    agree(room, game);
    assert.ok(room.game.players[3].x > 300);
    d.send({ t: 'leave' });
    game.press({ t: 'gone' }, (await a.next('playerLeft')).seat);
    await game.run(15);
    agree(room, game);
    assert.ok(room.game.players[3].left);
    a.send({ t: 'leave' });
    for (const p of [b, c]) { await p.next('takeOver'); await p.next('state', (m) => m.s.tick > game.g.tick + 5); }
    assert.ok(room.game.players[0].left);
    assert.ok(!room.game.players[1].left);
  });
});

test('Rivals too', async () => {
  await withRoom(['Ann', 'Ben', 'Cat'], { t: 'adventure', versus: true }, async ([a], room) => {
    a.send({ t: 'direct', on: true, with: idsOf(room) });
    a.send({ t: 'start' });
    const start = await a.next('start');
    assert.ok(start.direct.versus);
    const game = running(a, start);
    game.press({ t: 'action', a: 'punch' }, 1);
    await game.run(15);
    agree(room, game);
  });
});

test('the server takes it over when somebody is lost, or the host phone goes quiet', async () => {
  await withRoom(['Ann', 'Ben'], FIGHT, async ([a, b], room) => {
    a.send({ t: 'direct', on: true, with: idsOf(room) });
    a.send({ t: 'start' });
    await b.next('start');
    b.send({ t: 'direct', on: false });
    for (const p of [a, b]) { await p.next('takeOver'); await p.next('state', (m) => m.s.tick > 5); }
    assert.ok(!room.direct);
    b.send({ t: 'input', right: true });
    await later(50);
    assert.ok(room.game.inputs[1].right, 'presses come here again');
  });
  await withRoom(['Ann', 'Ben', 'Cat'], TEAM, async ([a, b, c], room) => {
    a.send({ t: 'direct', on: true, with: idsOf(room) });
    a.send({ t: 'start' });
    await c.next('takeOver');
    await b.next('state');
  });
});

test('one of two fighters leaving ends it, as ever', async () => {
  await withRoom(['Ann', 'Ben'], FIGHT, async ([a, b], room) => {
    a.send({ t: 'direct', on: true, with: idsOf(room) });
    a.send({ t: 'start' });
    await b.next('start');
    a.send({ t: 'leave' });
    await b.next('opponentLeft');
    await b.next('pair', (m) => m.off);
  });
});

test('alone against bots, a phone on a TV runs the fight, and pausing leaves it be', async () => {
  await withRoom(['Ann'], FIGHT, async ([a], room) => {
    a.send({ t: 'addBot', level: 'medium' });
    a.send({ t: 'start', ahead: true });
    const start = await a.next('start');
    assert.ok(start.ahead && start.pausable);
    const game = running(a, start);
    await game.run(35);
    agree(room, game);
    a.send({ t: 'pause', on: true });
    await later(2300);
    assert.strictEqual(a.count('takeOver'), 0);
    a.send({ t: 'bot', level: 'easy' });
    assert.ok(!(await a.next('start')).ahead, 'not unless it asks');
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
  for (const file of ['game.js', 'bot.js', 'adventure.js', 'coop.js']) {
    const text = fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8');
    assert.doesNotMatch(text.replace(/[?=] Math\.random( :|\))/, ''), /Math\.random|Date\.now|performance\.now/, file);
  }
});
