'use strict';
// Rivals: the adventure where players can hit each other for damage and
// points (createGame's `versus`), and that none of it happens without it.

const test = require('node:test');
const assert = require('node:assert');
const A = require('../public/adventure.js');

const GY = A.GROUND_Y;

/** A Rivals game with everyone in reach of each other, and no creatures or coins. */
function rivals(names = ['Ann', 'Bob'], opts = {}) {
  const g = A.createGame(names, { versus: true, seed: 3, ...opts });
  g.phase = 'run';
  g.nextSpawn = 1e9;
  g.taken = g.L.pickups.map((pk) => pk.id); // no coins to muddle the scores
  g.players.forEach((p, i) => { p.x = 300 + i * 50; p.y = GY; p.facing = i ? -1 : 1; });
  return g;
}
const run = (g, n) => { for (let k = 0; k < n; k++) A.step(g); };
const events = (g, type) => g.events.filter((e) => e.type === type);
const type = (g, i, word) => { for (const c of word) A.typeKey(g, i, c); };

test('a punch hurts a rival, and scores for the damage it does', () => {
  const g = rivals();
  A.pressAction(g, 0, 'punch');
  run(g, 15);
  const [a, b] = g.players;
  assert.strictEqual(b.hp, 90);
  assert.strictEqual(a.hp, 100);
  assert.strictEqual(a.stats.score, 10 * A.RIVAL_SCORE);
  assert.strictEqual(a.stats.rivalScore, 100);
  assert.strictEqual(b.stats.score, 0);
  assert.strictEqual(events(g, 'rivalHit').length, 1);
});

test('playing together, nobody can hit anybody', () => {
  const g = rivals(['Ann', 'Bob'], { versus: false });
  assert.strictEqual(g.versus, false);
  for (const a of ['punch', 'kick']) { A.pressAction(g, 0, a); run(g, 40); }
  type(g, 0, 'parimal');
  run(g, 60);
  assert.strictEqual(g.players[1].hp, 100);
  assert.strictEqual(g.players[0].stats.score, 0);
  assert.ok(g.coop, 'and the team challenge is there');
});

test('on your own it is just the adventure', () => {
  assert.strictEqual(A.createGame(['Ann'], { versus: true }).versus, false);
});

test('a guard takes most of it, from the front only', () => {
  const g = rivals();
  A.setHeld(g, 1, { block: true });
  run(g, 2);
  A.pressAction(g, 0, 'punch');
  run(g, 15);
  assert.strictEqual(g.players[1].hp, 98);
  assert.strictEqual(g.players[0].stats.score, 20);
  const h = rivals();
  h.players[1].facing = 1;
  A.setHeld(h, 1, { block: true });
  run(h, 2);
  A.pressAction(h, 0, 'punch');
  run(h, 15);
  assert.strictEqual(h.players[1].hp, 90);
});

test('no punching someone over and over: they flash first', () => {
  const g = rivals();
  for (let k = 0; k < 50; k++) { g.players[1].x = 350; g.players[1].y = GY; A.pressAction(g, 0, 'punch'); A.step(g); }
  assert.strictEqual(g.players[1].hp, 90);
});

test('two punches at the same moment both land, even the last ones', () => {
  for (const hp of [100, 5]) {
    const g = rivals();
    for (const p of g.players) p.hp = hp;
    A.pressAction(g, 0, 'punch');
    A.pressAction(g, 1, 'punch');
    run(g, 15);
    assert.strictEqual(g.players[0].hp, g.players[1].hp);
    assert.ok(g.players[0].stats.score > 0);
    assert.strictEqual(g.players[0].stats.score, g.players[1].stats.score);
  }
});

test('a knockout scores more, and costs the loser one of their own lives', () => {
  const g = rivals();
  const [a, b] = g.players;
  b.hp = 6;
  A.pressAction(g, 0, 'punch');
  run(g, 15);
  assert.strictEqual(b.state, 'ko');
  assert.strictEqual(a.stats.rivalKos, 1);
  assert.strictEqual(a.stats.score, 6 * A.RIVAL_SCORE + A.RIVAL_KO_SCORE); // only the health they had left
  run(g, A.KO_TICKS);
  assert.strictEqual(b.lives, A.LIVES_EACH - 1);
  assert.strictEqual(a.lives, A.LIVES_EACH);
  assert.strictEqual(b.hp, 100);
});

test('out of lives you are out, and the others play on; everyone is back for the next level', () => {
  const g = rivals(['Ann', 'Bob', 'Cat']);
  g.players[1].lives = 0;
  g.players[1].hp = 1;
  A.pressAction(g, 0, 'punch');
  run(g, A.KO_TICKS + 20);
  assert.ok(g.players[1].out);
  assert.strictEqual(g.phase, 'run');
  A.loadLevel(g, 1);
  assert.ok(!g.players[1].out);
  assert.strictEqual(g.coop, null, 'no team challenges');
});

