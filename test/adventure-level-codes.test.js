'use strict';

// Adventure mode: each level's own secret code, and the thing in one of its
// secret rooms that spells it out. (Spoilers!)

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const A = require('../public/adventure.js');

const wordOf = (level) => A.LEVEL_CODES[A.LEVELS[level].theme].word;
const levelOf = (word) => A.LEVELS.findIndex((L) => A.LEVEL_CODES[L.theme].word === word);

function run(g, ticks, each) {
  for (let k = 0; k < ticks; k++) {
    if (each) each(k);
    A.step(g);
  }
}

/** Past "Ready?" on the level this code belongs to, no creatures unless added. */
function playing(word, names = ['A']) {
  const g = A.createGame(names, { level: levelOf(word) });
  run(g, A.READY_TICKS + 1);
  g.nextSpawn = g.L.spawns.length;
  g.enemies = [];
  g.players.forEach((p) => { p.x = 420; });
  return g;
}

function type(g, i, word) {
  for (const k of word) A.typeKey(g, i, k);
}

function sitter(g, kind, dx, y) {
  const e = A.spawnEnemy(g, { type: kind, x: g.players[0].x + dx, y });
  e.t = -100000;
  e.cool = 99999;
  return e;
}

/** Into the room with the thing in it. */
function clueRoom(g) {
  g.inRoom = { room: g.clueRoom, camX: g.camX, x: 300, y: A.GROUND_Y };
  g.camX = g.L.rooms[g.clueRoom].x0;
  const p = g.players[0];
  Object.assign(p, { x: g.camX + A.CLUE_X - 60, y: A.GROUND_Y, facing: 1, vx: 0, vy: 0 });
}

test('every level has a code of its own, unlike any other', () => {
  const words = A.LEVELS.map((L, k) => wordOf(k));
  assert.strictEqual(new Set(words).size, A.LEVELS.length);
  const all = [...Object.keys(A.CODES), ...words];
  for (const w of words) {
    assert.match(w, /^[a-z]+$/);
    for (const c of all) if (c !== w) assert.ok(!w.includes(c) && !c.includes(w), `${w} and ${c}`);
  }
});

test("they're a secret: the README doesn't give them away", () => {
  const readme = fs.readFileSync(path.join(__dirname, '../README.md'), 'utf8').toLowerCase();
  for (const c of Object.values(A.LEVEL_CODES)) assert.ok(!new RegExp(`\\*\\*${c.word}\\*\\*`).test(readme), c.word);
});

test('each only works on its own level', () => {
  A.LEVELS.forEach((L, level) => {
    const g = A.createGame(['A'], { level });
    run(g, A.READY_TICKS + 1);
    A.LEVELS.forEach((M, k) => { if (k !== level) type(g, 0, wordOf(k)); });
    assert.strictEqual(g.players[0].stats.codes, 0, L.name);
    type(g, 0, wordOf(level));
    assert.strictEqual(g.players[0].stats.codes, 1, L.name);
    assert.ok(g.events.some((e) => e.type === 'cheat' && e.code === wordOf(level)));
    run(g, 700); // and nothing goes wrong
  });
});

test('one room each game has the thing that knows the word, never the one with the golden glove', () => {
  for (let level = 0; level < A.LEVELS.length; level++) {
    for (let seed = 1; seed <= 30; seed++) {
      const g = A.createGame(['A'], { level, seed });
      assert.ok(g.clueRoom >= 0 && g.clueRoom < g.secretWays.length);
      assert.notStrictEqual(g.clueRoom, g.goldenRoom);
    }
  }
});

test('whacking it spells the word out, a bit at a time', () => {
  for (let level = 0; level < A.LEVELS.length; level++) {
    const word = wordOf(level);
    const g = playing(word);
    assert.strictEqual(A.snapshot(g).clue, null, 'nothing to see outside');
    type(g, 0, word.slice(0, 4)); // (the start of blackhole is also the start of blake)
    assert.notStrictEqual(g.players[0].typing, word.slice(0, 4), "the letters don't show before you've found it");
    g.players[0].typed = '';
    clueRoom(g);
    run(g, 2);
    assert.deepStrictEqual(A.snapshot(g).clue, { shown: '', of: word.length });
    let hits = 0;
    let said = null;
    while (!A.snapshot(g).clueDone && hits < 20) {
      hits++;
      A.pressAction(g, 0, 'punch');
      run(g, 25, () => { said = said || g.events.find((e) => e.type === 'clue' && e.word); });
      assert.ok(word.startsWith(A.snapshot(g).clue.shown));
    }
    assert.ok(hits <= A.CLUE_HITS, `${word}: ${hits} whacks`);
    assert.strictEqual(said.word, word);
    type(g, 0, word.slice(0, 3));
    assert.strictEqual(g.players[0].typing, word.slice(0, 3), 'now they show');
  }
});

test('the other rooms have nothing to whack', () => {
  const g = playing('swarm');
  clueRoom(g);
  g.inRoom.room = g.goldenRoom;
  g.camX = g.L.rooms[g.goldenRoom].x0;
  g.players[0].x = g.camX + A.CLUE_X - 60;
  A.pressAction(g, 0, 'punch');
  run(g, 25);
  assert.strictEqual(g.clueShown, 0);
  assert.strictEqual(A.snapshot(g).clue, null);
});

test('swarm: bees sting the nearest creature', () => {
  const g = playing('swarm');
  const e = sitter(g, 'hedgehog', 200);
  const far = sitter(g, 'hedgehog', 540);
  type(g, 0, 'swarm');
  run(g, 100);
  assert.ok(e.hp < e.maxHp);
  assert.strictEqual(far.hp, far.maxHp);
});

