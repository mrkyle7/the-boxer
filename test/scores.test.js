'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createScores, KEEP } = require('../scores.js');

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'boxer-scores-')), 'board.json');

test('scores go on the board best first, and it says where you came', async () => {
  const s = createScores({ file: tmpFile() });
  assert.deepStrictEqual((await s.add({ name: 'Ann', score: 500, level: 2 })).ranks, [1]);
  assert.deepStrictEqual((await s.add({ name: 'Bob', score: 900, level: 3 })).ranks, [1]);
  const r = await s.add({ name: 'Dee', score: 700, level: 2 });
  assert.deepStrictEqual(r.ranks, [2]);
  assert.deepStrictEqual(r.top.map((e) => e.score), [900, 700, 500]);
});

test("a game together: each player's own score, on the board for games that size", async () => {
  const s = createScores({ file: tmpFile() });
  await s.add({ name: 'Solo', score: 5000, players: 1 });
  const r = await s.add([
    { name: 'Ann', score: 600, players: 2, with: ['Bob'] },
    { name: 'Bob', score: 300, players: 2, with: ['Ann'] },
  ]);
  assert.deepStrictEqual(r.ranks, [1, 2]);
  assert.deepStrictEqual(r.top.map((e) => [e.name, e.score, e.with]), [['Ann', 600, ['Bob']], ['Bob', 300, ['Ann']]]);
  assert.ok(r.top.every((e) => !('team' in e)), 'no team scores');
  await s.add([{ name: 'D', score: 100, players: 3, with: ['E', 'F'] }, { name: 'E', score: 50, players: 3 }, { name: 'F', score: 0, players: 3 }]);
  assert.deepStrictEqual((await s.top(10, 1)).map((e) => e.name), ['Solo'], 'solo board: only solo games');
  assert.deepStrictEqual((await s.top(10, 3)).map((e) => e.name), ['D', 'E'], 'nothing scored, nothing saved');
  assert.deepStrictEqual(await s.top(10, 4), []);
});

test('early team scores (a team total) drop off; early solo scores stay', async () => {
  const file = tmpFile();
  fs.writeFileSync(file, JSON.stringify([
    { name: 'kyle', team: ['kyle'], score: 430, level: 1, from: 1, won: false, secrets: 0, at: '2026-11-26T18:24:47Z' },
    { name: 'Ann & Bob', team: ['Ann', 'Bob'], score: 900, level: 2, from: 1, won: false, secrets: 0, at: '2026-11-27T10:00:00Z' },
  ]));
  const s = createScores({ file });
  assert.deepStrictEqual((await s.top(10, 1)).map((e) => e.name), ['kyle']);
  assert.deepStrictEqual(await s.top(10, 2), []);
  await s.add([{ name: 'Cy', score: 10, players: 2, with: ['Dee'] }]);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(!saved.some((e) => e.name === 'Ann & Bob'), 'and the next save leaves it out');
});

test('nothing scored, nothing saved', async () => {
  const s = createScores({ file: tmpFile() });
  const r = await s.add({ name: 'Ann', score: 0 });
  assert.deepStrictEqual(r.ranks, [0]);
  assert.deepStrictEqual(await s.top(), []);
});

test('each board keeps its best, without crowding out the others; it lasts', async () => {
  const file = tmpFile();
  const s = createScores({ file });
  for (let k = 1; k <= KEEP + 3; k++) await s.add({ name: `P${k}`, score: 1000 + k, players: 2, with: ['X'] });
  await s.add({ name: 'Solo', score: 5 });
  assert.strictEqual((await s.top(KEEP + 10, 2)).length, KEEP);
  assert.deepStrictEqual((await s.top(5, 1)).map((e) => e.name), ['Solo'], 'a low solo score still tops the solo board');
  assert.deepStrictEqual((await s.add({ name: 'Low', score: 1, players: 2 })).ranks, [0], 'too low to make it');
  const again = createScores({ file });
  assert.strictEqual((await again.top(1, 2))[0].score, 1000 + KEEP + 3);
});

test('names are tidied; nothing else gets stored', async () => {
  const s = createScores({ file: tmpFile() });
  await s.add({ name: 'A very very long name indeed', score: 10, password: 'x' });
  const [e] = await s.top();
  assert.strictEqual(e.name.length, 16);
  assert.strictEqual(e.password, undefined);
});

/** A pretend Cloud Storage: one object, with generations. */
function fakeBucket({ busyOnce = false } = {}) {
  let body = null;
  let generation = 0;
  let busy = busyOnce;
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push(url);
    const json = (data, status = 200, headers = {}) => ({ ok: status < 300, status, json: async () => data, headers: { get: (k) => headers[k] } });
    if (url.includes('metadata.google.internal')) return json({ access_token: 't', expires_in: 3600 });
    if (url.includes('alt=media')) {
      if (body === null) return json(null, 404);
      return json(JSON.parse(body), 200, { 'x-goog-generation': String(generation) });
    }
    if (url.includes('uploadType=media')) {
      const want = Number(new URL(url).searchParams.get('ifGenerationMatch'));
      if (busy) {
        // Someone else saved just before us.
        busy = false;
        body = JSON.stringify([{ name: 'Other', score: 50, players: 1, level: 1, from: 1, won: false, at: '2026-01-01T00:00:00Z' }]);
        generation++;
      }
      if (want !== generation) return json({}, 412);
      body = opts.body;
      generation++;
      return json({ generation: String(generation) });
    }
    return json({}, 400);
  };
  return { fetchImpl, calls };
}

test('kept in a Cloud Storage bucket when one is set', async () => {
  const b = fakeBucket();
  const s = createScores({ bucket: 'boxer', fetchImpl: b.fetchImpl });
  assert.deepStrictEqual((await s.add({ name: 'Ann', score: 300 })).ranks, [1]);
  assert.deepStrictEqual((await s.add({ name: 'Bob', score: 200 })).ranks, [2]);
  const other = createScores({ bucket: 'boxer', fetchImpl: b.fetchImpl });
  assert.deepStrictEqual((await other.top()).map((e) => e.name), ['Ann', 'Bob']);
});

test("two servers saving at once: neither score is lost", async () => {
  const b = fakeBucket({ busyOnce: true });
  const s = createScores({ bucket: 'boxer', fetchImpl: b.fetchImpl });
  const r = await s.add({ name: 'Ann', score: 300 });
  assert.deepStrictEqual(r.ranks, [1]);
  assert.deepStrictEqual(r.top.map((e) => e.name), ['Ann', 'Other']);
});
