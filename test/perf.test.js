'use strict';

// The finer lighting is only for machines with time to spare (public/perf.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '..', 'public', 'perf.js'), 'utf8');
/** A visit to the game: `store` is what the browser remembers from the last one. */
function visit(store = {}) {
  const self = { localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } } };
  vm.runInNewContext(code, { self, Date });
  let now = 1000;
  return { perf: self.BoxerPerf, run(frames, ms) { for (let i = 0; i < frames; i++) self.BoxerPerf.frame(now += ms); } };
}

test('everyone starts with the plain picture, and a quick machine soon gets the finer light', () => {
  const { perf, run } = visit();
  assert.strictEqual(perf.fine(), false);
  run(100, 16.7);
  assert.strictEqual(perf.fine(), true);
  assert.strictEqual(perf.level(), 0);
});

test('a slow machine never gets it', () => {
  const { perf, run } = visit();
  run(400, 33);
  assert.strictEqual(perf.fine(), false);
  assert.ok(perf.behind());
});

test('if it slows things down it goes within a few frames, before the resolution does, and is not tried again', () => {
  const store = {};
  const { perf, run } = visit(store);
  run(100, 16.7);
  run(6, 40);
  assert.strictEqual(perf.fine(), false);
  assert.strictEqual(perf.level(), 0);
  run(600, 16.7);
  assert.strictEqual(perf.fine(), false);
  const next = visit(store);
  next.run(600, 16.7);
  assert.strictEqual(next.perf.fine(), false, 'nor on the next visit');
});

test('one slow frame is not held against it, and it is remembered', () => {
  const store = {};
  const { perf, run } = visit(store);
  run(100, 16.7);
  run(1, 150);
  run(50, 16.7);
  assert.strictEqual(perf.fine(), true);
  assert.strictEqual(visit(store).perf.fine(), true);
});
