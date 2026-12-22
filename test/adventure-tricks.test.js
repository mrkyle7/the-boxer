'use strict';

// Each adventure level's own one-of-a-kind secret. (Spoilers!)

const test = require('node:test');
const assert = require('node:assert');
const A = require('../public/adventure.js');

const levelOf = (kind) => A.LEVELS.findIndex((L) => L.trick.kind === kind);

/** A game on the level with this secret, nobody else about, standing dx from it. */
function at(kind, dx = 0, names = ['A']) {
  const g = A.createGame(names, { level: levelOf(kind) });
  for (let k = 0; k <= A.READY_TICKS; k++) A.step(g);
  g.nextSpawn = g.L.spawns.length;
  g.enemies = [];
  g.secretWays = []; // no rocks or doors in the way
  const T = g.L.trick;
  g.camX = T.x + dx - 450;
  g.players.forEach((p, k) => Object.assign(p, { x: T.x + dx + k * 200, y: T.y, vx: 0, vy: 0, onGround: true, idle: 0 }));
  return { g, T, p: g.players[0] };
}
/** Plays on for n ticks, returning what happened. */
function run(g, n, held = {}) {
  const events = [];
  A.setHeld(g, 0, held);
  for (let k = 0; k < n; k++) { g.events = []; A.step(g); events.push(...g.events); }
  return events;
}
const jumpOn = (g, held = {}) => { A.pressAction(g, 0, 'jump'); return run(g, 100, held); };

test('every level has one, each a different kind, on solid ground and clear of the ways in', () => {
  assert.strictEqual(new Set(A.LEVELS.map((L) => L.trick.kind)).size, A.LEVELS.length);
  for (const L of A.LEVELS) {
    const T = L.trick;
    for (const x of [T.x, T.to, T.dish, ...(T.at || [])].filter((v) => v !== undefined)) {
      assert.ok(L.solids.some((s) => s.y === T.y && x - 30 >= s.x && x + 30 <= s.x + s.w), `${L.name}: ground at ${x}`);
      assert.ok(x < L.arenaX, `${L.name}: before the boss`);
      for (const d of L.doors) assert.ok(Math.abs(d.x - x) > 70, `${L.name}: ${x} is clear of the door at ${d.x}`);
    }
  }
});

test('just walking past sets none of them off', () => {
  for (const L of A.LEVELS) {
    const { g } = at(L.trick.kind, -100);
    for (let k = 0; k < 140; k++) { g.players[0].hp = 100; run(g, 1, { right: true }); }
    assert.ok(g.players[0].x > L.trick.x + 60, L.name);
    assert.strictEqual(g.trick.done, false, L.name);
  }
});

test('meadow: the flower bounces you far higher than a jump, to coins; the coins come once', () => {
  const { g, T, p } = at('flower');
  p.y = T.y - 120;
  p.onGround = false;
  let top = p.y;
  for (let k = 0; k < 70; k++) { run(g, 1); top = Math.min(top, p.y); }
  assert.ok(top < T.y - 300);
  assert.strictEqual(g.secrets, 1);
  assert.ok(p.stats.coins > 0, 'got some on the way up');
  const left = g.extra.length;
  run(g, 200);
  assert.ok(g.extra.length <= left);
  assert.strictEqual(g.secrets, 1);
});

test('forest: keep still and the ghost comes out; move and it hides again', () => {
  const { g, p } = at('grave');
  run(g, A.WAIT_TICKS - 20);
  assert.ok(g.trick.n > 0 && !g.trick.done);
  run(g, 2, { right: true });
  assert.strictEqual(g.trick.n, 0);
  run(g, A.WAIT_TICKS + 5);
  assert.ok(g.trick.done);
  assert.ok(p.invisible > 0);
});

test('peaks: the snowball rolls back to the snowman, and freezes the creatures', () => {
  const { g, T } = at('snowball', 60);
  const e = A.spawnEnemy(g, { type: 'iceblob', x: T.to - 90 });
  for (let k = 0; k < 200 && !g.trick.done; k++) { g.players[0].hp = 100; run(g, 1, { left: true }); }
  assert.ok(g.trick.done);
  assert.strictEqual(g.trick.x, T.to);
  assert.ok(e.frozen > 0);
});

test('volcano: all three torches, then you breathe fire', () => {
  const { g, T, p } = at('torches');
  T.at.forEach((x, k) => {
    assert.strictEqual(g.trick.done, false);
    p.x = x - 40;
    A.pressAction(g, 0, 'punch');
    run(g, 25);
    assert.strictEqual(g.trick.lit.length, k + 1);
  });
  assert.ok(g.trick.done);
  assert.ok(p.dragon > 0);
});

test('desert: rub the lamp with your guard, and the whole team are giants', () => {
  const { g } = at('lamp', 0, ['A', 'B']);
  run(g, A.RUB_TICKS - 5, { block: true });
  assert.strictEqual(g.trick.done, false);
  run(g, 10, { block: true });
  assert.ok(g.trick.done);
  assert.ok(g.players.every((q) => q.giant > 0));
});

test('beach: dig on the X, a press at a time', () => {
  const { g } = at('dig');
  run(g, 60, { down: true });
  assert.strictEqual(g.trick.n, 1, 'holding it is one dig');
  for (let k = 1; k < A.DIGS; k++) { run(g, 3); run(g, 3, { down: true }); }
  assert.ok(g.trick.done);
});

test('candy land: a sweet for each bump of the invisible jar, until it runs out', () => {
  const { g, p } = at('jar');
  for (let k = 0; k < A.SWEETS + 2; k++) jumpOn(g);
  assert.strictEqual(g.trick.n, A.SWEETS);
  assert.strictEqual(p.stats.coins, A.SWEETS - 1);
  assert.strictEqual(g.secrets, 1);
});

test('moon: the pads, jumped on in the right order; a wrong one starts again', () => {
  const { g, T, p } = at('pads');
  const [a, b, c] = g.trick.order;
  const hop = (k) => { p.x = T.at[k]; p.vx = 0; jumpOn(g); };
  hop(a); hop(c);
  assert.strictEqual(g.trick.n, 0);
  p.hp = 10;
  hop(a); hop(b); hop(c);
  assert.ok(g.trick.done);
  assert.strictEqual(p.hp, A.MAX_HP);
  const orders = new Set();
  for (let seed = 1; seed < 60; seed++) orders.add(A.createGame(['A'], { seed, level: levelOf('pads') }).trick.order.join());
  assert.strictEqual(orders.size, 6);
});

test('every payout comes to rest within reach, and the next level starts afresh', () => {
  const { g } = at('dig');
  for (let k = 0; k < A.DIGS; k++) { run(g, 2); run(g, 2, { down: true }); }
  run(g, 200);
  assert.ok(g.extra.length > 0);
  for (const pk of g.extra) assert.strictEqual(pk.y, A.surfaceBelow(g.L, pk.x, -100) - 34);
  A.loadLevel(g, 0);
  assert.strictEqual(g.trick.done, false);
  assert.strictEqual(g.extra.length, 0);
});
