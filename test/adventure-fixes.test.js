'use strict';

const test = require('node:test');
const assert = require('node:assert');
const A = require('../public/adventure.js');
const Coop = require('../public/coop.js');
const G = require('../public/game.js');

/** A game under way on a level, with no creatures. */
function playing(level, names) {
  const g = A.createGame(names, { level, seed: 1 });
  while (g.phase === 'ready') A.step(g);
  g.nextSpawn = 1e9;
  g.enemies = [];
  return g;
}
const put = (g, i, x) => Object.assign(g.players[i], { x, y: A.GROUND_Y, vx: 0, vy: 0, onGround: true, state: 'idle' });

test('coming out of a room by a hole always puts everyone on solid ground', () => {
  for (const [level, L] of A.LEVELS.entries()) {
    for (const pit of L.pits) {
      const g = playing(level, ['Ann', 'Bo', 'Cy', 'Di']);
      g.secretWays[0] = pit.way;
      g.coop.skipped = true;
      // Ann's right out in front, with the far side of the hole off the screen.
      g.camX = Math.max(0, pit.x0 - 950);
      [1, 2, 3].forEach((i) => put(g, i, g.camX + 70 + i * 40));
      put(g, 0, pit.x0 + 25);
      for (let k = 0; k < 200 && !g.inRoom; k++) A.step(g);
      assert.ok(g.inRoom, `${L.name}: not in the room`);
      const out = L.doors.find((d) => d.exit && d.room === g.inRoom.room);
      put(g, 0, out.x);
      A.setHeld(g, 0, { down: true });
      A.step(g);
      A.setHeld(g, 0, {});
      assert.strictEqual(g.inRoom, null);
      for (let k = 0; k < 90; k++) A.step(g);
      assert.strictEqual(g.inRoom, null, `${L.name}: fell straight back in`);
      for (const p of g.players) assert.ok(p.onGround && p.stats.falls === 0, `${L.name}: ${p.name} fell`);
    }
  }
});

test('the snowball finishes rolling even with the whole team down', () => {
  const g = playing(2, ['Ann', 'Bo']);
  const c = g.coop;
  g.camX = 5700;
  put(g, 0, c.x);
  put(g, 1, c.x + 40);
  A.step(g);
  Object.assign(c, { rolling: true, bx: c.x + 60 });
  for (const p of g.players) Object.assign(p, { state: 'ko', t: 0 });
  const lives = g.lives;
  for (let k = 0; k < 30; k++) A.step(g);
  assert.ok(c.done);
  assert.strictEqual(g.lives, lives + 1);
});

test('swapping ends at the rocket works once the count is back at the top', () => {
  const g = playing(7, ['Ann', 'Bo']);
  const c = g.coop;
  g.camX = c.x - A.VIEW_W / 2;
  put(g, 0, c.x - Coop.CONSOLE);
  put(g, 1, c.x + Coop.CONSOLE);
  for (let k = 0; k < 5; k++) A.step(g);
  assert.ok(c.going);
  put(g, 0, c.x + Coop.CONSOLE);
  put(g, 1, c.x - Coop.CONSOLE);
  for (let k = 0; k < 400 && c.owner[0] !== 1; k++) A.step(g);
  assert.deepStrictEqual(c.owner, [1, 0]);
});

test('a flip hits twice on the Volcano, the same as everywhere else', () => {
  const dealt = [0, 3].map((level) => {
    const g = playing(level, ['Ann']);
    put(g, 0, 600);
    const e = A.spawnEnemy(g, { type: 'robot', x: 640, y: A.GROUND_Y });
    Object.assign(e, { hp: 500, maxHp: 500, frozen: 1e6 });
    A.cheat(g, 0, 'zeffen');
    for (let k = 0; k < 70; k++) { e.x = g.players[0].x + 30; e.y = A.GROUND_Y; A.step(g); }
    return 500 - e.hp;
  });
  assert.deepStrictEqual(dealt, [50, 50]);
});

test('beating the boss on your last life, as you go down, still wins the level', () => {
  const g = playing(0, ['Ann']);
  g.lives = 0;
  g.camX = g.L.arenaX;
  A.spawnBoss(g);
  g.phase = 'boss';
  g.boss.state = 'idle';
  put(g, 0, g.L.arenaX + 100);
  Object.assign(g.players[0], { state: 'ko', t: 90 });
  A.hurtEnemy(g, g.boss, 9999, 1, 0, 0, true, true);
  for (let k = 0; k <= A.CLEARED_TICKS; k++) A.step(g);
  assert.strictEqual(g.level, 1);
  assert.strictEqual(g.players[0].out, false);
});

test('on the moon the boss leaps to where you were, not way past', () => {
  const g = playing(7, ['Ann']);
  g.camX = g.L.arenaX;
  A.spawnBoss(g);
  g.phase = 'boss';
  put(g, 0, g.L.arenaX + 500);
  g.players[0].invuln = 1e9;
  const e = g.boss;
  for (let k = 0; k < 400 && e.state !== 'idle'; k++) A.step(g);
  Object.assign(e, { x: g.L.arenaX + 800, state: 'leap', t: 0 });
  for (let k = 0; k < 200 && e.state === 'leap'; k++) A.step(g);
  assert.ok(Math.abs(e.x - (g.L.arenaX + 500)) < 30, `landed at ${e.x - g.L.arenaX}`);
});

test('no creature starts out standing on a hidden platform', () => {
  for (const [level, L] of A.LEVELS.entries()) {
    const g = playing(level, ['Ann']);
    for (const s of L.spawns) {
      const e = A.spawnEnemy(g, s);
      assert.ok(!L.platforms.some((p) => p.hidden && p.y === e.y && e.x >= p.x && e.x <= p.x + p.w), `${L.name}: ${s.type} at ${s.x}`);
    }
  }
});

test('fights: poison does nothing during Edward\'s pause, and less to a rook or king', () => {
  for (const [set, hp] of [[(g) => G.cheat(g, 0, 'edward'), 100], [(g, f) => Object.assign(f, { chess: 600, piece: 'king' }), 100], [() => {}, 100 - G.POISON_DAMAGE]]) {
    const g = G.createGame(['Ann', 'Bo']);
    while (g.phase !== 'fight') G.step(g);
    const f = g.fighters[1];
    Object.assign(f, { poison: true, poisonT: 5 });
    set(g, f);
    for (let k = 0; k < 20; k++) G.step(g);
    assert.strictEqual(f.hp, hp);
  }
});

test('fights: keys still held, and your aim, carry into the next round', () => {
  const g = G.createGame(['Ann', 'Bo']);
  while (g.phase !== 'fight') G.step(g);
  G.setHeld(g, 0, { right: true, aim: 'body' });
  Object.assign(g.fighters[1], { hp: 0, state: 'ko' });
  while (g.round === 1) G.step(g);
  assert.strictEqual(g.inputs[0].right, true);
  assert.strictEqual(g.inputs[0].aim, 'body');
  assert.strictEqual(g.inputs[0].buffered, null);
});
