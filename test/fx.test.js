'use strict';

// The parts of the drawing helpers (public/fx.js) that are plain sums.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const FX = require('../public/fx.js');

test('a plucked rope wobbles between its posts, then comes to rest', () => {
  const rope = FX.makeRope();
  assert.ok(rope.still());
  rope.pluck(0.3, 10, 1000);
  assert.ok(Math.abs(rope.offset(0.3, 1000)) > 3);
  for (const t of [1000, 1100, 1400]) {
    assert.ok(Math.abs(rope.offset(0, t)) < 1e-9, 'tied to the first post');
    assert.ok(Math.abs(rope.offset(1, t)) < 1e-9, 'tied to the second');
  }
  assert.ok(Math.abs(rope.offset(0.3, 2500)) < 1);
  assert.strictEqual(rope.offset(0.3, 3000), 0);
  assert.ok(rope.still());
});

test('floating words spring up past where they settle, and never turn inside out', () => {
  assert.ok(Math.abs(FX.spring(0).rise) < 1e-9);
  assert.ok(FX.spring(9).rise > 34 + 9 * 0.35, 'overshoots');
  for (let age = 0; age < 60; age++) assert.ok(FX.spring(age).scale > 0);
});

test('a squash springs back, and a hit flash is over in a moment', () => {
  const d = {};
  assert.strictEqual(FX.squashNow(d, 500), 0);
  FX.squash(d, 0.12, 500);
  assert.ok(Math.abs(FX.squashNow(d, 500) - 0.12) < 1e-9);
  assert.strictEqual(FX.squashNow(d, 1200), 0);
  assert.strictEqual(FX.flashAt(0, 500), 0);
  assert.strictEqual(FX.flashAt(500, 500), 1);
  assert.strictEqual(FX.flashAt(500, 700), 0);
});

test('the page loads it before what draws with it', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const at = (f) => page.indexOf(`src="${f}"`);
  assert.ok(at('fx.js') > 0);
  for (const f of ['venues.js', 'client.js', 'adventure-client.js']) assert.ok(at('fx.js') < at(f), f);
});
