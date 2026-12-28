'use strict';

// Adventure mode: creatures that roll, slide or dash at you, and holes.

const test = require('node:test');
const assert = require('node:assert');
const A = require('../public/adventure.js');

const SLIDERS = Object.keys(A.CREATURES).filter((t) => ['roller', 'charger'].includes(A.CREATURES[t].kind));
const START = { roller: ['walk', 150], charger: ['walk', 91] };

function playing(level, names = ['Sam']) {
  const g = A.createGame(names, { level });
  for (let k = 0; k <= A.READY_TICKS; k++) A.step(g);
  g.nextSpawn = g.L.spawns.length;
  g.enemies = [];
  g.taken = g.L.pickups.map((pk) => pk.id); // no coins muddling the score
  g.kills = 0;
  return g;
}

/** Every hole in every level, from both sides, with flat clear ground on that side. */
const holes = A.LEVELS.flatMap((L, level) => L.holes.flatMap((q) => [1, -1].map((dir) => ({
  level, q, dir, edge: dir > 0 ? q.x0 : q.x1, top: dir > 0 ? q.y0 : q.y1, far: dir > 0 ? q.x1 : q.x0,
  ledge: (dir > 0 ? q.y1 - q.y0 : q.y0 - q.y1) >= 40,
  platform: L.platforms.some((s) => s.x < q.x1 && s.x + s.w > q.x0),
  name: `${L.name}, hole at ${q.x0}, from the ${dir > 0 ? 'left' : 'right'}`,
})))).filter((h) => {
  const { L } = playing(h.level);
  for (let d = 5; d < 300; d += 5) if (A.surfaceBelow(L, h.edge - h.dir * d, h.top - 100) !== h.top) return false;
  return true;
});

/** A creature `back` from the edge, about to go for a player at `px`. Runs until it's over. */
function slide(h, type, back, px, moveTo) {
  const g = playing(h.level);
  const p = g.players[0];
  g.camX = Math.max(0, Math.min(g.L.arenaX - 1, h.edge - 450));
  const e = A.spawnEnemy(g, { type, x: h.edge - h.dir * back, y: h.top });
  [e.state, e.t] = START[A.CREATURES[type].kind];
  const events = [];
  const score = g.score;
  let slid = false;
  let at = px;
  for (let k = 0; k < 260 && !e.gone; k++) {
    if (['roll', 'dash'].includes(e.state)) { slid = true; at = moveTo === undefined ? px : moveTo; }
    if (slid && ['walk', 'puff'].includes(e.state) && e.onGround) break;
    // Out of its way, but where it can see them.
    Object.assign(p, { x: at, y: h.top - (at === px ? 0 : 150), vx: 0, vy: 0, invuln: 60, onGround: true });
    A.step(g);
    events.push(...g.events);
    g.events = [];
  }
  return { g, e, p, slid, points: g.score - score, downs: events.filter((q) => q.type === 'down') };
}

test('there are plenty of holes to try', () => {
  assert.ok(holes.length >= 20, `${holes.length}`);
  assert.ok(SLIDERS.length >= 8);
});

test('a hole between you: it stops at the edge', () => {
  for (const h of holes) {
    for (const type of SLIDERS) {
      const [back, beyond] = [40, 15];
      if (Math.abs(h.far - h.edge) + back + beyond >= 340) continue; // too far off for a charger to go for them
      const { e, slid, points } = slide(h, type, back, h.far + h.dir * beyond);
      const why = `${h.name}, ${type}`;
      assert.ok(slid, `${why}: never went for them`);
      assert.ok(!e.dead && e.onGround && (h.edge - e.x) * h.dir > 0, `${why}: at ${e.x}`);
      assert.strictEqual(points, 0, why);
    }
  }
});

test('a roll that runs out of puff right by the hole does not slip in', () => {
  const h = holes[0];
  for (let back = 590; back < 700; back += 3) {
    const g = playing(h.level);
    const e = A.spawnEnemy(g, { type: 'penguin', x: h.edge - h.dir * 100, y: h.top });
    // The last of the roll, this far from the edge.
    Object.assign(e, { x: h.edge - h.dir * (back - 580), state: 'roll', t: 98, facing: h.dir, slideAt: 0, slideX: h.far });
    Object.assign(g.players[0], { x: h.far + h.dir * 40, y: h.top, invuln: 200 });
    for (let k = 0; k < 60; k++) A.step(g);
    assert.ok(!e.dead && e.y <= h.top, `${back}`);
  }
});

test('your side of the hole, and you jump over it or over the creature: in it goes, for points', () => {
  const fell = new Set();
  for (const h of holes) {
    for (const type of SLIDERS) {
      for (const [how, to] of [['over the hole', h.far + h.dir * 40], ['over the creature', h.edge - h.dir * 260]]) {
        const { g, e, p, points, downs } = slide(h, type, 180, h.edge - h.dir * 20, to);
        const why = `${h.name}, ${type}, ${how}`;
        const { score } = A.CREATURES[type];
        // Off a high ledge it can fly right over, and a platform can catch it.
        if (!e.dead && (h.ledge || h.platform)) { assert.strictEqual(points, 0, why); continue; }
        fell.add(h.name);
        assert.ok(e.dead, `${why}: ${e.state} at ${e.x}`);
        assert.strictEqual(points, score, why);
        assert.strictEqual(p.stats.score, score, why);
        assert.strictEqual(p.stats.kos, 1, why);
        assert.strictEqual(g.kills, 1, why);
        assert.strictEqual(downs.length, 1, why);
        assert.ok(downs[0].y < A.VIEW_H, `${why}: the points show on screen`);
      }
    }
  }
  assert.ok(fell.size >= 40, `${fell.size}`);
});

test('in a team, the points go to whoever it was after', () => {
  const h = holes[0];
  const g = playing(h.level, ['Sam', 'Alex']);
  const e = A.spawnEnemy(g, { type: 'hedgehog', x: h.edge - h.dir * 100, y: h.top });
  Object.assign(e, { state: 'roll', facing: h.dir, slideAt: 1, slideX: h.edge - h.dir * 20 });
  g.players.forEach((p) => Object.assign(p, { x: h.edge - h.dir * 260, y: h.top, invuln: 500 }));
  for (let k = 0; k < 200 && !e.gone; k++) A.step(g);
  assert.deepStrictEqual(g.players.map((p) => p.stats.kos), [0, 1]);
});
