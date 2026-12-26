// Ready-made pieces: how the game's picture gets to an older Chromecast, whose
// graphics chip is quick at one thing, putting ready-made shapes and pictures
// where it's told, as old games consoles did.
//
// create() gives a pen: something to draw on that works like a canvas's
// context, as far as this game goes, so all its drawing code is used as it is.
// Nothing's drawn on this phone. Each shape becomes a few triangles, and each
// picture, bit of text or gradient a tile, sent to the TV once and kept in its
// graphics memory ("Tiles"). A whole scene is then one list of corners, which
// the TV (tv-pieces.js) hands to its graphics chip without a look.
//
// A corner is 12 bytes: x and y (in 1/8 pixels), where in the tile's page (in
// 1/16 pixels), and a colour, already multiplied by how solid it is.
//
// Left out, as the game doesn't need them on a live picture: shapes with holes,
// clipping to anything that isn't convex, text over a gradient, and shadows.
(function (root) {
  'use strict';

  const PAGE = 2048; // the sheets of tiles on the TV, square
  const PAGES = 3;
  const CORNERS = 65000;
  const TAU = Math.PI * 2;

  // Words made before their lettering has loaded are made again once it has.
  let lettering = 0;
  if (root.document && root.document.fonts) root.document.fonts.addEventListener('loadingdone', () => { lettering++; });

  /** send(tile, canvas): tile is { page, x, y, clear }. */
  function create(send) {
    // ---- Tiles ---------------------------------------------------------------

    // Rows of tiles on each page. When they're all full, the page used longest
    // ago is wiped. The corner of every page is white, for plain colours (the TV sees to it).
    const pages = [];
    for (let n = 0; n < PAGES; n++) pages.push({ n, x: 8, y: 0, tall: 8, used: 0, fresh: true, tiles: [] });
    let scene = 0;
    let filling = 0;

    function place(w, h) {
      const fits = (p) => {
        if (p.x + w <= PAGE && p.y + h <= PAGE) return true;
        if (p.y + p.tall + h > PAGE || w > PAGE) return false;
        p.y += p.tall;
        p.x = 0;
        p.tall = 0;
        return true;
      };
      if (w > PAGE || h > PAGE) return null;
      let p = pages[filling];
      if (!fits(p)) {
        const oldest = pages.slice().sort((a, b) => a.used - b.used)[0];
        const next = pages.find((q) => q.fresh && q !== p) || (oldest === p ? pages[(filling + 1) % PAGES] : oldest);
        next.tiles.forEach((t) => { t.gone = true; });
        Object.assign(next, { x: 8, y: 0, tall: 8, fresh: true, tiles: [] });
        filling = next.n;
        p = next;
        if (!fits(p)) return null;
      }
      const tile = { page: p.n, x: p.x, y: p.y, w, h, gone: false, clear: p.fresh };
      p.fresh = false;
      p.x += w;
      p.tall = Math.max(p.tall, h);
      p.used = scene;
      p.tiles.push(tile);
      return tile;
    }
    /** A copy of a w x h picture as a tile, with a clear pixel all round so nothing next to it shows. */
    function tileOf(w, h, draw) {
      const tile = place(w + 2, h + 2);
      if (!tile) return null;
      const c = new OffscreenCanvas(w + 2, h + 2);
      const x = c.getContext('2d');
      x.translate(1, 1);
      draw(x);
      send(tile, c);
      return tile;
    }

    const named = new Map(); // text, gradients and the disc, by what they are
    function known(key, make) {
      let t = named.get(key);
      if (t && !t.gone) return t;
      if (named.size > 600) named.forEach((v, k) => { if (v.gone) named.delete(k); });
      t = make();
      if (t) named.set(key, t);
      return t;
    }
    // Canvases by which they are. FX paints over old ones, and marks them each time.
    const canvases = new WeakMap();
    function tileOfCanvas(c) {
      const had = canvases.get(c);
      if (had && !had.tile.gone && had.stamp === c.stamp && had.w === c.width && had.h === c.height) return had.tile;
      if (!c.width || !c.height) return null;
      const tile = tileOf(c.width, c.height, (x) => x.drawImage(c, 0, 0));
      if (tile) canvases.set(c, { tile, stamp: c.stamp, w: c.width, h: c.height });
      return tile;
    }

    // ---- Corners -------------------------------------------------------------

    const bytes = new ArrayBuffer(CORNERS * 12);
    const places = new Int16Array(bytes);
    const colours = new Uint8Array(bytes);
    const order = new Uint16Array(CORNERS * 3);
    let corners = 0;
    let joined = 0; // of `order`
    let batches = []; // [page, how many of `order`]: what can go in one go

    function batch(page) {
      const last = batches[batches.length - 1];
      if (last && (page < 0 || last[0] === page)) return last;
      const b = [page < 0 ? 0 : page, 0];
      batches.push(b);
      return b;
    }
    const near = (v) => Math.max(-32000, Math.min(32000, Math.round(v * 8)));
    /** One corner. uv: null for the white corner, or a 2x3 matrix from the picture to the page. */
    function corner(x, y, uv, col) {
      const i = corners * 6;
      places[i] = near(x);
      places[i + 1] = near(y);
      if (uv) {
        places[i + 2] = Math.max(uv.x0, Math.min(uv.x1, (uv.a * x + uv.c * y + uv.e) * 16));
        places[i + 3] = Math.max(uv.y0, Math.min(uv.y1, (uv.b * x + uv.d * y + uv.f) * 16));
      } else places[i + 2] = places[i + 3] = 32;
      const k = corners * 12 + 8;
      colours[k] = col[0];
      colours[k + 1] = col[1];
      colours[k + 2] = col[2];
      colours[k + 3] = col[3];
      return corners++;
    }
    const cross = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

    /** Cuts a shape down to what's inside a convex one. */
    function cut(pts, by) {
      let out = pts;
      const n = by.length / 2;
      let area = 0;
      for (let k = 0; k < n; k++) area += by[k * 2] * by[((k + 1) % n) * 2 + 1] - by[((k + 1) % n) * 2] * by[k * 2 + 1];
      const side = area < 0 ? -1 : 1;
      for (let k = 0; k < n && out.length; k++) {
        const ax = by[k * 2];
        const ay = by[k * 2 + 1];
        const bx = by[((k + 1) % n) * 2];
        const byy = by[((k + 1) % n) * 2 + 1];
        const was = out;
        out = [];
        const m = was.length / 2;
        for (let j = 0; j < m; j++) {
          const px = was[j * 2];
          const py = was[j * 2 + 1];
          const qx = was[((j + 1) % m) * 2];
          const qy = was[((j + 1) % m) * 2 + 1];
          const p = cross(ax, ay, bx, byy, px, py) * side;
          const q = cross(ax, ay, bx, byy, qx, qy) * side;
          if (p >= 0) out.push(px, py);
          if ((p > 0 && q < 0) || (p < 0 && q > 0)) out.push(px + ((qx - px) * p) / (p - q), py + ((qy - py) * p) / (p - q));
        }
      }
      return out;
    }

    /** The corners of a shape joined into triangles. */
    function join(pts, first, b) {
      const n = pts.length / 2;
      const add = (i, j, k) => { order[joined++] = first + i; order[joined++] = first + j; order[joined++] = first + k; b[1] += 3; };
      let area = 0;
      for (let k = 0; k < n; k++) area += pts[k * 2] * pts[((k + 1) % n) * 2 + 1] - pts[((k + 1) % n) * 2] * pts[k * 2 + 1];
      const side = area < 0 ? -1 : 1;
      const turn = (i, j, k) => cross(pts[i * 2], pts[i * 2 + 1], pts[j * 2], pts[j * 2 + 1], pts[k * 2], pts[k * 2 + 1]) * side;
      const left = [];
      let convex = true;
      for (let k = 0; k < n; k++) {
        left.push(k);
        if (turn((k + n - 1) % n, k, (k + 1) % n) < -0.01) convex = false;
      }
      // Not convex: snip off one corner at a time that has no other inside it.
      while (!convex && left.length > 3) {
        const m = left.length;
        let ear = -1;
        for (let k = 0; k < m && ear < 0; k++) {
          const [i, j, l] = [left[(k + m - 1) % m], left[k], left[(k + 1) % m]];
          if (turn(i, j, l) <= 0) continue;
          let empty = true;
          for (let q = 0; q < m && empty; q++) {
            const v = left[q];
            if (v === i || v === j || v === l) continue;
            if (turn(i, j, v) >= 0 && turn(j, l, v) >= 0 && turn(l, i, v) >= 0) empty = false;
          }
          if (empty) ear = k;
        }
        if (ear < 0) break; // it crosses itself: near enough
        const m2 = left.length;
        add(left[(ear + m2 - 1) % m2], left[ear], left[(ear + 1) % m2]);
        left.splice(ear, 1);
      }
      for (let k = 1; k + 1 < left.length; k++) add(left[0], left[k], left[k + 1]);
    }

    /** A filled shape. paint: { page, uv, col }. */
    function shape(points, paint) {
      if (paint.col[3] === 0 && !paint.glow) return;
      let pts = points;
      if (state.clip) for (const c of state.clip) { pts = cut(pts, c); if (pts.length < 6) return; }
      let x0 = Infinity;
      let x1 = -Infinity;
      let y0 = Infinity;
      let y1 = -Infinity;
      for (let k = 0; k < pts.length; k += 2) {
        x0 = Math.min(x0, pts[k]); x1 = Math.max(x1, pts[k]);
        y0 = Math.min(y0, pts[k + 1]); y1 = Math.max(y1, pts[k + 1]);
      }
      if (!(x1 > 0 && x0 < wide && y1 > 0 && y0 < high)) return; // out of sight
      const n = pts.length / 2;
      if (n < 3 || corners + n > CORNERS || joined + n * 3 > order.length) return;
      const b = batch(paint.page);
      if (paint.page >= 0) pages[paint.page].used = scene;
      const first = corners;
      for (let k = 0; k < pts.length; k += 2) corner(pts[k], pts[k + 1], paint.uv, paint.col);
      join(pts, first, b);
    }

    // ---- Colours and gradients -------------------------------------------------

    const scratch = new OffscreenCanvas(1, 1).getContext('2d');
    const parsed = new Map();
    /** [r, g, b, a], a from 0 to 1. */
    function colour(css) {
      let c = parsed.get(css);
      if (c) return c;
      scratch.fillStyle = '#000';
      scratch.fillStyle = css;
      const v = scratch.fillStyle;
      if (v[0] === '#') c = [parseInt(v.slice(1, 3), 16), parseInt(v.slice(3, 5), 16), parseInt(v.slice(5, 7), 16), 1];
      else c = v.match(/[\d.]+/g).map(Number);
      if (parsed.size > 3000) parsed.clear();
      parsed.set(css, c);
      return c;
    }
    class Gradient {
      constructor(round, at) { this.round = round; this.at = at; this.stops = []; }
      addColorStop(at, css) {
        // A little coarse, so one that's always changing doesn't need a new tile each time.
        const [r, g, b, a] = colour(css);
        const s = (v) => Math.min(255, Math.round(v / 6) * 6);
        this.stops.push([Math.round(at * 100) / 100, `rgba(${s(r)},${s(g)},${s(b)},${Math.round(a * 50) / 50})`]);
      }
    }
    const RAMP = 256; // a gradient along a line, with as much again either side
    const ROUND = 128; // one from a middle, twice as wide as it goes
    function gradientTile(g) {
      const [, , r0, , , r1] = g.at;
      const inner = g.round ? Math.round((r0 / r1) * 50) / 50 : 0;
      return known(`${g.round ? 'round' : 'ramp'}|${inner}|${g.stops.join('|')}`, () => tileOf(g.round ? ROUND : RAMP, g.round ? ROUND : 4, (x) => {
        const m = ROUND / 2;
        const real = g.round ? x.createRadialGradient(m, m, (inner * m) / 2, m, m, m / 2) : x.createLinearGradient(RAMP / 4, 0, (RAMP * 3) / 4, 0);
        g.stops.forEach(([at, css]) => real.addColorStop(Math.max(0, Math.min(1, at)), css));
        x.fillStyle = real;
        x.fillRect(-1, -1, RAMP + 2, RAMP + 2);
      }));
    }
    /** The inside of a tile, as limits for its corners' places in the page. */
    const within = (t, uv) => Object.assign(uv, { x0: (t.x + 1) * 16, y0: (t.y + 1) * 16, x1: (t.x + t.w - 1) * 16, y1: (t.y + t.h - 1) * 16 });

    /** What to fill or stroke with, as it is now. */
    function paintOf(style) {
      const alpha = state.globalAlpha;
      if (style instanceof Gradient) {
        const t = style.stops.length ? gradientTile(style) : null;
        if (!t) return null;
        // From the picture back to the drawing's own units, then on to the tile.
        const { a, b, c, d, e, f } = state.m;
        const det = a * d - b * c;
        if (!det) return null;
        const ux = (px, py) => [(d * px - c * py + c * f - d * e) / det, (-b * px + a * py + b * e - a * f) / det];
        const [x0, y0, r0, x1, y1, r1] = style.at;
        const to = style.round
          ? ([x, y]) => [t.x + 1 + ROUND / 2 + ((x - x1) / r1) * (ROUND / 4), t.y + 1 + ROUND / 2 + ((y - y1) / r1) * (ROUND / 4)]
          : ([x, y]) => [t.x + 1 + RAMP / 4 + (((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / ((x1 - x0) ** 2 + (y1 - y0) ** 2 || 1)) * (RAMP / 2), t.y + 3];
        void r0;
        const o = to(ux(0, 0));
        const i = to(ux(1, 0));
        const j = to(ux(0, 1));
        const v = Math.round(255 * alpha);
        return { page: t.page, col: [v, v, v, v], uv: within(t, { a: i[0] - o[0], b: i[1] - o[1], c: j[0] - o[0], d: j[1] - o[1], e: o[0], f: o[1] }) };
      }
      if (typeof style !== 'string') return null;
      const [r, g, b, a] = colour(style);
      const k = a * alpha;
      const glow = state.globalCompositeOperation === 'lighter'; // adds to what's there
      return { page: -1, uv: null, glow, col: [Math.round(r * k), Math.round(g * k), Math.round(b * k), glow ? 0 : Math.round(255 * k)] };
    }

    // ---- The pen ---------------------------------------------------------------

    let wide = 1; // the picture, in pixels
    let high = 1;
    const plain = () => ({
      m: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
      clip: null,
      dash: [],
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      miterLimit: 10,
      lineDashOffset: 0,
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      font: '10px sans-serif',
      textAlign: 'start',
      textBaseline: 'alphabetic',
      imageSmoothingEnabled: true,
    });
    let state = plain();
    let saved = [];
    let subs = []; // the path: { pts, closed, disc }
    let sub = null;
    let lx = 0; // where it's got to, in the drawing's own units
    let ly = 0;

    const scaleOf = () => Math.sqrt(Math.abs(state.m.a * state.m.d - state.m.b * state.m.c));
    function point(x, y) {
      const { a, b, c, d, e, f } = state.m;
      sub.pts.push(a * x + c * y + e, b * x + d * y + f);
      sub.disc = null;
      lx = x;
      ly = y;
    }
    function begin() {
      sub = { pts: [], closed: false, disc: null };
      subs.push(sub);
    }
    function multiply(a, b, c, d, e, f) {
      const m = state.m;
      state.m = {
        a: m.a * a + m.c * b, b: m.b * a + m.d * b, c: m.a * c + m.c * d, d: m.b * c + m.d * d, e: m.a * e + m.c * f + m.e, f: m.b * e + m.d * f + m.f,
      };
    }

    // A thick line along some points: one ribbon, its edges meeting halfway round each bend.
    function ribbon(raw, closed, width, paint, round, square) {
      const pts = [];
      for (let k = 0; k < raw.length; k += 2) {
        const n = pts.length;
        if (!n || Math.abs(raw[k] - pts[n - 2]) + Math.abs(raw[k + 1] - pts[n - 1]) > 0.05) pts.push(raw[k], raw[k + 1]);
      }
      let n = pts.length / 2;
      let loop = closed && n > 2;
      if (loop && Math.abs(pts[0] - pts[n * 2 - 2]) + Math.abs(pts[1] - pts[n * 2 - 1]) < 0.05) { pts.length -= 2; n--; loop = n > 2; }
      const w = Math.max(0.9, width) / 2;
      const blob = (x, y) => {
        const c = [];
        const m = w > 4 ? 12 : 8;
        for (let k = 0; k < m; k++) c.push(x + Math.cos((k / m) * TAU) * w, y + Math.sin((k / m) * TAU) * w);
        shape(c, paint);
      };
      if (n < 2) { if (n && round) blob(pts[0], pts[1]); return; }
      const at = (k) => ((k % n) + n) % n;
      const dir = (k) => {
        const i = at(k) * 2;
        const j = at(k + 1) * 2;
        const dx = pts[j] - pts[i];
        const dy = pts[j + 1] - pts[i + 1];
        const l = Math.hypot(dx, dy) || 1;
        return [dx / l, dy / l];
      };
      const solid = paint.col[3] > 250;
      let prev = null;
      let start = null;
      const last = loop ? n : n - 1;
      for (let k = 0; k <= last; k++) {
        const x = pts[at(k) * 2];
        const y = pts[at(k) * 2 + 1];
        const into = k > 0 || loop ? dir(k - 1) : null;
        const out = k < last || loop ? dir(k) : null;
        const d = into || out;
        const o = out || into;
        let nx = -(d[1] + o[1]);
        let ny = d[0] + o[0];
        const l = Math.hypot(nx, ny);
        const half = l / 2; // the cosine of half the bend
        let here;
        if (half > 0.45) {
          nx /= l * half;
          ny /= l * half;
          here = [x + nx * w, y + ny * w, x - nx * w, y - ny * w];
        } else here = null;
        const flat = (v, ex) => [x - v[1] * w + v[0] * ex, y + v[0] * w + v[1] * ex, x + v[1] * w + v[0] * ex, y - v[0] * w + v[1] * ex];
        const end = !loop && square ? w : 0;
        if (prev) {
          const q = here && !(k === last && end) ? here : flat(into, k === last ? end : 0);
          shape([prev[0], prev[1], q[0], q[1], q[2], q[3], prev[2], prev[3]], paint);
        }
        if (!here && k > 0 && k < last + (loop ? 1 : 0) && solid) blob(x, y); // a sharp bend
        prev = out ? (here && !(k === 0 && end) ? here : flat(out, k === 0 ? -end : 0)) : null;
        if (!start) start = prev;
      }
      if (round && !loop && w > 0.8) { blob(pts[0], pts[1]); blob(pts[n * 2 - 2], pts[n * 2 - 1]); }
    }
    function dashes(pts, closed, pattern, offset, each) {
      const all = closed ? pts.concat(pts[0], pts[1]) : pts;
      let k = 0;
      let left = pattern[0];
      let skip = offset;
      while (skip > 0) { const d = Math.min(skip, left); skip -= d; left -= d; if (left <= 0) { k++; left = pattern[k % pattern.length]; } }
      let run = k % 2 ? null : [all[0], all[1]];
      for (let i = 0; i + 3 < all.length; i += 2) {
        let [x, y] = [all[i], all[i + 1]];
        const [x1, y1] = [all[i + 2], all[i + 3]];
        let l = Math.hypot(x1 - x, y1 - y);
        while (l > 0.01) {
          const d = Math.min(l, left);
          x += ((x1 - x) * d) / l;
          y += ((y1 - y) * d) / l;
          l -= d;
          left -= d;
          if (run) run.push(x, y);
          if (left <= 0.01) {
            if (run) { each(run); run = null; } else run = [x, y];
            k++;
            left = pattern[k % pattern.length];
          }
        }
      }
      if (run && run.length > 2) each(run);
    }

    const DISCS = [32, 128];
    const discTile = (size) => known(`disc${size}`, () => tileOf(size, size, (x) => {
      x.fillStyle = '#fff';
      x.beginPath();
      x.arc(size / 2, size / 2, size / 2, 0, TAU);
      x.fill();
    }));
    /** Part of a tile put on the shape (x, y, w, h) in the drawing's units. */
    function stamp(t, sx, sy, sw, sh, x, y, w, h, col) {
      const { a, b, c, d, e, f } = state.m;
      const at = (px, py) => [a * px + c * py + e, b * px + d * py + f];
      const [p, q, r, s] = [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h)];
      // From the picture to the page: where it lands, undone.
      const ia = (a * w) / sw;
      const ib = (b * w) / sw;
      const ic = (c * h) / sh;
      const id = (d * h) / sh;
      const det = ia * id - ib * ic;
      if (!det) return;
      const uv = within(t, { a: id / det, b: -ib / det, c: -ic / det, d: ia / det, e: 0, f: 0 });
      uv.e = t.x + 1 + sx - (uv.a * p[0] + uv.c * p[1]);
      uv.f = t.y + 1 + sy - (uv.b * p[0] + uv.d * p[1]);
      shape([...p, ...q, ...r, ...s], { page: t.page, uv, col });
    }
    const solidity = () => { const v = Math.round(255 * state.globalAlpha); return [v, v, v, v]; };

    function words(text, x, y, stroked) {
      const style = stroked ? state.strokeStyle : state.fillStyle;
      if (typeof style !== 'string' || !text) return;
      const s = scaleOf();
      const k = s > 2.2 ? 3 : s > 1.45 ? 2 : s > 1 ? 1.5 : s > 0.6 ? 1 : 0.6; // sharp enough, but not a tile for every size
      const { font, textAlign, textBaseline, lineWidth, lineJoin } = state;
      const line = stroked ? lineWidth : 0;
      const key = `text${lettering}|${text}|${font}|${textAlign}|${textBaseline}|${style}|${line}|${k}`;
      let box = null;
      const t = known(key, () => {
        scratch.font = font;
        const w = scratch.measureText(text).width;
        const size = parseFloat((/([\d.]+)px/.exec(font) || [0, 10])[1]);
        const pad = line / 2 + size * 0.15 + 2;
        const from = textAlign === 'center' ? w / 2 : textAlign === 'right' || textAlign === 'end' ? w : 0;
        const up = textBaseline === 'middle' ? size * 0.75 : size * 1.1;
        box = { left: from + pad, up: up + pad, w: Math.ceil((w + pad * 2) * k), h: Math.ceil((size * 1.45 + pad * 2) * k) };
        const made = tileOf(box.w, box.h, (c) => {
          c.scale(k, k);
          c.font = font;
          c.textAlign = textAlign;
          c.textBaseline = textBaseline;
          if (stroked) { c.lineWidth = line; c.lineJoin = lineJoin; c.strokeStyle = style; c.strokeText(text, box.left, box.up); }
          else { c.fillStyle = style; c.fillText(text, box.left, box.up); }
        });
        if (made) made.box = box;
        return made;
      });
      if (t) stamp(t, 0, 0, t.box.w, t.box.h, x - t.box.left, y - t.box.up, t.box.w / k, t.box.h / k, solidity());
    }

    const pen = {
      save() { saved.push(state); state = { ...state }; },
      restore() { if (saved.length) state = saved.pop(); },
      translate(x, y) { multiply(1, 0, 0, 1, x, y); },
      scale(x, y) { multiply(x, 0, 0, y, 0, 0); },
      rotate(r) { multiply(Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0); },
      transform: multiply,
      setTransform(a, b, c, d, e, f) { state.m = { a, b, c, d, e, f }; },
      getTransform: () => ({ ...state.m }),
      setLineDash(d) { state.dash = d.length % 2 ? d.concat(d) : d.slice(); },
      createLinearGradient: (x0, y0, x1, y1) => new Gradient(false, [x0, y0, 0, x1, y1, 1]),
      createRadialGradient: (x0, y0, r0, x1, y1, r1) => new Gradient(true, [x0, y0, r0, x1, y1, r1]),
      measureText(text) { scratch.font = state.font; return scratch.measureText(text); },

      beginPath() { subs = []; sub = null; },
      moveTo(x, y) { begin(); point(x, y); },
      lineTo(x, y) { if (!sub) begin(); point(x, y); },
      closePath() {
        if (!sub) return;
        sub.closed = true;
        const [x, y] = sub.pts;
        const next = { pts: [x, y], closed: false, disc: null };
        sub = next; // anything more starts from the beginning of this one
        subs.push(next);
      },
      quadraticCurveTo(cx, cy, x, y) {
        if (!sub) { begin(); point(cx, cy); }
        const [x0, y0] = [lx, ly];
        const n = Math.max(3, Math.min(12, Math.ceil(Math.sqrt((Math.hypot(cx - x0, cy - y0) + Math.hypot(x - cx, y - cy)) * scaleOf()) * 0.8)));
        for (let k = 1; k <= n; k++) {
          const t = k / n;
          const u = 1 - t;
          point(u * u * x0 + 2 * u * t * cx + t * t * x, u * u * y0 + 2 * u * t * cy + t * t * y);
        }
      },
      bezierCurveTo(ax, ay, bx, by, x, y) {
        if (!sub) { begin(); point(ax, ay); }
        const [x0, y0] = [lx, ly];
        const n = Math.max(4, Math.min(16, Math.ceil(Math.sqrt((Math.hypot(ax - x0, ay - y0) + Math.hypot(bx - ax, by - ay) + Math.hypot(x - bx, y - by)) * scaleOf()))));
        for (let k = 1; k <= n; k++) {
          const t = k / n;
          const u = 1 - t;
          point(u * u * u * x0 + 3 * u * u * t * ax + 3 * u * t * t * bx + t * t * t * x, u * u * u * y0 + 3 * u * u * t * ay + 3 * u * t * t * by + t * t * t * y);
        }
      },
      ellipse(x, y, rx, ry, rot, from, to, back) {
        let round = to - from;
        if (back) { if (round <= -TAU) round = -TAU; else { round %= TAU; if (round > 0) round -= TAU; } } else if (round >= TAU) round = TAU;
        else { round %= TAU; if (round < 0) round += TAU; }
        const alone = !sub || !sub.pts.length;
        if (!sub) begin();
        const whole = Math.abs(round) >= TAU - 0.001;
        const r = Math.max(rx, ry) * scaleOf();
        const n = Math.max(2, Math.ceil(Math.min(40, 6 + Math.sqrt(r) * 2.4) * (Math.abs(round) / TAU)));
        const c = Math.cos(rot);
        const s = Math.sin(rot);
        for (let k = 0; k <= n; k++) {
          const a = from + (round * k) / n;
          const ex = Math.cos(a) * rx;
          const ey = Math.sin(a) * ry;
          point(x + ex * c - ey * s, y + ex * s + ey * c);
        }
        if (alone && whole) sub.disc = { m: { ...state.m }, x, y, rx, ry, rot, r };
      },
      arc(x, y, r, from, to, back) { pen.ellipse(x, y, r, r, 0, from, to, back); },
      arcTo(x1, y1, x2, y2, r) {
        if (!sub) { begin(); point(x1, y1); return; }
        const a = Math.atan2(ly - y1, lx - x1);
        const b = Math.atan2(y2 - y1, x2 - x1);
        let d = b - a;
        while (d > Math.PI) d -= TAU;
        while (d < -Math.PI) d += TAU;
        const half = Math.abs(d) / 2;
        if (half < 0.01 || Math.abs(half - Math.PI / 2) < 0.01 || !r) { point(x1, y1); return; }
        const far = r / Math.sin(half);
        const mid = a + d / 2;
        const cx = x1 + Math.cos(mid) * far;
        const cy = y1 + Math.sin(mid) * far;
        const s = Math.sign(d);
        pen.arc(cx, cy, r, a - (s * Math.PI) / 2, b + (s * Math.PI) / 2, s > 0);
      },
      rect(x, y, w, h) {
        begin();
        point(x, y);
        point(x + w, y);
        point(x + w, y + h);
        point(x, y + h);
        pen.closePath();
      },
      roundRect(x, y, w, h, radii) {
        const all = Array.isArray(radii) ? radii : [radii];
        const [p, q = p, r = p, s = q] = all;
        const most = Math.min(Math.abs(w), Math.abs(h)) / 2;
        const k = (v) => Math.max(0, Math.min(most, v || 0));
        begin();
        const bend = (cx, cy, rad, from) => {
          if (rad * scaleOf() < 0.6) { point(cx, cy); return; }
          const n = Math.max(2, Math.min(6, Math.ceil(Math.sqrt(rad * scaleOf()))));
          for (let i = 0; i <= n; i++) {
            const a = from + ((Math.PI / 2) * i) / n;
            point(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
          }
        };
        const [a, b, c, d] = [k(p), k(q), k(r), k(s)];
        bend(x + a, y + a, a, Math.PI);
        bend(x + w - b, y + b, b, -Math.PI / 2);
        bend(x + w - c, y + h - c, c, 0);
        bend(x + d, y + h - d, d, Math.PI / 2);
        pen.closePath();
      },
      clip() {
        const s = subs.find((v) => v.pts.length >= 6);
        state.clip = [...(state.clip || []), s ? s.pts.slice() : [0, 0, 0, 0, 0, 0]];
      },

      fill() {
        const paint = paintOf(state.fillStyle);
        if (!paint) return;
        for (const s of subs) {
          if (s.pts.length < 6) continue;
          const o = s.disc;
          const t = o && !paint.uv && o.r > 1.5 ? discTile(o.r > 24 ? DISCS[1] : DISCS[0]) : null;
          if (t) { // a round thing is a round picture, smooth at its edge
            const was = state.m;
            state.m = o.m;
            multiply(Math.cos(o.rot), Math.sin(o.rot), -Math.sin(o.rot), Math.cos(o.rot), o.x, o.y);
            stamp(t, 0, 0, t.w - 2, t.h - 2, -o.rx, -o.ry, o.rx * 2, o.ry * 2, paint.col);
            state.m = was;
          } else shape(s.pts, paint);
        }
      },
      stroke() {
        const paint = paintOf(state.strokeStyle);
        if (!paint) return;
        const k = scaleOf();
        const width = state.lineWidth * k;
        for (const s of subs) {
          if (s.pts.length < 2 || (s.pts.length === 2 && subs.length > 1)) continue;
          const round = state.lineCap === 'round';
          const square = state.lineCap === 'square';
          if (state.dash.some((d) => d > 0)) dashes(s.pts, s.closed, state.dash.map((d) => Math.max(0.5, d * k)), Math.max(0, state.lineDashOffset * k), (run) => ribbon(run, false, width, paint, round, square));
          else ribbon(s.pts, s.closed || !!s.disc, width, paint, round, square);
        }
      },
      fillRect(x, y, w, h) {
        const paint = paintOf(state.fillStyle);
        if (!paint) return;
        const { a, b, c, d, e, f } = state.m;
        const at = (px, py) => [a * px + c * py + e, b * px + d * py + f];
        shape([...at(x, y), ...at(x + w, y), ...at(x + w, y + h), ...at(x, y + h)], paint);
      },
      strokeRect(x, y, w, h) {
        const was = [subs, sub];
        pen.beginPath();
        pen.rect(x, y, w, h);
        pen.stroke();
        [subs, sub] = was;
      },
      /** Sends a picture that'll be wanted soon. */
      keep(c) { tileOfCanvas(c); },
      clearRect() {}, // every scene starts empty
      fillText(text, x, y) { words(String(text), x, y, false); },
      strokeText(text, x, y) { words(String(text), x, y, true); },
      drawImage(img, ...r) {
        const t = tileOfCanvas(img);
        if (!t) return;
        const [sx, sy, sw, sh, x, y, w, h] = r.length === 8 ? r : [0, 0, img.width, img.height, r[0], r[1], r[2] === undefined ? img.width : r[2], r[3] === undefined ? img.height : r[3]];
        if (sw > 0 && sh > 0) stamp(t, sx, sy, sw, sh, x, y, w, h, solidity());
      },
    };
    // Its settings (fillStyle and so on) are part of what save() keeps.
    for (const name of Object.keys(plain())) {
      if (name === 'm' || name === 'clip' || name === 'dash') continue;
      Object.defineProperty(pen, name, { get: () => state[name], set: (v) => { state[name] = v; }, enumerable: true });
    }
    Object.defineProperty(pen, 'canvas', { get: () => ({ width: wide, height: high }) });

    /** Starts a new scene, w x h pixels. */
    function start(w, h) {
      wide = w;
      high = h;
      state = plain();
      saved = [];
      subs = [];
      sub = null;
      corners = 0;
      joined = 0;
      batches = [];
      scene++;
    }
    /**
     * The scene so far, for the TV: its number, size, how many batches and
     * corners, each batch's page and length, the corners, and their order.
     */
    function finish(n) {
      const head = 16 + batches.length * 8;
      const data = new ArrayBuffer(head + corners * 12 + joined * 2);
      const v = new DataView(data);
      v.setUint32(0, n, true);
      v.setUint16(4, wide, true);
      v.setUint16(6, high, true);
      v.setUint32(8, batches.length, true);
      v.setUint32(12, corners, true);
      batches.forEach(([page, count], k) => { v.setUint32(16 + k * 8, page, true); v.setUint32(20 + k * 8, count, true); });
      new Uint8Array(data).set(new Uint8Array(bytes, 0, corners * 12), head);
      new Uint8Array(data).set(new Uint8Array(order.buffer, 0, joined * 2), head + corners * 12);
      return data;
    }
    return { pen, start, finish, PAGE };
  }

  // ---- Small enough for the Wi-Fi --------------------------------------------

  // A scene is one message in many packets, and one lost packet loses it all
  // and holds up the next. Corners are near the ones before them, so what's
  // sent is how each differs from the last, low bytes and high bytes apart,
  // squeezed: about a seventh of the size. Then the scene's number again, in front.

  const zig = (d) => ((d << 17 >> 16) ^ (d << 16 >> 31)) & 0xffff; // small either side of 0 is small
  const zag = (z) => (z >>> 1) ^ -(z & 1);

  /** The parts of a scene: where its corners start, how many, and how many of `order`. */
  function parts(view) {
    const head = 16 + view.getUint32(8, true) * 8;
    const count = view.getUint32(12, true);
    return { head, count, orders: (view.byteLength - head - count * 12) / 2 };
  }
  function differences(data) {
    const view = new DataView(data);
    const { head, count, orders } = parts(view);
    const from = new Uint8Array(data);
    const to = new Uint8Array(data.byteLength);
    to.set(from.subarray(0, head));
    let at = head;
    const pairs = (start, step, many) => {
      let last = 0;
      for (let k = 0, o = start; k < many; k++, o += step) {
        const v = from[o] | from[o + 1] << 8;
        const z = zig(v - last);
        last = v;
        to[at + k] = z;
        to[at + many + k] = z >> 8;
      }
      at += many * 2;
    };
    for (let c = 0; c < 8; c += 2) pairs(head + c, 12, count);
    for (let c = 8; c < 12; c++) {
      let last = 0;
      for (let k = 0, o = head + c; k < count; k++, o += 12) { to[at++] = from[o] - last; last = from[o]; }
    }
    pairs(head + count * 12, 2, orders);
    return to;
  }
  function putTogether(from) {
    const view = new DataView(from.buffer, from.byteOffset, from.byteLength);
    const { head, count, orders } = parts(view);
    const to = new Uint8Array(from.byteLength);
    to.set(from.subarray(0, head));
    let at = head;
    const pairs = (start, step, many) => {
      let last = 0;
      for (let k = 0, o = start; k < many; k++, o += step) {
        last = (last + zag(from[at + k] | from[at + many + k] << 8)) & 0xffff;
        to[o] = last;
        to[o + 1] = last >> 8;
      }
      at += many * 2;
    };
    for (let c = 0; c < 8; c += 2) pairs(head + c, 12, count);
    for (let c = 8; c < 12; c++) {
      let last = 0;
      for (let k = 0, o = head + c; k < count; k++, o += 12) { last = (last + from[at++]) & 255; to[o] = last; }
    }
    pairs(head + count * 12, 2, orders);
    return to.buffer;
  }
  const through = (bytes, stream) => new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer();

  /** A scene from finish(), as it's sent. */
  async function pack(data) {
    const small = new Uint8Array(await through(differences(data), new CompressionStream('deflate')));
    const out = new Uint8Array(small.length + 4);
    out.set(new Uint8Array(data, 0, 4));
    out.set(small, 4);
    return out.buffer;
  }
  /** And back again, on the TV. */
  async function unpack(sent) {
    return putTogether(new Uint8Array(await through(new Uint8Array(sent, 4), new DecompressionStream('deflate'))));
  }

  root.BoxerPieces = { create, pack, unpack, PAGE, PAGES, can: () => Boolean(root.OffscreenCanvas && root.Worker && root.CompressionStream) };
}(typeof self !== 'undefined' ? self : this));
