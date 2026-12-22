'use strict';
// The team challenges (public/coop.js): two players can do every one, by
// playing (keys held and pressed, nothing else), and one player can't.

const test = require('node:test');
const assert = require('node:assert');
const A = require('../public/adventure.js');
const Coop = require('../public/coop.js');

const GY = A.GROUND_Y;

/** A game at a level's challenge, with nothing else about. */
function at(level, names, seed = 1) {
  const g = A.createGame(names, { level, seed });
  g.phase = 'run';
  const x = Coop.CHALLENGES[level].x;
  g.camX = x - 600;
  g.nextSpawn = 1e9;
  g.players.forEach((p, i) => { p.x = x - (level === 2 ? 400 : level === 3 ? 140 : 210) + i * 40; p.y = GY; });
  return g;
}

const stop = { left: false, right: false, jump: false, block: false, down: false };
/** Walks a player to x, over anything in the way; true once there. */
function go(g, i, x, near = 6) {
  const d = x - g.players[i].x;
  A.setHeld(g, i, { ...stop, right: d > near, left: d < -near });
  return Math.abs(d) <= near;
}
/** Turns towards x, then punches. */
function punchAt(g, i, x) {
  const p = g.players[i];
  if (Math.sign(x - p.x) !== p.facing) { A.setHeld(g, i, { ...stop, right: x > p.x, left: x < p.x }); return; }
  A.setHeld(g, i, stop);
  if (p.state === 'idle' || p.state === 'walk') A.pressAction(g, i, 'punch');
}

// How a pair (0 and 1) would do each one, a tick at a time.
const PLAYS = {
  bell(g, c) {
    const [ringer, holder] = c.n < 3 ? [0, 1] : [1, 0];
    go(g, holder, c.x + Coop.PAD, 10);
    if (Math.abs(g.players[ringer].x - c.x) > 70) go(g, ringer, c.x - 50); else if (c.open) punchAt(g, ringer, c.x);
  },
  lanterns(g, c) {
    const there = [go(g, 0, c.x - Coop.LANTERN - 40, 15), go(g, 1, c.x + Coop.LANTERN - 40, 15)];
    if (there[0] && there[1] && !c.rest) for (const i of [0, 1]) punchAt(g, i, c.x + (i ? 1 : -1) * Coop.LANTERN);
  },
  snowball(g, c) {
    for (const i of [0, 1]) A.setHeld(g, i, { ...stop, right: g.players[i].x < c.x + 100 });
  },
  seesaw(g, c) {
    const low = c.x + c.low * Coop.SEESAW;
    const high = c.x - c.low * Coop.SEESAW;
    // Whoever's in the air after a launch steers for a gem, then lands on the end they came from.
    const [a, b] = g.players;
    for (const i of [0, 1]) {
      const p = g.players[i];
      if (c.flying.includes(i)) {
        const k = c.gems.findIndex((gem) => gem);
        go(g, i, p.vy < 6 && k >= 0 ? Coop.gemXs(c)[k] : p.x, 10);
      }
    }
    if (c.flying.length) return;
    const stander = Math.abs(a.x - low) < Math.abs(b.x - low) ? 0 : 1;
    const jumper = 1 - stander;
    const ready = go(g, stander, low, 10);
    const J = g.players[jumper];
    if (go(g, jumper, high, 10) && ready && J.onGround) A.pressAction(g, jumper, 'jump');
  },
  pharaoh(g, c) {
    for (const i of [0, 1]) {
      const p = g.players[i];
      const there = go(g, i, c.x + (i ? 1 : -1) * Coop.PAD, 20);
      if (!there || !c.pose || c.ok[i] || c.left > 200) continue;
      if (c.pose === 'block') A.setHeld(g, i, { ...stop, block: true });
      else if (p.onGround && p.state === 'idle') A.pressAction(g, i, c.pose);
    }
  },
  volley(g, c) {
    for (const i of [0, 1]) {
      const p = g.players[i];
      const home = c.x + (i ? 1 : -1) * 150;
      const mine = c.live ? c.last !== i && c.vy > 0 : i === 0;
      const reach = Math.abs(c.bx - p.x) < 80 && c.by > GY - 125;
      if (mine && reach) punchAt(g, i, c.bx); else if (mine && !c.live) go(g, i, c.bx - 50); else if (go(g, i, home, 20) && p.facing !== (i ? -1 : 1)) punchAt(g, i, c.x);
    }
  },
  taffy(g, c) {
    const there = [go(g, 0, c.l, 25), go(g, 1, c.r, 25)];
    if (c.s > 0 || (there[0] && there[1])) { A.setHeld(g, 0, { ...stop, left: true }); A.setHeld(g, 1, { ...stop, right: true }); }
  },
  rocket(g, c) {
    for (const i of [0, 1]) {
      const x = c.x + (i ? 1 : -1) * Coop.CONSOLE;
      if (go(g, i, x - 40) && c.lit === i) punchAt(g, i, x);
    }
  },
};

