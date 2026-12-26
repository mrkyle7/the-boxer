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

/** A pretend Cloud Storage: objects, with generations. */
function fakeBucket({ busyOnce = false } = {}) {
  const objects = new Map(); // name -> { body, generation }
  let busy = busyOnce;
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push(url);
    const json = (data, status = 200, headers = {}) => ({ ok: status < 300, status, json: async () => data, headers: { get: (k) => headers[k] } });
    if (url.includes('metadata.google.internal')) return json({ access_token: 't', expires_in: 3600 });
    if (url.includes('alt=media')) {
      const got = objects.get(decodeURIComponent(new URL(url).pathname.split('/o/')[1]));
      if (!got) return json(null, 404);
      return json(JSON.parse(got.body), 200, { 'x-goog-generation': String(got.generation) });
    }
    if (url.includes('uploadType=media')) {
      const name = new URL(url).searchParams.get('name');
      const want = Number(new URL(url).searchParams.get('ifGenerationMatch'));
      let { body, generation } = objects.get(name) || { body: null, generation: 0 };
      if (busy) {
        // Someone else saved just before us.
        busy = false;
        body = JSON.stringify([{ name: 'Other', score: 50, players: 1, level: 1, from: 1, won: false, at: '2026-01-01T00:00:00Z' }]);
        generation++;
        objects.set(name, { body, generation });
      }
      if (want !== generation) return json({}, 412);
      body = opts.body;
      generation++;
      objects.set(name, { body, generation });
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

test('total points: every game adds up, best first', async () => {
  const file = tmpFile();
  const s = createScores({ file });
  assert.deepStrictEqual(await s.topTotals(), []);
  await s.gain([{ name: 'Ann', points: 300 }, { name: 'Bob', points: 500 }]);
  await s.gain([{ name: 'ann', points: 400 }, { name: 'Dee', points: 0 }, { name: 'Boxer', points: 900 }]);
  const want = [{ name: 'ann', score: 700 }, { name: 'Bob', score: 500 }];
  assert.deepStrictEqual(await s.topTotals(), want, 'no points or no name: no total');
  assert.deepStrictEqual(await s.topTotals(1), want.slice(0, 1));
  assert.deepStrictEqual(await createScores({ file }).topTotals(), want, 'it lasts');
});

test("total points: an account's are its own, and start with what its name had", async () => {
  const s = createScores({ file: tmpFile() });
  await s.gain([{ name: 'Ann', points: 100 }]);
  await s.gain([{ name: 'Ann', account: '7', points: 50 }]);
  assert.deepStrictEqual(await s.topTotals(), [{ name: 'Ann', score: 150 }]);
  await s.gain([{ name: 'Annie', account: '7', points: 50 }]);
  await s.gain([{ name: 'Ann', points: 10 }]);
  assert.deepStrictEqual(await s.topTotals(), [{ name: 'Annie', score: 200 }, { name: 'Ann', score: 10 }], 'a new name keeps the total; a guest cannot add to it');
});

test('total points start from the games already on the boards, counted once', async () => {
  const file = tmpFile();
  fs.writeFileSync(file, JSON.stringify([
    { name: 'Ann & Bob', team: ['Ann', 'Bob'], score: 900, level: 2, from: 1, at: '2026-11-27T10:00:00Z' },
    { name: 'kyle', team: ['kyle'], score: 430, level: 1, from: 1, at: '2026-11-26T18:24:47Z' },
    { name: 'Kyle', players: 2, with: ['Ann'], score: 70, level: 1, from: 1, at: '2026-12-01T18:24:47Z' },
  ]));
  const s = createScores({ file });
  assert.deepStrictEqual((await s.topTotals()).map((e) => e.score), [500]);
  await s.gain([{ name: 'Kyle', points: 100 }]);
  await s.add([{ name: 'Kyle', score: 100 }]);
  assert.deepStrictEqual(await s.topTotals(), [{ name: 'Kyle', score: 600 }]);
});

test('total points in a bucket: two servers saving at once lose nothing', async () => {
  const b = fakeBucket();
  const one = createScores({ bucket: 'boxer', fetchImpl: b.fetchImpl });
  const two = createScores({ bucket: 'boxer', fetchImpl: b.fetchImpl });
  await one.add([{ name: 'Old', score: 5 }]);
  await Promise.all([one.gain([{ name: 'Ann', points: 100 }]), two.gain([{ name: 'Ann', points: 20 }])]);
  const other = createScores({ bucket: 'boxer', fetchImpl: b.fetchImpl });
  assert.deepStrictEqual(await other.topTotals(), [{ name: 'Ann', score: 120 }, { name: 'Old', score: 5 }]);
  assert.deepStrictEqual((await other.top()).map((e) => e.name), ['Old'], 'the board is untouched');
});

test('says who lost a top-three place on that board, and never gives out accounts', async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boxer-lost-'));
  const { createScores } = require('../scores.js');
  const scores = createScores({ bucket: '', file: path.join(dir, 'board.json') });
  const add = async (name, score, players = 1) => (await scores.add([{ name, account: `id-${name}`, score, players }])).lost;
  for (const [n, s] of [['a', 900], ['b', 800], ['c', 700], ['d', 600]]) assert.deepStrictEqual(await add(n, s), []);
  assert.deepStrictEqual(await add('e', 5000, 2), [], 'another board');
  assert.deepStrictEqual(await add('d', 850), [{ account: 'id-b', place: 2 }, { account: 'id-c', place: 3 }]);
  assert.deepStrictEqual(await add('a', 950), [], 'somebody already ahead beating their own score passes nobody');
  assert.deepStrictEqual((await scores.add([{ name: 'Guest', score: 9999 }])).lost.map((l) => l.account), ['id-a', 'id-d']);
  assert.doesNotMatch(JSON.stringify([await scores.top(10), await scores.add([{ name: 'f', account: 'id-f', score: 1 }]).then((r) => r.top)]), /id-/);
  fs.rmSync(dir, { recursive: true });
});
