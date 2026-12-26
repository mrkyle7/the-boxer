'use strict';

// Ready-made pieces for a TV's graphics chip (public/pieces.js): the pen that
// works like a canvas's context, and what it makes of the game's drawing.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/** The pen, with just enough of a canvas for its tiles. */
function setUp() {
  class OffscreenCanvas {
    constructor(w, h) { this.width = w; this.height = h; }
    getContext() {
      const x = { translate() {}, scale() {}, beginPath() {}, arc() {}, fill() {}, fillRect() {}, drawImage() {}, fillText() {}, strokeText() {}, measureText: (t) => ({ width: t.length * 8 }) };
      x.createLinearGradient = x.createRadialGradient = () => ({ addColorStop() {} });
      return x;
    }
  }
  const root = { OffscreenCanvas, Worker: class {}, CompressionStream, DecompressionStream, Response, Blob };
  root.self = root;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'pieces.js'), 'utf8'), root);
  const tiles = [];
  const made = root.BoxerPieces.create((t) => tiles.push(t));
  made.start(1000, 560);
  return { ...made, tiles, BoxerPieces: root.BoxerPieces };
}
/** The scene as the TV reads it. */
function read(data) {
  const v = new DataView(data);
  const batches = v.getUint32(8, true);
  const count = v.getUint32(12, true);
  const head = 16 + batches * 8;
  const corners = [];
  for (let k = 0; k < count; k++) {
    const o = head + k * 12;
    corners.push({ x: v.getInt16(o, true) / 8, y: v.getInt16(o + 2, true) / 8, u: v.getInt16(o + 4, true) / 16, v: v.getInt16(o + 6, true) / 16, col: [0, 1, 2, 3].map((i) => v.getUint8(o + 8 + i)) });
  }
  const order = [];
  for (let o = head + count * 12; o < data.byteLength; o += 2) order.push(v.getUint16(o, true));
  let area = 0;
  for (let k = 0; k < order.length; k += 3) {
    const [a, b, c] = [corners[order[k]], corners[order[k + 1]], corners[order[k + 2]]];
    area += Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2;
  }
  return { n: v.getUint32(0, true), w: v.getUint16(4, true), h: v.getUint16(6, true), batches, corners, order, area };
}

test('a rectangle is four corners, moved, scaled and see-through as asked', () => {
  const { pen, finish } = setUp();
  pen.save();
  pen.translate(100, 50);
  pen.scale(2, 2);
  pen.globalAlpha = 0.5;
  pen.fillStyle = '#ff0000';
  pen.fillRect(0, 0, 10, 20);
  pen.restore();
  assert.strictEqual(pen.globalAlpha, 1);
  const s = read(finish(7));
  assert.deepStrictEqual([s.n, s.w, s.h, s.corners.length, s.order.length], [7, 1000, 560, 4, 6]);
  assert.deepStrictEqual(s.corners.map((c) => [c.x, c.y]), [[100, 50], [120, 50], [120, 90], [100, 90]]);
  assert.ok(s.corners.every((c) => c.col[1] === 0 && Math.abs(c.col[3] - 128) < 2), 'half solid');
  assert.strictEqual(s.area, 800);
});

test('a shape that isn\'t convex is filled exactly, either way round', () => {
  const l = [[0, 0], [100, 0], [100, 30], [30, 30], [30, 100], [0, 100]];
  for (const points of [l, [...l].reverse()]) {
    const { pen, finish } = setUp();
    pen.fillStyle = '#123456';
    pen.beginPath();
    points.forEach(([x, y], k) => (k ? pen.lineTo(x, y) : pen.moveTo(x, y)));
    pen.fill();
    assert.strictEqual(Math.round(read(finish(1)).area), 100 * 30 + 70 * 30);
  }
});

test('clipping cuts shapes down, and ends with restore()', () => {
  const { pen, finish, start } = setUp();
  pen.fillStyle = '#ffffff';
  pen.save();
  pen.beginPath();
  pen.rect(10, 10, 20, 20);
  pen.clip();
  pen.fillRect(0, 0, 500, 500);
  pen.restore();
  assert.strictEqual(read(finish(1)).area, 400);
  start(1000, 560);
  pen.fillStyle = '#ffffff';
  pen.fillRect(0, 0, 100, 100);
  assert.strictEqual(read(finish(2)).area, 10000);
});