for (const [level, C] of Coop.CHALLENGES.entries()) {
  test(`${A.LEVELS[level].name}: two players can do "${C.title}", and it pays`, () => {
    const g = at(level, ['Ann', 'Bo']);
    const lives = g.lives;
    const types = new Set();
    let t = 0;
    for (; t < 60 * 90 && !g.coop.done; t++) {
      PLAYS[C.kind](g, g.coop);
      A.step(g);
      for (const e of g.events) types.add(e.type);
      g.events = [];
    }
    assert.ok(g.coop.done, `not done: ${JSON.stringify(Coop.snapshot(g))}`);
    assert.ok(types.has('coopStart') && types.has('coopDone'));
    assert.strictEqual(g.lives, lives + 1);
    assert.deepStrictEqual(g.stars, [level]);
    for (const p of g.players) assert.ok(p.stats.score >= Coop.REWARD);
    assert.strictEqual(g.score, g.players.reduce((n, p) => n + p.stats.score, 0));
    // And on they go: the camera follows again.
    for (let k = 0; k < 60; k++) A.step(g);
    assert.strictEqual(Coop.camCap(g), Infinity);
    assert.doesNotThrow(() => JSON.stringify(A.snapshot(g)));
  });

  test(`${A.LEVELS[level].name}: one player can't do it for two`, () => {
    // Ann does everything she can, for both of them, while Bo looks on.
    const g = at(level, ['Ann', 'Bo'], 3);
    const x = C.x;
    const spots = [x - 230, x - 150, x - 95, x - 50, x, x + 50, x + 95, x + 150, x + 230];
    for (let t = 0; t < 60 * 60; t++) {
      const p = g.players[0];
      p.hp = 100;
      p.shoes = p.turbo = p.giant = 100; // cheats and all
      go(g, 0, spots[Math.floor(t / 60) % spots.length], 15);
      if (t % 60 > 30) A.pressAction(g, 0, ['punch', 'kick', 'jump'][Math.floor(t / 10) % 3]);
      A.step(g);
      g.events = [];
    }
    assert.strictEqual(g.coop.done, false);
  });
}

test('every level has a challenge, no two alike, on flat ground clear of platforms', () => {
  assert.strictEqual(Coop.CHALLENGES.length, A.LEVELS.length);
  assert.strictEqual(new Set(Coop.CHALLENGES.map((c) => c.kind)).size, A.LEVELS.length);
  Coop.CHALLENGES.forEach((c, k) => {
    for (let x = c.x - 165; x <= c.x + 165; x += 10) assert.strictEqual(A.surfaceBelow(A.LEVELS[k], x, -100), GY, `${c.title} at ${x}`);
  });
});

test('on your own it waits for a friend, and the level carries on past it', () => {
  const g = at(0, ['Ann']);
  assert.strictEqual(Coop.camCap(g), Infinity);
  A.setHeld(g, 0, { ...stop, right: true });
  for (let t = 0; t < 120; t++) A.step(g);
  assert.strictEqual(g.coop.seen, false);
  assert.strictEqual(A.snapshot(g).coop.on, false);
  assert.ok(g.camX > Coop.CHALLENGES[0].x - 600);
});

test('the camera waits at a challenge, until everyone moves on without it', () => {
  const g = at(4, ['Ann', 'Bo']);
  const cap = Coop.CHALLENGES[4].x - 500;
  A.setHeld(g, 0, { ...stop, right: true });
  A.setHeld(g, 1, stop);
  g.players[1].x = Coop.CHALLENGES[4].x + 100;
  for (let t = 0; t < 300; t++) A.step(g);
  assert.strictEqual(g.camX, cap); // Bo's still at it
  A.setHeld(g, 1, { ...stop, right: true });
  for (let t = 0; t < 300; t++) A.step(g);
  assert.ok(g.coop.skipped);
  assert.ok(g.camX > cap);
});

test('if your friend leaves, nothing holds you up', () => {
  const g = at(4, ['Ann', 'Bo']);
  A.removePlayer(g, 1);
  assert.strictEqual(Coop.camCap(g), Infinity);
});

test('stars are saved with the adventure', () => {
  const g = A.createGame(['Ann', 'Bo'], { level: 1 });
  g.stars = [0, 1];
  A.loadLevel(g, 2);
  const again = A.createGame(['Ann', 'Bo'], { resume: A.progress(g) });
  assert.deepStrictEqual(again.stars, [0, 1]);
  assert.deepStrictEqual(A.createGame(['Ann'], { resume: { level: 1, stars: ['x', 99, 3] } }).stars, [3]);
});