test('pumpkin: creatures run away and do no harm', () => {
  const g = playing('pumpkin');
  const p = g.players[0];
  const e = sitter(g, 'snail', 60, A.GROUND_Y);
  const x = e.x;
  type(g, 0, 'pumpkin');
  run(g, 60);
  assert.ok(e.x > x + 100, 'off it goes');
  assert.strictEqual(p.hp, A.MAX_HP);
  run(g, A.SCARE_TICKS);
  assert.ok(!(e.scared > 0), 'and gets over it');
});

test('avalanche: right across the screen, freezing what it hits', () => {
  const g = playing('avalanche');
  const a = sitter(g, 'snowman', 150);
  const b = sitter(g, 'snowman', 350);
  type(g, 0, 'avalanche');
  let froze = false;
  run(g, 130, () => { froze = froze || (a.frozen > 0 && b.frozen > 0); });
  assert.ok(froze);
  assert.strictEqual(a.hp, a.maxHp - 25);
  assert.strictEqual(g.projectiles.length, 0);
  assert.strictEqual(g.players[0].hp, A.MAX_HP);
});

test('eruption: under every creature, once each however close they stand', () => {
  const g = playing('eruption');
  const list = [120, 135, 150, 400].map((d) => sitter(g, 'lizard', d));
  type(g, 0, 'eruption');
  run(g, A.ERUPT_WARN - 5);
  assert.ok(list.every((e) => e.hp === e.maxHp), 'a warning first');
  run(g, 8);
  for (const e of list) { assert.strictEqual(e.hp, e.maxHp - 25); assert.ok(e.burning > 0); }
});

test('mirage: creatures go for the mirage, not you', () => {
  const g = playing('mirage');
  const p = g.players[0];
  p.x = 200;
  type(g, 0, 'mirage');
  p.x = 800;
  const e = A.spawnEnemy(g, { type: 'vulture', x: 500, y: 200 });
  run(g, 60);
  assert.ok(e.x < 500, 'towards the mirage');
  run(g, A.POWER_TICKS);
  assert.strictEqual(p.mirage, null);
});

test('cowabunga: a wave carries you along, through creatures and over holes', () => {
  for (const start of [420, 900, 1300, 2100, 3400, 4600]) {
    const g = playing('cowabunga');
    const p = g.players[0];
    g.camX = start - 300;
    p.x = start;
    const e = sitter(g, 'monkey', 300, A.GROUND_Y);
    const lives = g.lives;
    type(g, 0, 'cowabunga');
    run(g, 60);
    assert.ok(p.x > start + 400);
    if (start === 420) assert.ok(e.hp < e.maxHp || e.dead);
    run(g, 220);
    assert.strictEqual(p.surf, 0);
    assert.ok(p.onGround, `from ${start}: set down on dry land`);
    assert.strictEqual(g.lives, lives);
    assert.strictEqual(p.hp, A.MAX_HP);
  }
});

test('gobstopper: bounces about the screen, a new colour with every hit', () => {
  const g = playing('gobstopper');
  const list = [100, 200, 300, 400, 500].map((d) => sitter(g, 'peppermint', d));
  type(g, 0, 'gobstopper');
  let layer = 0;
  run(g, 380, () => {
    const pr = g.projectiles.find((q) => q.type === 'gobstopper');
    if (pr) { layer = Math.max(layer, pr.layer || 0); assert.ok(pr.x >= g.camX && pr.x <= g.camX + A.VIEW_W && pr.y < A.GROUND_Y); }
  });
  assert.ok(layer >= 2);
  assert.ok(list.some((e) => e.dead || e.hp < e.maxHp));
  assert.strictEqual(g.projectiles.length, 0);
});

test('blackhole: swallows creatures, but only wears a boss down', () => {
  const g = playing('blackhole');
  const a = sitter(g, 'robot', 100);
  const b = sitter(g, 'robot', 450);
  type(g, 0, 'blackhole');
  run(g, A.HOLE_TICKS + 3);
  assert.ok(a.dead && b.dead);
  assert.strictEqual(g.players[0].hp, A.MAX_HP);

  const h = playing('blackhole');
  const boss = A.spawnBoss(h) || h.boss;
  h.phase = 'boss';
  h.camX = h.L.arenaX;
  boss.state = 'idle';
  boss.x = h.camX + 600;
  h.players[0].x = h.camX + 200;
  h.players[0].invincible = 2;
  type(h, 0, 'blackhole');
  run(h, A.HOLE_TICKS + 3);
  assert.ok(!boss.dead && boss.hp < boss.maxHp && boss.hp > boss.maxHp * 0.7);
});

test('no code goes wrong against any boss, with friends', () => {
  A.LEVELS.forEach((L, level) => {
    const word = wordOf(level);
    const g = playing(word, ['A', 'B']);
    g.camX = L.arenaX;
    g.players.forEach((p, k) => { p.x = L.arenaX + 200 + k * 60; p.y = A.GROUND_Y; p.invincible = 2; });
    run(g, A.BOSS_INTRO_TICKS + 60);
    const hp = g.boss.hp;
    type(g, 0, word);
    run(g, 400);
    if (!['pumpkin', 'mirage'].includes(word)) assert.ok(g.boss.hp < hp, `${word} hurts ${L.boss}`);
    for (const e of g.enemies) assert.ok(Number.isFinite(e.x) && Number.isFinite(e.y));
    for (const p of g.players) assert.ok(p.x >= g.camX && p.x <= g.camX + A.VIEW_W && p.y <= A.GROUND_Y);
  });
});
