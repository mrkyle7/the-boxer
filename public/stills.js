// A worker on the phone that casts (cast.js): packs pictures for the TV, out of
// the way of the game itself. Either each picture of the game, as a JPEG:
// In: { n, picture (an ImageBitmap), quality }. Out: { n, data }, where data is
// the picture's number (4 bytes) and then the JPEG.
// Or a tile for its graphics chip to keep (pieces.js).
// In: { tile: { page, x, y }, picture }. Out: { tile: data }, where data is the
// page, x and y (2 bytes each), 2 spare, and then the picture. In order.
'use strict';

let canvas = null;
let pen = null;

let queue = Promise.resolve();
async function pack({ page, x, y }, picture) {
  const c = new OffscreenCanvas(picture.width, picture.height);
  c.getContext('2d').drawImage(picture, 0, 0);
  picture.close();
  // Small ones (words, gradients) exactly as they are; scenery can be squeezed.
  const big = c.width * c.height > 30000;
  const file = new Uint8Array(await (await c.convertToBlob(big ? { type: 'image/webp', quality: 0.85 } : { type: 'image/png' })).arrayBuffer());
  const data = new Uint8Array(file.length + 8);
  const v = new DataView(data.buffer);
  v.setUint16(0, page, true);
  v.setUint16(2, x, true);
  v.setUint16(4, y, true);
  data.set(file, 8);
  postMessage({ tile: data.buffer }, [data.buffer]);
}

onmessage = async (e) => {
  if (e.data.tile) {
    const { tile, picture: p } = e.data;
    queue = queue.then(() => pack(tile, p)).catch(() => {});
    return;
  }
  const { n, picture, quality } = e.data;
  if (!canvas) {
    canvas = new OffscreenCanvas(picture.width, picture.height);
    pen = canvas.getContext('2d', { alpha: false });
  }
  if (canvas.width !== picture.width || canvas.height !== picture.height) {
    canvas.width = picture.width;
    canvas.height = picture.height;
  }
  pen.drawImage(picture, 0, 0);
  picture.close();
  const jpeg = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality })).arrayBuffer());
  const data = new Uint8Array(jpeg.length + 4);
  new DataView(data.buffer).setUint32(0, n);
  data.set(jpeg, 4);
  postMessage({ n, data: data.buffer }, [data.buffer]);
};
