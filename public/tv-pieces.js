// The TV's side of ready-made pieces (pieces.js): keeps the tiles the phone
// sends in the graphics chip's memory, and puts up each scene from its list of
// corners. There's nothing here to work out: a Chromecast's processor is slow,
// and this leaves it all to the graphics chip.
//
// Chromecasts can be years behind: keep to plain, older JavaScript here.
(function () {
  'use strict';

  /** Null if this TV can't. */
  function create(canvas, size, pages) {
    const gl = canvas.getContext('webgl', { alpha: false, antialias: true, depth: false, stencil: false, powerPreference: 'high-performance' });
    if (!gl || gl.getParameter(gl.MAX_TEXTURE_SIZE) < size) return null;
    const part = (type, text) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, text);
      gl.compileShader(s);
      return s;
    };
    const program = gl.createProgram();
    gl.attachShader(program, part(gl.VERTEX_SHADER, `
      attribute vec2 at; attribute vec2 from; attribute vec4 tint;
      uniform vec2 view; varying vec2 spot; varying lowp vec4 colour;
      void main() {
        gl_Position = vec4(at.x * view.x - 1.0, 1.0 - at.y * view.y, 0.0, 1.0);
        spot = from / ${size * 16}.0; colour = tint;
      }`));
    gl.attachShader(program, part(gl.FRAGMENT_SHADER, `
      precision mediump float;
      uniform sampler2D page;
      #ifdef GL_FRAGMENT_PRECISION_HIGH
      varying highp vec2 spot;
      #else
      varying vec2 spot;
      #endif
      varying lowp vec4 colour;
      void main() { gl_FragColor = texture2D(page, spot) * colour; }`));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);
    const place = (name, count, type, norm, offset) => {
      const a = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(a);
      gl.vertexAttribPointer(a, count, type, norm, 12, offset);
    };
    // A few to take turns with, so the chip's never made to wait for one it's still reading.
    const buffers = [0, 1, 2].map(() => [gl.createBuffer(), gl.createBuffer()]);
    let turn = 0;
    const view = gl.getUniformLocation(program, 'view');
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0.05, 0.06, 0.09, 1);

    const white = new Uint8Array(4 * 4 * 4).fill(255);
    const sheets = [];
    function sheet(n) {
      if (!sheets[n]) {
        sheets[n] = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, sheets[n]);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, white);
      } else gl.bindTexture(gl.TEXTURE_2D, sheets[n]);
    }

    let queue = Promise.resolve(); // one at a time and in order: a new tile can take an old one's place
    return {
      /** A tile: page, x and y (2 bytes each), 2 spare, then a picture file. */
      tile(data) {
        const v = new DataView(data);
        const n = v.getUint16(0, true);
        const x = v.getUint16(2, true);
        const y = v.getUint16(4, true);
        if (n >= pages) return;
        const picture = createImageBitmap(new Blob([new Uint8Array(data, 8)]));
        queue = queue.then(() => picture).then((p) => {
          sheet(n);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, gl.RGBA, gl.UNSIGNED_BYTE, p);
          p.close();
        }).catch(() => {});
      },
      scene(data) {
        const v = new DataView(data);
        const w = v.getUint16(4, true);
        const h = v.getUint16(6, true);
        const batches = v.getUint32(8, true);
        const corners = v.getUint32(12, true);
        const head = 16 + batches * 8;
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
          gl.viewport(0, 0, w, h);
        }
        gl.uniform2f(view, 2 / (w * 8), 2 / (h * 8));
        gl.clear(gl.COLOR_BUFFER_BIT);
        const [points, order] = buffers[turn = (turn + 1) % buffers.length];
        gl.bindBuffer(gl.ARRAY_BUFFER, points);
        gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(data, head, corners * 12), gl.STREAM_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, order);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint8Array(data, head + corners * 12), gl.STREAM_DRAW);
        place('at', 2, gl.SHORT, false, 0);
        place('from', 2, gl.SHORT, false, 4);
        place('tint', 4, gl.UNSIGNED_BYTE, true, 8);
        let from = 0;
        for (let k = 0; k < batches; k++) {
          const count = v.getUint32(20 + k * 8, true);
          sheet(v.getUint32(16 + k * 8, true));
          gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, from * 2);
          from += count;
        }
      },
    };
  }

  window.BoxerTvPieces = { create };
}());
