// A worker on the phone that casts (cast.js): turns each picture of the game
// into a JPEG for the TV, out of the way of the game itself.
// In: { n, picture (an ImageBitmap), quality }. Out: { n, data }, where data is
// the picture's number (4 bytes) and then the JPEG.
'use strict';

let canvas = null;
let pen = null;

onmessage = async (e) => {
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
