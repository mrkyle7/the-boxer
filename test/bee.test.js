'use strict';

// The bee (and the other flyers): it buzzes with a "!" and dives at you.
// Face it and block, and it bounces off your guard dizzy; dodge it and it's
// worn out for a moment down low. Dizzy, it's harmless and easy to punch.

const test = require('node:test');
const assert = require('node:assert');
const A = require('../public/adventure.js');

function run(g, ticks, each) {
  for (let k = 0; k < ticks; k++) {
    if (each) each(k);
    A.step(g);
  }
}

function playing() {
  const g = A.createGame(['Kyle']);
  run(g, A.READY_TICKS + 1);
  g.nextSpawn = A.LEVELS[0].spawns.length;
  g.enemies = [];
  return g;
}

/** A bee up and to one side of you, ready to dive. */
function beeAt(g, side) {
  const p = g.players[0];
  const e = A.spawnEnemy(g, { type: 'bee', x: p.x + side * 160, y: A.GROUND_Y - 200 });
  e.cool = 0;
  return e;
}

function untilDive(g, e) {
  for (let k = 0; k < 200 && e.state !== 'dive'; k++) A.step(g);
  assert.strictEqual(e.state, 'dive');
}

for (const side of [1, -1]) {
  test(`blocking a bee diving from the ${side > 0 ? 'right' : 'left'} stops it, and it bounces off dizzy`, () => {
    const g = playing();
    const p = g.players[0];
    const e = beeAt(g, side);
    untilDive(g, e);
    const hp = p.hp;
    let bounced = false;
    run(g, 60, () => {
      p.facing = side;
      A.setHeld(g, 0, { block: true });
      if (e.state === 'dazed') bounced = true;
    });
    assert.ok(bounced, 'it bounced off');
    assert.ok(hp - p.hp <= Math.ceil(A.CREATURES.bee.damage * A.BLOCK_SHARE), `took ${hp - p.hp}`);
  });
}

test('a dizzy bee is harmless, and stays dizzy while you punch it out', () => {
  const g = playing();
  const p = g.players[0];
  const e = beeAt(g, 1);
  untilDive(g, e);
  run(g, 40, () => { p.facing = 1; A.setHeld(g, 0, { block: true }); });
  assert.strictEqual(e.state, 'dazed');
  A.setHeld(g, 0, {});
  // Walk into it: no harm done.
  const hp = p.hp;
  p.x = e.x - 10;
  run(g, 5);
  assert.strictEqual(p.hp, hp);
  // Punch, punch: gone.
  p.x = e.x - 50;
  p.facing = 1;
  for (let k = 0; k < 2 && !e.dead; k++) {
    A.pressAction(g, 0, 'punch');
    run(g, 20);
    if (!e.dead) assert.strictEqual(e.state, 'dazed', 'still dizzy after a punch');
  }
  assert.ok(e.dead, 'two punches see it off');
});

test('dodge the dive and the bee is worn out for a moment, down where you can punch it', () => {
  const g = playing();
  const p = g.players[0];
  const e = beeAt(g, 1);
  untilDive(g, e);
  p.x -= 250; // out of the way
  for (let k = 0; k < 60 && e.state !== 'dazed'; k++) A.step(g);
  assert.strictEqual(e.state, 'dazed');
  assert.ok(e.y > A.GROUND_Y - A.MOVES.punch.top, `low enough to punch (${e.y})`);
});