test('knocking someone down a hole counts, falling down one later does not', () => {
  for (const [wait, kos] of [[30, 1], [400, 0]]) {
    const g = rivals();
    A.pressAction(g, 0, 'punch');
    run(g, wait);
    g.players[1].y = A.VIEW_H + 200;
    run(g, 1);
    assert.strictEqual(g.players[1].state, 'ko');
    assert.strictEqual(g.players[0].stats.rivalKos, kos);
  }
});

test('landing on a head hurts, and bounces you off', () => {
  const g = rivals();
  Object.assign(g.players[0], { x: 350, y: GY - 200, vy: 1, onGround: false });
  run(g, 20);
  assert.strictEqual(g.players[1].hp, 100 - A.STOMP_DAMAGE);
  assert.ok(events(g, 'stomp').length === 1);
});

test('codes that hit things hit rivals: the car, the fist, the pies, the fart', () => {
  for (const [word, dmg, ticks] of [['parimal', A.CAR_DAMAGE, 40], ['lizzie', A.RUGBY_DAMAGE, 100], ['briony', A.PIE_DAMAGE, 90], ['fart', 9, 60], ['tamzin', 30, 60]]) {
    const g = rivals();
    if (word === 'lizzie') g.players[1].x = 300 + 11 * 90; // it runs out of puff right by them
    if (word === 'lizzie') g.camX = 300;
    if (word === 'tamzin') g.players[1].x = 560;
    type(g, 0, word);
    run(g, ticks);
    const lost = 100 - g.players[1].hp;
    assert.ok(lost >= dmg, `${word}: ${lost}`);
    assert.strictEqual(g.players[0].stats.score, lost * A.RIVAL_SCORE, word);
    assert.strictEqual(g.players[0].hp, 100, word);
  }
  const g = rivals();
  g.players[1].x = 550; // where it lands with no creatures about
  type(g, 0, 'shree');
  run(g, A.FIST_WARN + 3);
  assert.strictEqual(g.players[1].hp, 100 - A.FIST_DAMAGE);
});

test('spikes give it back, once', () => {
  const g = rivals();
  for (const p of g.players) p.spiky = 600;
  A.pressAction(g, 0, 'punch');
  run(g, 15);
  assert.strictEqual(g.players[1].hp, 97);
  assert.strictEqual(g.players[0].hp, 93);
});

test('a boss’s points are shared by who did the damage', () => {
  const g = rivals();
  A.spawnBoss(g);
  const boss = g.enemies.find((e) => A.CREATURES[e.type].kind === 'boss');
  boss.state = 'dizzy';
  boss.maxHp = boss.hp = 300;
  A.hurtEnemy(g, boss, 150, 1, 0, 0); // half as much again, dizzy
  boss.state = 'dizzy';
  A.hurtEnemy(g, boss, 50, 1, 0, 1);
  assert.ok(boss.dead);
  const { score } = A.CREATURES[boss.type];
  assert.strictEqual(g.players[0].stats.score, score * 0.75);
  assert.strictEqual(g.players[1].stats.score, score * 0.25);
});

test('a 1UP is for whoever grabs it', () => {
  const g = rivals();
  g.extra.push({ id: 'x', type: 'life', x: 300, y: GY - 40 });
  run(g, 1);
  assert.strictEqual(g.players[0].lives, A.LIVES_EACH + 1);
  assert.strictEqual(g.players[1].lives, A.LIVES_EACH);
});

test('the snapshot says it is Rivals, and everyone’s lives', () => {
  const s = A.snapshot(rivals());
  assert.strictEqual(s.versus, true);
  assert.deepStrictEqual(s.players.map((p) => p.lives), [3, 3]);
  assert.strictEqual(s.coop, null);
});

test('four of them mashing away through every level: nothing breaks', () => {
  for (let level = 0; level < A.LEVELS.length; level++) {
    const g = A.createGame(['A', 'B', 'C', 'D'], { versus: true, level, seed: level + 5 });
    let r = 7 + level;
    const rnd = () => { r = (r * 1103515245 + 12345) % 2147483648; return r / 2147483648; };
    const words = Object.keys(A.CODES).concat(Object.values(A.LEVEL_CODES).map((c) => c.word));
    for (let t = 0; t < 6000 && !g.over; t++) {
      if (t % 20 === 0) {
        for (let i = 0; i < 4; i++) {
          A.setHeld(g, i, { right: rnd() < 0.7, left: rnd() < 0.2, jump: rnd() < 0.4, block: rnd() < 0.1 });
          if (rnd() < 0.6) A.pressAction(g, i, ['punch', 'kick', 'jump'][Math.floor(rnd() * 3)]);
          if (rnd() < 0.05) type(g, i, words[Math.floor(rnd() * words.length)]);
        }
      }
      A.step(g);
      g.events = [];
    }
    JSON.stringify(A.snapshot(g));
    for (const p of g.players) {
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.stats.score) && p.lives >= 0, `level ${level + 1}`);
      assert.ok(p.stats.score >= p.stats.rivalScore);
    }
  }
});