test('a line is as thick as it should be, and what\'s out of sight isn\'t sent', () => {
  const { pen, finish } = setUp();
  pen.strokeStyle = '#ffffff';
  pen.lineWidth = 4;
  pen.beginPath();
  pen.moveTo(10, 10);
  pen.lineTo(110, 10);
  pen.stroke();
  pen.fillRect(2000, 0, 50, 50);
  pen.fillRect(-60, 0, 50, 50);
  const s = read(finish(1));
  assert.strictEqual(s.area, 400);
  assert.strictEqual(s.corners.length, 4);
});

test('a picture is sent once, and again only if it\'s been painted over', () => {
  const { pen, tiles, start, finish } = setUp();
  const picture = { width: 60, height: 40, stamp: 1 };
  pen.drawImage(picture, 100, 100);
  pen.drawImage(picture, 300, 100, 120, 80);
  assert.strictEqual(tiles.length, 1);
  const s = read(finish(1));
  const [t] = tiles;
  // Its whole inside, corner to corner, whatever size it's drawn.
  for (const at of [0, 4]) {
    assert.deepStrictEqual([s.corners[at].u, s.corners[at].v], [t.x + 1, t.y + 1]);
    assert.deepStrictEqual([s.corners[at + 2].u, s.corners[at + 2].v], [t.x + 61, t.y + 41]);
  }
  start(1000, 560);
  pen.drawImage(picture, 0, 0);
  assert.strictEqual(tiles.length, 1);
  picture.stamp = 2;
  pen.drawImage(picture, 0, 0);
  assert.strictEqual(tiles.length, 2);
});

test('words are sent once for each way they look, and never overlap other tiles', () => {
  const { pen, tiles } = setUp();
  pen.font = '20px Barlow';
  for (let k = 0; k < 3; k++) pen.fillText('Score 000050', 100, 100);
  assert.strictEqual(tiles.length, 1);
  pen.fillStyle = '#ff0000';
  pen.fillText('Score 000050', 100, 100);
  pen.strokeText('Score 000050', 100, 100);
  assert.strictEqual(tiles.length, 3);
  const over = (a, b) => a.page === b.page && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  tiles.forEach((a, i) => tiles.slice(i + 1).forEach((b) => assert.ok(!over(a, b))));
});

test('when the pages fill up the oldest is used again, and what was on it is sent again', () => {
  const { pen, tiles, start } = setUp();
  const first = { width: 900, height: 900 };
  pen.drawImage(first, 0, 0);
  for (let k = 0; k < 14; k++) { start(1000, 560); pen.drawImage({ width: 900, height: 900 }, 0, 0); }
  const before = tiles.length;
  assert.strictEqual(before, 15);
  pen.drawImage(first, 0, 0);
  assert.strictEqual(tiles.length, before + 1);
  assert.ok(tiles.every((t) => t.x + t.w <= 2048 && t.y + t.h <= 2048 && t.page < 3));
});

test('a scene is sent much smaller, with its number in front, and comes out just the same', async () => {
  const { pen, finish, BoxerPieces } = setUp();
  for (let k = 0; k < 200; k++) {
    pen.fillStyle = k % 2 ? '#ff8800' : '#0088ff';
    pen.beginPath();
    pen.arc(k * 5 - 20, 300 - k, 12, 0, Math.PI * 2);
    pen.fill();
  }
  const scene = finish(300);
  const sent = await BoxerPieces.pack(scene);
  assert.strictEqual(new DataView(sent).getUint32(0, true), 300);
  assert.ok(sent.byteLength < scene.byteLength / 3, `${scene.byteLength} down to ${sent.byteLength}`);
  assert.deepStrictEqual(Buffer.from(await BoxerPieces.unpack(sent)), Buffer.from(scene));
});
