'use strict';

// Adventure mode: the player called Luna, two letters into a cheat code, is
// out of harm's way, as in the ring (luna-spelling.test.js).

const test = require('node:test');
const assert = require('node:assert');
const A = require('../public/adventure.js');
const { LUNA_SPELL_GAP } = require('../public/game.js');

function playing(names = ['Luna'], opts = {}) {
  const g = A.createGame(names, { level: 0, ...opts });
  for (let k = 0; k <= A.READY_TICKS; k++) A.step(g);
  g.nextSpawn = g.L.spawns.length;
  g.enemies = [];
  g.secretWays = [];
  g.events = [];
  return g;
}

const type = (g, i, word) => { for (const k of word) A.typeKey(g, i, k); };
const hit = (g, i = 0) => A.hurtPlayer(g, g.players[i], i, 10, 1);
const bubble = (g) => !!A.snapshot(g).players[0].spelling;

test('one letter in, she can still be hurt', () => {
  const g = playing();
  type(g, 0, 'g');
  assert.ok(!bubble(g));
  assert.ok(hit(g));
});

test('two letters in, nothing hurts her, and she can finish the word', () => {
  const g = playing();
  const p = g.players[0];
  type(g, 0, 'gr');
  assert.ok(bubble(g));
  // A creature standing right on top of her.
  const e = A.spawnEnemy(g, { type: Object.keys(A.CREATURES)[0], x: p.x, y: p.y });
  for (let k = 0; k < 60; k++) { e.x = p.x; e.y = p.y; A.step(g); }
  assert.strictEqual(p.hp, A.MAX_HP);
  assert.ok(!hit(g));
  assert.strictEqual(p.typing, 'gr', 'still spelling');
  type(g, 0, 'andpa');
  assert.strictEqual(p.stats.codes, 1);
  assert.ok(!bubble(g));
});

test('the same creature hurts anyone else', () => {
  const g = playing(['Bella']);
  const p = g.players[0];
  type(g, 0, 'gr');
  assert.ok(!bubble(g));
  const e = A.spawnEnemy(g, { type: Object.keys(A.CREATURES)[0], x: p.x, y: p.y });
  for (let k = 0; k < 60; k++) { e.x = p.x; e.y = p.y; A.step(g); }
  assert.ok(p.hp < A.MAX_HP);
});

test('a wrong letter ends it, and so does stopping for a moment', () => {
  let g = playing();
  type(g, 0, 'grx');
  assert.ok(!bubble(g));
  assert.ok(hit(g));
  g = playing();
  type(g, 0, 'gr');
  for (let k = 0; k < LUNA_SPELL_GAP - 1; k++) A.step(g);
  assert.ok(bubble(g));
  A.step(g);
  assert.ok(!bubble(g));
  assert.ok(hit(g));
});

test("she can jump but not punch while she's spelling", () => {
  const g = playing();
  type(g, 0, 'gr');
  A.pressAction(g, 0, 'punch');
  A.step(g);
  assert.notStrictEqual(g.players[0].state, 'attack');
  A.pressAction(g, 0, 'jump');
  A.step(g);
  assert.ok(!g.players[0].onGround);
});

test('down a hole, she pops back up without losing a life', () => {
  const g = playing();
  const p = g.players[0];
  type(g, 0, 'gr');
  const { lives } = g;
  Object.assign(p, { y: A.VIEW_H + 149, vy: 10, onGround: false });
  for (let k = 0; k < A.KO_TICKS + 10; k++) A.step(g);
  assert.strictEqual(g.lives, lives);
  assert.notStrictEqual(p.state, 'ko');
});

test("rivals can't hurt her either", () => {
  const g = playing(['Luna', 'B'], { versus: true });
  const [p, q] = g.players;
  const punch = () => {
    Object.assign(q, { x: p.x - 50, y: p.y, facing: 1 });
    A.pressAction(g, 1, 'punch');
    for (let k = 0; k < 25; k++) A.step(g);
  };
  type(g, 0, 'gr');
  punch();
  assert.strictEqual(p.hp, A.MAX_HP);
  type(g, 0, 'x');
  punch();
  assert.ok(p.hp < A.MAX_HP);
});
