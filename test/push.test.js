'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { createPush, filesIn, validSubscription } = require('../push.js');

// Files with generations, as the bucket keeps them.
function memory() {
  const files = new Map();
  return {
    read: async (name) => { const f = files.get(name); return f ? { data: JSON.parse(f.text), generation: f.generation } : { data: null, generation: 0 }; },
    write: async (name, data, generation) => {
      if ((files.has(name) ? files.get(name).generation : 0) !== generation) return null;
      files.set(name, { text: JSON.stringify(data), generation: generation + 1 });
      return generation + 1;
    },
  };
}
const sub = (n) => ({ endpoint: `https://push.example.com/${n}`, keys: { p256dh: 'k', auth: 'a' } });

test('notifications go to every device, unless the player is looking', async () => {
  let now = 0;
  let gone = false;
  const sent = [];
  const files = filesIn(memory());
  const push = createPush({ files, clock: () => now, log: { error() {} }, send: async (s, body, o) => {
    if (gone) throw Object.assign(new Error('gone'), { statusCode: 410 });
    assert.ok(o.vapidDetails.privateKey);
    sent.push([s.endpoint, JSON.parse(body).title]);
  } });
  await push.add('ann', sub(1));
  await push.add('ann', sub(2));
  await push.add('bob', sub(3));
  await push.tell('ann', { title: 'Hi', tag: 't' });
  assert.deepStrictEqual(sent.splice(0), [[sub(1).endpoint, 'Hi'], [sub(2).endpoint, 'Hi']]);
  push.look('ann', 'tab', true);
  await push.tell('ann', { title: 'Hi' });
  assert.strictEqual(sent.length, 0);
  now = 31000;
  await push.tell('ann', { title: 'Hi' });
  assert.strictEqual(sent.splice(0).length, 2, 'a page that has gone quiet is not looking');
  await push.remove(sub(3).endpoint, 'ann');
  await push.tell('bob', { title: 'Hi' });
  assert.strictEqual(sent.length, 1, 'only your own device');
  gone = true;
  await push.tell('bob', { title: 'Hi' });
  assert.ok(!(sub(3).endpoint in await files.read('config/devices.json')), 'forgotten once its push service says so');
});

test('every server signs with the same keys', async () => {
  const files = filesIn(memory());
  const [a, b] = await Promise.all([createPush({ files }).loadKeys(), createPush({ files }).loadKeys()]);
  assert.strictEqual(a.publicKey, b.publicKey);
});

test('only sends to real push services', () => {
  assert.ok(validSubscription(sub(1)));
  for (const endpoint of ['http://push.example.com/', 'https://localhost/', 'https://10.0.0.1/', 'https://[::1]/', 'https://metadata.google.internal/', 'https://metadata.google.internal./', 'nope', 5]) assert.strictEqual(validSubscription({ ...sub(1), endpoint }), null, String(endpoint));
  assert.strictEqual(validSubscription(null), null);
});

test('turning them on and off over the web, as whoever is signed in', async () => {
  const files = filesIn(memory());
  const push = createPush({ files });
  const auth = { player: async (req) => (req.headers.cookie === 'userjwt=ok' ? { id: 'ann', name: 'Ann' } : null), loginUrl: (next) => `/login?next=${next}` };
  const server = http.createServer(async (req, res) => { if (!await push.serve(req, res, req.url, auth, 'here')) res.writeHead(404).end(); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (url, body, headers = {}) => fetch(base + url, { method: 'POST', headers: { cookie: 'userjwt=ok', 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  try {
    const { publicKey, ...rest } = await (await fetch(`${base}/api/notifications`)).json();
    assert.ok(publicKey);
    assert.deepStrictEqual(rest, {}, 'never the private key');
    assert.strictEqual((await post('/api/notifications', sub(1), { cookie: '' })).status, 401);
    assert.strictEqual((await post('/api/notifications', sub(1), { 'content-type': 'text/plain' })).status, 415);
    assert.strictEqual((await post('/api/notifications', { endpoint: 'http://x/' })).status, 400);
    assert.strictEqual((await post('/api/notifications', { ...sub(1), player: 'bob' })).status, 200);
    assert.strictEqual((await files.read('config/devices.json'))[sub(1).endpoint].player, 'ann');
    assert.strictEqual((await post('/api/looking', { tab: 't', looking: true })).status, 200);
    assert.strictEqual((await post('/api/looking', {})).status, 400);
    assert.strictEqual((await post('/api/notifications/off', { endpoint: sub(1).endpoint })).status, 200);
    assert.deepStrictEqual(await files.read('config/devices.json'), {});
    assert.strictEqual((await fetch(`${base}/api/other`)).status, 404);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
