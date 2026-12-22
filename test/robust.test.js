'use strict';

// Odd requests and messages: none of them may stop the server, because one
// server runs everybody's games.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const WebSocket = require('ws');
const { createServer } = require('../server.js');
const { createScores } = require('../scores.js');
const { createSaves } = require('../saves.js');

const GUEST = 'guest-token-0123456789';
const SAVE = { level: 2, score: 500, lives: 4, golden: [], secrets: 0, stars: [], from: 0, mine: 500, counted: 500 };

async function withServer(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boxer-robust-'));
  const saves = createSaves({ dir: path.join(dir, 'saves') });
  const auth = { player: async () => null, loginUrl: () => '', guestSeen() {} };
  const server = createServer({ auth, scores: createScores({ file: path.join(dir, 'board.json') }), saves });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const open = [];
  const connect = async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}`);
    open.push(ws);
    const inbox = [];
    ws.on('message', (d) => inbox.push(JSON.parse(d)));
    ws.on('error', () => {});
    await new Promise((r) => ws.once('open', r));
    return { ws, inbox, send: (m) => ws.send(JSON.stringify(m)) };
  };
  try {
    await fn({ port: server.address().port, saves, connect });
  } finally {
    open.forEach((ws) => ws.terminate());
    await new Promise((r) => server.close(r));
  }
}

async function until(what, check) {
  for (let k = 0; k < 150; k++) {
    const got = await check();
    if (got) return got;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
}
const heard = (c, t) => until(t, () => c.inbox.find((m) => m.t === t));

/** The status line for a raw request (fetch tidies odd addresses up first). */
const ask = (port, target) => new Promise((resolve, reject) => {
  let text = '';
  const sock = net.connect(port, '127.0.0.1', () => sock.write(`GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`));
  sock.on('data', (d) => { text += d; });
  sock.on('close', () => resolve(text.split('\r\n')[0]));
  sock.on('error', reject);
});

test('addresses that make no sense get an answer', () => withServer(async ({ port }) => {
  for (const target of ['/%', '/%00', '//']) assert.match(await ask(port, target), /^HTTP\/1\.1 4\d\d/, target);
  assert.match(await ask(port, '/'), / 200 /);
}));

test('messages that make no sense leave everyone else playing', () => withServer(async ({ connect }) => {
  const c = await connect();
  c.send({ t: 'join', code: { toString: 1 } });
  c.send({ t: 'hello', name: { toString: 1 } });
  c.send({ t: 'ping', id: 7 });
  await heard(c, 'pong');
  const big = await connect();
  big.ws.send('x'.repeat(5000));
  await until('closed', () => big.ws.readyState === WebSocket.CLOSED);
  c.inbox.length = 0;
  c.send({ t: 'ping', id: 8 });
  await heard(c, 'pong');
}));

test('a save opened with friends but never started goes back', () => withServer(async ({ connect, saves }) => {
  await saves.put(`guest:${GUEST}`, SAVE);
  for (const leave of [(c) => c.send({ t: 'leave' }), (c) => c.ws.close()]) {
    const c = await connect();
    c.send({ t: 'hello', name: 'Ann', guest: GUEST });
    c.send({ t: 'resume', solo: false });
    await heard(c, 'room');
    assert.strictEqual(await saves.get(`guest:${GUEST}`), null);
    leave(c);
    const back = await until('the save', () => saves.get(`guest:${GUEST}`));
    assert.strictEqual(back.score, 500);
    assert.strictEqual(back.level, 2);
  }
}));

test('a save can only be taken once, however quickly it is asked for', () => withServer(async ({ saves }) => {
  await saves.put(`guest:${GUEST}`, SAVE);
  const got = await Promise.all([saves.take(`guest:${GUEST}`), saves.take(`guest:${GUEST}`)]);
  assert.strictEqual(got.filter(Boolean).length, 1);
}));
