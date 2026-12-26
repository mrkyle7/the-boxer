// The look shared by the fights and the adventure: shaded sprites, comic
// impact bursts, springy numbers, bevelled bars, ropes that twang, light beams
// and textures. Drawing only: nothing here is seen by the simulation.
(function (root) {
  'use strict';

  const INK = '#1a1625'; // outlines, everywhere
  const TAU = Math.PI * 2;
  /** Things that fly about move a 60th of a second at a time: how many of those have gone by in `dt` seconds. */
  const steps = (dt) => Math.max(1, Math.round(dt * 60));
  const clamp01 = (v) => Math.max(0, Math.min(1, v));

  // Players who ask their device for less movement get no freezes, and gentler
  // shakes and flashes.
  const calmQuery = root.matchMedia ? root.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const calm = () => !!(calmQuery && calmQuery.matches);

  // A steady pseudo-random number for a position, for textures.
  const hash = (n) => {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };

  // ---- Sprites ---------------------------------------------------------------
  //
  // A character is drawn as before, but into an offscreen canvas. There it gets
  // light from the top left (a warm edge), shade at the bottom right (a cool
  // crescent, with a thin rim of light on its very edge) and a dark outline,
  // and then goes on the real canvas as one picture.

  // All that copying is too much for an old machine, so it only happens when
  // there's time to spare (perf.js); otherwise the drawing goes straight on the
  // real canvas, with just the ink round each part of it.
  let keeping = false; // painting something once, to be copied: always done properly
  const fine = () => keeping || !root.BoxerPerf || root.BoxerPerf.fine();
  const slowness = () => (root.BoxerPerf ? root.BoxerPerf.level() : 0);
  const behind = () => !!root.BoxerPerf && root.BoxerPerf.behind();
  function properly(paint) {
    const was = keeping;
    keeping = true;
    try { paint(); } finally { keeping = was; }
  }

  // The canvases it's put together on, a set for each size (in steps), so a
  // small creature doesn't pay for copying a boss-sized one. The soft light and
  // shade are worked out at half size.
  const STEP = 96;
  let sets = new Map();
  function buffers(w, h) {
    const cw = Math.ceil(w / STEP) * STEP;
    const ch = Math.ceil(h / STEP) * STEP;
    const key = cw * 10000 + ch;
    let set = sets.get(key);
    if (!set) {
      if (sets.size >= 14) sets = new Map(); // the window's been resized, or a new level
      set = {};
      for (const [name, part] of [['art', 1], ['solid', 1], ['half', 2], ['edge', 2], ['out', 1]]) {
        const c = document.createElement('canvas');
        c.width = cw / part;
        c.height = ch / part;
        set[name] = { c, x: c.getContext('2d') };
      }
      sets.set(key, set);
    }
    return set;
  }
  function fresh(b) {
    const x = b.x;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.globalAlpha = 1;
    x.globalCompositeOperation = 'source-over';
    x.clearRect(0, 0, b.c.width, b.c.height);
    return b;
  }

  let inSprite = false;
  let dpr = 1;
  /** The canvas's pixel ratio, told once a frame. */
  function setDpr(v) { dpr = v; }

  /**
   * Draws `draw(ctx)` as a shaded, outlined sprite.
   * box: [x0, y0, x1, y1], what it covers, in ctx's own units.
   * opts.flash: 0 to 1, how white-hot it is from being hit.
   */
  function sprite(ctx, box, opts, draw) {
    if (inSprite || !fine()) { draw(ctx); return; }
    const m = ctx.getTransform();
    const xs = [];
    const ys = [];
    for (const [bx, by] of [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]]]) {
      xs.push(m.a * bx + m.c * by + m.e);
      ys.push(m.b * bx + m.d * by + m.f);
    }
    const pad = Math.ceil(4 * dpr);
    const x0 = Math.max(-pad, Math.floor(Math.min(...xs)) - pad);
    const y0 = Math.max(-pad, Math.floor(Math.min(...ys)) - pad);
    // Even, so half of it is a whole number of pixels.
    const w = Math.ceil((Math.min(ctx.canvas.width + pad, Math.ceil(Math.max(...xs)) + pad) - x0) / 2) * 2;
    const h = Math.ceil((Math.min(ctx.canvas.height + pad, Math.ceil(Math.max(...ys)) + pad) - y0) / 2) * 2;
    if (!(w > 0 && h > 0)) return;

    const set = buffers(w, h);
    const A = fresh(set.art);
    A.x.save();
    A.x.setTransform(m.a, m.b, m.c, m.d, m.e - x0, m.f - y0);
    inSprite = true;
    try { draw(A.x); } finally { inSprite = false; A.x.restore(); }
    A.x.setTransform(1, 0, 0, 1, 0, 0);
    A.x.globalAlpha = 1;

    const stamp = (x, src, dx, dy) => x.drawImage(src.c, 0, 0, w, h, dx, dy, w, h);
    // The solid parts only: a see-through glow or shadow fades to nothing when
    // it's multiplied by itself, so it gets no outline.
    const S = fresh(set.solid);
    stamp(S.x, A, 0, 0);
    S.x.globalCompositeOperation = 'destination-in';
    stamp(S.x, A, 0, 0);
    stamp(S.x, A, 0, 0);
    S.x.globalCompositeOperation = 'source-in';
    S.x.fillStyle = INK;
    S.x.fillRect(0, 0, w, h);

    // An edge of the sprite: what's left of it when a copy, slid over by
    // (dx, dy), is cut out.
    const w2 = w / 2;
    const h2 = h / 2;
    const M = fresh(set.half);
    M.x.drawImage(S.c, 0, 0, w, h, 0, 0, w2, h2);
    A.x.globalCompositeOperation = 'source-atop';
    const edge = (dx, dy, color) => {
      const B = fresh(set.edge);
      B.x.drawImage(M.c, 0, 0, w2, h2, 0, 0, w2, h2);
      B.x.globalCompositeOperation = 'destination-out';
      B.x.drawImage(M.c, 0, 0, w2, h2, dx / 2, dy / 2, w2, h2);
      B.x.globalCompositeOperation = 'source-in';
      B.x.fillStyle = color;
      B.x.fillRect(0, 0, w2, h2);
      A.x.drawImage(B.c, 0, 0, w2, h2, 0, 0, w, h);
    };
    const u = dpr * (opts.depth || 1);
    edge(-5 * u, -5 * u, 'rgba(26,22,84,0.34)');
    edge(3 * u, 3.5 * u, 'rgba(255,232,180,0.4)');
    edge(-1.6 * dpr, -0.5 * dpr, 'rgba(168,214,255,0.7)');

    // Outline, then the sprite over it: straight on to the real canvas, unless
    // it's see-through or glowing, when it has to be put together first.
    const flash = opts.flash > 0.02;
    const apart = flash || ctx.globalAlpha < 0.999;
    const C = apart ? fresh(set.out) : null;
    const to = apart ? C.x : ctx;
    const ox = apart ? 0 : x0;
    const oy = apart ? 0 : y0;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const r = 1.6 * dpr;
    for (const [dx, dy] of [[r, r], [-r, r], [r, -r], [-r, -r]]) stamp(to, S, ox + dx, oy + dy);
    stamp(to, A, ox, oy);
    if (flash) {
      S.x.fillStyle = '#ffffff'; // still 'source-in'
      S.x.fillRect(0, 0, w, h);
      C.x.globalCompositeOperation = 'lighter';
      C.x.globalAlpha = clamp01(opts.flash) * (calm() ? 0.3 : 0.65);
      stamp(C.x, S, 0, 0);
    }
    if (apart) stamp(ctx, C, x0, y0);
    ctx.restore();
  }

  /** Rounds off the shape that was just filled (still ctx's path): light on its top left, shade at its bottom right. */
  function volume(ctx, x, y, rx, ry = rx, k = 1) {
    if (!fine()) return;
    // The light stays top left, whichever way round the drawing is.
    const m = ctx.getTransform();
    const side = m.a < 0 ? -1 : 1;
    const g = ctx.createRadialGradient(x - side * rx * 0.4, y - ry * 0.45, Math.min(rx, ry) * 0.1, x - side * rx * 0.15, y - ry * 0.15, Math.max(rx, ry) * 1.2);
    g.addColorStop(0, `rgba(255,240,205,${0.36 * k})`);
    g.addColorStop(0.42, 'rgba(255,240,205,0)');
    g.addColorStop(0.6, 'rgba(26,22,74,0)');
    g.addColorStop(0.68, `rgba(26,22,74,${0.17 * k})`);
    g.addColorStop(1, `rgba(26,22,74,${0.34 * k})`);
    ctx.fillStyle = g;
    ctx.fill();
  }

  /** How white-hot something is, `now` ms after being hit at `at`. */
  const flashAt = (at, now) => (at ? clamp01(1 - (now - at) / 130) : 0);

  // ---- Squash and stretch ------------------------------------------------------

  /** Squashes `o` flat (or, below 0, stretches it tall); it springs back by itself. */
  function squash(o, amount, now) {
    o.squashBy = amount;
    o.squashT = now;
  }
  /** How squashed `o` is just now: scale by (1 + s, 1 - s). */
  function squashNow(o, now) {
    if (!o.squashT) return 0;
    const t = (now - o.squashT) / 1000;
    if (t > 0.6 || t < 0) return 0;
    return o.squashBy * Math.exp(-t * 8) * Math.cos(t * 24);
  }

  // ---- Impact bursts -------------------------------------------------------------

  const BURST_MS = 230;
  function burst(list, x, y, dir, size, color, now) {
    list.push({ x, y, dir, size, color, at: now, seed: Math.random() * 100 });
    if (list.length > 14) list.shift();
  }
  /** Comic stars, longer the way the blow was going, with lines flying off that way. */
  function drawBursts(ctx, list, now) {
    for (let i = list.length - 1; i >= 0; i--) {
      const b = list[i];
      const t = (now - b.at) / BURST_MS;
      if (t >= 1) { list.splice(i, 1); continue; }
      const grow = t < 0.3 ? 0.45 + (t / 0.3) * 0.7 : 1.15 - (t - 0.3) * 0.3;
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.dir);
      ctx.globalAlpha *= clamp01((1 - t) * 2.2);
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let k = 0; k < 7; k++) {
        const a = (k - 3) * 0.3 + (hash(b.seed + k) - 0.5) * 0.2;
        const far = b.size * (1.25 + t * 1.5 + hash(b.seed + k * 3) * 0.4);
        const len = b.size * 0.6 * (1 - t);
        const c = Math.cos(a);
        const s = Math.sin(a);
        ctx.moveTo(c * far, s * far);
        ctx.lineTo(c * (far + len), s * (far + len));
      }
      ctx.strokeStyle = INK;
      ctx.lineWidth = b.size * 0.15 + 2;
      ctx.stroke();
      ctx.strokeStyle = b.color;
      ctx.lineWidth = b.size * 0.09 + 0.5;
      ctx.stroke();
      const star = (r) => {
        ctx.beginPath();
        for (let k = 0; k < 18; k++) {
          const a = (k / 18) * TAU;
          const spike = k % 2 ? 0.52 : 0.85 + hash(b.seed + k) * 0.4;
          const ahead = 1 + 0.45 * Math.max(0, Math.cos(a));
          ctx.lineTo(Math.cos(a) * r * spike * ahead, Math.sin(a) * r * spike);
        }
        ctx.closePath();
      };
      ctx.lineJoin = 'round';
      star(b.size * grow);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.fillStyle = b.color;
      ctx.fill();
      star(b.size * grow * 0.58);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.restore();
    }
  }

  /** One flying spark: a streak along the way it's going. */
  function streak(ctx, p, size) {
    const v = Math.hypot(p.vx, p.vy) || 1;
    const len = Math.min(11, 2 + v * 1.5);
    ctx.strokeStyle = p.color;
    ctx.lineWidth = size;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x - (p.vx / v) * len, p.y - (p.vy / v) * len);
    ctx.stroke();
    ctx.lineCap = 'butt';
  }

  // ---- Words -----------------------------------------------------------------

  /** Where a floating word is and how big, `age` frames (60ths) after it popped up: up with a spring. */
  function spring(age) {
    const swing = Math.exp(-age * 0.13) * Math.cos(age * 0.34);
    return { rise: 34 * (1 - swing) + age * 0.35, scale: Math.max(0.3, 1 - 0.65 * Math.exp(-age * 0.2) * Math.cos(age * 0.42)) };
  }
  /** tx: { x, y, text, color, size, age, life } (in 60ths of a second). */
  function popText(ctx, tx, font) {
    const s = spring(tx.age);
    ctx.save();
    ctx.globalAlpha *= clamp01((tx.life - tx.age) / 7);
    ctx.translate(tx.x, tx.y - s.rise);
    ctx.scale(s.scale, s.scale);
    ctx.font = `${tx.size}px ${font}`;
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(5, tx.size * 0.26);
    ctx.strokeStyle = INK;
    if (fine()) ctx.strokeText(tx.text, 0, 2.5); // a hard shadow, just below
    ctx.strokeText(tx.text, 0, 0);
    ctx.fillStyle = tx.color;
    ctx.fillText(tx.text, 0, 0);
    ctx.restore();
  }

  // ---- Bars and panels -----------------------------------------------------------

  /** The empty part of a bar, and its frame. */
  function barBack(ctx, w, h, r, rim) {
    const rr = (px, py, pw, ph, pr) => { ctx.beginPath(); ctx.roundRect(px, py, pw, ph, pr); };
    ctx.fillStyle = 'rgba(8,6,16,0.4)';
    rr(-rim, -rim + 3.5, w + rim * 2, h + rim * 2, r + rim);
    ctx.fill();
    ctx.fillStyle = INK;
    rr(-rim, -rim, w + rim * 2, h + rim * 2, r + rim);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1;
    rr(-rim + 0.5, -rim + 0.5, w + rim * 2 - 1, h + rim * 2 - 1, r + rim);
    ctx.stroke();
    ctx.fillStyle = '#373049';
    rr(0, 0, w, h, r);
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.fillRect(1, 0, w - 2, h * 0.3);
  }

  /**
   * A bevelled bar with a drop shadow.
   * o: { frac, color, trail (what was just lost), right (empties from the left) }
   */
  function bar(ctx, x, y, w, h, o) {
    const r = Math.min(5, h / 2);
    const rim = h > 9 ? 3 : 2;
    picture(ctx, `bar|${w}|${h}`, x, y, w, h, 8, (c) => barBack(c, w, h, r, rim));
    const rr = (px, py, pw, ph, pr) => { ctx.beginPath(); ctx.roundRect(px, py, pw, ph, pr); };
    const fill = (frac, color) => {
      const fw = w * clamp01(frac);
      if (fw < 0.5) return;
      const fx = o.right ? x + w - fw : x;
      ctx.fillStyle = color;
      rr(fx, y, fw, h, Math.min(r, fw / 2));
      ctx.fill();
      return [fx, fw];
    };
    if (o.trail) fill(o.trail, '#fff3d6');
    const f = fill(o.frac, o.color);
    if (!f) return;
    // Bevel: light along the top, shade along the bottom, a gleam near the top.
    const [fx, fw] = f;
    const inset = Math.min(1.5, fw / 4);
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    rr(fx + inset, y + h * 0.08, fw - inset * 2, h * 0.38, Math.min(r * 0.6, fw / 4));
    ctx.fill();
    ctx.fillStyle = 'rgba(26,22,74,0.3)';
    rr(fx, y + h * 0.7, fw, h * 0.3, [0, 0, Math.min(r, fw / 2), Math.min(r, fw / 2)]);
    ctx.fill();
    if (h > 9 && fw > 12) {
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.fillRect(fx + 4, y + h * 0.16, fw - 8, 1.5);
    }
  }

  /** A dark panel for the HUD, with a bevelled edge and a drop shadow. */
  function panel(ctx, x, y, w, h, accent) {
    picture(ctx, `panel|${w}|${h}|${accent}`, x, y, w, h, 4, (c) => panelArt(c, 0, 0, w, h, accent));
  }
  function panelArt(ctx, x, y, w, h, accent) {
    const rr = (px, py, pw, ph, pr) => { ctx.beginPath(); ctx.roundRect(px, py, pw, ph, pr); };
    ctx.fillStyle = 'rgba(8,6,16,0.35)';
    rr(x, y + 3, w, h, 7);
    ctx.fill();
    ctx.fillStyle = 'rgba(26,22,37,0.8)';
    rr(x, y, w, h, 7);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    rr(x + 1, y + 1, w - 2, h * 0.42, 6);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.2)';
    ctx.lineWidth = 1;
    rr(x + 0.5, y + 0.5, w - 1, h - 1, 7);
    ctx.stroke();
    if (accent) {
      ctx.fillStyle = accent;
      rr(x, y, 5, h, [7, 0, 0, 7]);
      ctx.fill();
    }
  }

  /** A round marker (a round won, or still to win). */
  function pip(ctx, x, y, r, on) {
    ctx.beginPath();
    ctx.arc(x, y, r + 1.5, 0, TAU);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fillStyle = on ? '#f4c542' : '#4a4360';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x - r * 0.25, y - r * 0.3, r * 0.4, 0, TAU);
    ctx.fillStyle = on ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.15)';
    ctx.fill();
  }

  /** HUD words, with a dark edge to stand out on any sky. */
  function label(ctx, text, x, y, color, width = 4) {
    // Painted once and copied: outlined letters are slow to draw.
    const w = Math.ceil(ctx.measureText(text).width);
    const size = parseFloat(ctx.font.match(/([\d.]+)px/)[1]);
    const from = ctx.textAlign === 'right' ? w : ctx.textAlign === 'center' ? w / 2 : 0;
    const { font, textAlign } = ctx;
    picture(ctx, `label|${text}|${font}|${textAlign}|${color}|${width}`, x - from, y - size, w, size * 1.3, 6, (c) => {
      c.font = font;
      c.textAlign = textAlign;
      labelArt(c, text, from, size, color, width);
    });
  }
  function labelArt(ctx, text, x, y, color, width) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = width;
    ctx.strokeStyle = INK;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  // ---- Ropes -----------------------------------------------------------------

  /** A ring rope: pluck it anywhere along (u, 0 to 1) and it wobbles like a string. */
  function makeRope() {
    const plucks = [];
    return {
      pluck(u, power, now) {
        plucks.push({ u: Math.max(0.12, Math.min(0.88, u)), power, at: now });
        if (plucks.length > 4) plucks.shift();
      },
      /** How far off its rest it is at u. */
      offset(u, now) {
        let y = 0;
        for (let i = plucks.length - 1; i >= 0; i--) {
          const p = plucks[i];
          const t = (now - p.at) / 1000;
          if (t > 1.8) { plucks.splice(i, 1); continue; }
          for (let n = 1; n <= 4; n++) {
            y += (p.power * Math.sin(n * Math.PI * p.u) * Math.sin(n * Math.PI * u) * Math.cos(n * 15 * t) * Math.exp(-t * (1.6 + n * 0.8))) / n;
          }
        }
        return y;
      },
      still: () => plucks.length === 0,
    };
  }

  /** Draws a rope from (x0, y0) to (x1, y1), sagging by `sag`, thick and round. axis 'y': it wobbles up and down; 'x': side to side. */
  function drawRope(ctx, rope, now, x0, y0, x1, y1, sag, color, width, axis = 'y') {
    if (rope && rope.still()) {
      // At rest (the usual) it's a picture.
      const w = x1 - x0;
      const h = y1 - y0 + sag;
      picture(ctx, `rope|${w}|${h}|${sag}|${color}|${width}`, x0, y0, w, h, width + 3, (c) => ropeArt(c, null, now, 0, 0, w, y1 - y0, sag, color, width, axis));
    } else ropeArt(ctx, rope, now, x0, y0, x1, y1, sag, color, width, axis);
  }
  function ropeArt(ctx, rope, now, x0, y0, x1, y1, sag, color, width, axis) {
    ctx.beginPath();
    const n = rope && !rope.still() ? 30 : 12;
    for (let k = 0; k <= n; k++) {
      const u = k / n;
      const off = sag * 4 * u * (1 - u) + (rope ? rope.offset(u, now) : 0);
      const x = x0 + (x1 - x0) * u + (axis === 'x' ? off : 0);
      const y = y0 + (y1 - y0) * u + (axis === 'y' ? off : 0);
      if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.lineJoin = 'round';
    ctx.strokeStyle = INK;
    ctx.lineWidth = width + 3;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
    if (!fine()) return; // it's moving too fast to see the finer light on it
    ctx.save();
    const gleam = width * 0.24;
    ctx.translate(0, width * 0.26);
    ctx.strokeStyle = 'rgba(26,22,74,0.35)';
    ctx.lineWidth = width * 0.45;
    ctx.stroke();
    ctx.translate(0, -width * 0.26 - gleam);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = Math.max(1, width * 0.2);
    ctx.stroke();
    ctx.restore();
  }

  // ---- Light -------------------------------------------------------------------

  /** A soft beam from a lamp at (x, y) down to (tx, ty), spread `half` either side, with dust drifting in it. */
  function beam(ctx, x, y, tx, ty, half, rgb, alpha, clock, motes) {
    if (!fine()) {
      ctx.fillStyle = `rgba(${rgb},${alpha * 0.36})`;
      ctx.beginPath();
      ctx.moveTo(x - 5, y);
      ctx.lineTo(x + 5, y);
      ctx.lineTo(tx + half * 0.7, ty);
      ctx.lineTo(tx - half * 0.7, ty);
      ctx.fill();
      return;
    }
    const g = ctx.createLinearGradient(x, y, tx, ty);
    g.addColorStop(0, `rgba(${rgb},${alpha * 0.45})`);
    g.addColorStop(0.6, `rgba(${rgb},${alpha * 0.2})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    // One inside the other, so the edges are soft.
    for (const k of [1, 0.88, 0.76, 0.64, 0.52, 0.4, 0.28]) {
      ctx.beginPath();
      ctx.moveTo(x - 9 * k, y);
      ctx.lineTo(x + 9 * k, y);
      ctx.lineTo(tx + half * k, ty);
      ctx.lineTo(tx - half * k, ty);
      ctx.fill();
    }
    ctx.fillStyle = `rgb(${rgb})`;
    const saved = ctx.globalAlpha;
    for (let k = 0; k < motes; k++) {
      const seed = k * 7 + x;
      const v = (hash(seed) + clock * (0.012 + hash(seed + 1) * 0.02)) % 1;
      const across = Math.sin(clock * (0.2 + hash(seed + 2) * 0.4) + k * 2) * 0.8;
      const mx = x + (tx - x) * v + across * (9 + (half - 9) * v);
      const my = y + (ty - y) * v;
      ctx.globalAlpha = saved * Math.sin(v * Math.PI) * (0.25 + 0.3 * Math.sin(clock * 1.3 + k * 3) ** 2);
      ctx.beginPath();
      ctx.arc(mx, my, 0.8 + hash(seed + 3) * 1.3, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = saved;
  }

  /** Mist lying across the screen, thickest at the bottom of the band. */
  function fog(ctx, W, y0, y1, rgb, alpha) {
    const g = ctx.createLinearGradient(0, y0, 0, y1);
    g.addColorStop(0, `rgba(${rgb},0)`);
    g.addColorStop(0.75, `rgba(${rgb},${alpha})`);
    g.addColorStop(1, `rgba(${rgb},${alpha * 0.85})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, y0, W, y1 - y0);
  }

  // ---- Textures ------------------------------------------------------------------

  /** Planks with grain, joins and nails. */
  function wood(ctx, x, y, w, h, color, dark, plank = 60) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
    for (let px = x, k = 0; px < x + w; px += plank, k++) {
      const tone = hash(px + k * 3);
      ctx.fillStyle = tone > 0.5 ? `rgba(255,226,170,${(tone - 0.5) * 0.3})` : `rgba(30,14,20,${(0.5 - tone) * 0.35})`;
      ctx.fillRect(px, y, plank, h);
      ctx.strokeStyle = dark;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.5;
      for (let gy = y + 3, n = 0; gy < y + h; gy += 4, n++) {
        const bend = (hash(px + n * 5) - 0.5) * 4;
        const from = px + hash(px + n) * plank * 0.3;
        ctx.beginPath();
        ctx.moveTo(from, gy);
        ctx.quadraticCurveTo(px + plank * 0.5, gy + bend, px + plank * (0.7 + hash(n + px * 2) * 0.3), gy);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = INK;
      ctx.globalAlpha = 0.65;
      if (k) ctx.fillRect(px - 1, y, 2, h);
      for (const nx of [px + 5, px + plank - 6]) {
        ctx.beginPath();
        ctx.arc(nx, y + h * 0.5, 1.4, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = 'rgba(255,236,200,0.25)';
      ctx.fillRect(px + 1, y, 1, h);
    }
    ctx.fillStyle = 'rgba(255,236,200,0.28)';
    ctx.fillRect(x, y, w, 1.5);
    ctx.fillStyle = 'rgba(26,18,40,0.4)';
    ctx.fillRect(x, y + h * 0.76, w, h * 0.24);
    ctx.restore();
  }

  /** Brushed plates, riveted at the corners. */
  function metal(ctx, x, y, w, h, color, dark, plate = 60) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, 'rgba(255,255,255,0.45)');
    g.addColorStop(0.3, 'rgba(255,255,255,0.05)');
    g.addColorStop(0.6, 'rgba(20,20,50,0.1)');
    g.addColorStop(1, 'rgba(20,20,50,0.45)');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    for (let k = 0; k < w / 7; k++) {
      ctx.fillStyle = k % 2 ? 'rgba(255,255,255,0.12)' : 'rgba(20,20,50,0.12)';
      ctx.fillRect(x + hash(x + k) * w, y + hash(k * 3) * h, 10 + hash(k) * 16, 0.8);
    }
    for (let px = x; px < x + w; px += plate) {
      ctx.fillStyle = dark;
      if (px > x) ctx.fillRect(px - 1, y, 2, h);
      ctx.fillStyle = 'rgba(255,255,255,0.3)';
      ctx.fillRect(px + 1, y, 1, h);
      for (const rx of [px + 6, px + plate - 6]) {
        ctx.fillStyle = dark;
        ctx.beginPath();
        ctx.arc(rx, y + h * 0.5, 2, 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.fillRect(rx - 1.2, y + h * 0.5 - 1.4, 1.2, 1.2);
      }
    }
    ctx.restore();
  }

  /** A block of cracked stone. */
  function stone(ctx, x, y, w, h, color, dark, block = 44) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
    for (let px = x, k = 0; px < x + w; px += block, k++) {
      const tone = hash(px + 5);
      ctx.fillStyle = tone > 0.5 ? `rgba(255,220,190,${(tone - 0.5) * 0.25})` : `rgba(10,4,12,${(0.5 - tone) * 0.4})`;
      ctx.fillRect(px, y, block, h);
      for (let n = 0; n < 6; n++) {
        ctx.fillStyle = n % 2 ? 'rgba(255,230,210,0.16)' : 'rgba(10,4,12,0.25)';
        ctx.beginPath();
        ctx.arc(px + hash(px + n) * block, y + hash(px + n * 7) * h, 1 + hash(n) * 1.6, 0, TAU);
        ctx.fill();
      }
      ctx.strokeStyle = dark;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      const jog = (hash(px) - 0.5) * 8;
      ctx.moveTo(px, y);
      ctx.lineTo(px + jog, y + h * 0.5);
      ctx.lineTo(px + jog * 0.3, y + h);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(255,226,200,0.22)';
    ctx.fillRect(x, y, w, 1.5);
    ctx.fillStyle = 'rgba(10,4,20,0.35)';
    ctx.fillRect(x, y + h * 0.75, w, h * 0.25);
    ctx.restore();
  }

  // Textured things are painted once and then copied, like the scenery. The
  // ones used longest ago make way for new ones, whose canvases they pass on.
  const pictures = new Map();
  let stamps = 0;
  const MOST = 96;
  // Words painted before their lettering had loaded are painted again.
  if (root.document && root.document.fonts) root.document.fonts.addEventListener('loadingdone', () => pictures.clear());
  function painted(key, w, h, draw) {
    let p = pictures.get(key);
    if (p) {
      pictures.delete(key); // to the back of the queue
      pictures.set(key, p);
      return p;
    }
    if (pictures.size >= MOST) {
      const [oldest, c] = pictures.entries().next().value;
      pictures.delete(oldest);
      p = c;
    } else p = document.createElement('canvas');
    p.width = w; // (which wipes it, too)
    p.height = h;
    properly(() => draw(p.getContext('2d')));
    p.stamp = ++stamps; // it may be an old one used again: pieces.js needs to know
    pictures.set(key, p);
    return p;
  }
  /** A w x h picture made by draw(ctx) (with `pad` round it), put at (x, y). */
  function picture(ctx, key, x, y, w, h, pad, draw) {
    const p = painted(`${key}|${dpr}`, Math.ceil((w + pad * 2) * dpr), Math.ceil((h + pad * 2) * dpr), (c) => {
      c.scale(dpr, dpr);
      c.translate(pad, pad);
      draw(c);
    });
    ctx.drawImage(p, x - pad, y - pad, p.width / dpr, p.height / dpr);
  }

  /**
   * Shakes the whole picture (W x H) by up to `by`: a touch bigger, so the edges
   * don't show. An older machine gets whole pixels and no zoom, as copying
   * scenery is much slower when it has to be stretched.
   */
  function shakeBy(ctx, W, H, by) {
    const dx = (Math.random() - 0.5) * by;
    const dy = (Math.random() - 0.5) * by;
    if (!fine()) { ctx.translate(snap(dx), snap(dy)); return; }
    const zoom = 1 + (by * 1.2) / H;
    ctx.translate(W / 2 + dx, H / 2 + dy);
    ctx.scale(zoom, zoom);
    ctx.translate(-W / 2, -H / 2);
  }

  /** The nearest place to v that's a whole number of the canvas's pixels. */
  const snap = (v) => Math.round(v * dpr) / dpr;

  /**
   * Scenery that scrolls past: painted a piece at a time and copied from then
   * on. o: {
   *   key,
   *   length: how long it all is,
   *   y0, y1: the top and bottom of it (y0 can be a sum, from x0 and x1),
   *   draw(ctx, x0, x1): paints from x0 to x1 along it,
   * }
   * One piece a frame is painted before it's needed, starting with the nearest,
   * so there's never several to do at once. When the resolution changes, the
   * old pieces do until each has been painted again.
   */
  const PIECE = 256;
  const pieces = new Map();
  let paintedAt = 0; // one a frame
  /** Puts it on ctx, whose left edge is the screen's; `from` is how far along that is. */
  function strip(ctx, W, from, o) {
    const left = Math.round(from * dpr);
    const first = Math.floor(from / PIECE);
    const last = Math.floor((from + W) / PIECE);
    // While the picture shakes, pieces overlap by a pixel to hide the joins.
    const { e } = ctx.getTransform();
    const over = Math.abs(e - Math.round(e)) < 0.01 ? 0 : 1;
    const smooth = ctx.imageSmoothingEnabled;
    for (let n = first; n <= last; n++) {
      let p = pieces.get(`${o.key}|${n}`);
      if (!p || (p.dpr !== dpr && mayPaint())) p = paintPiece(o, n);
      const x = Math.round(n * PIECE * dpr);
      const w = Math.round((n + 1) * PIECE * dpr) - x + over;
      const k = p.dpr / dpr;
      ctx.imageSmoothingEnabled = over > 0 || k !== 1; // pixel for pixel is quicker
      ctx.drawImage(p.c, 0, 0, Math.min(p.c.width, w * k), p.c.height, (x - left) / dpr, p.top, w / dpr, p.c.height / p.dpr);
    }
    ctx.imageSmoothingEnabled = smooth;
    warm(from + W, o, last + 1);
  }
  const mayPaint = () => performance.now() - paintedAt > (behind() ? 90 : 12);
  /** Paints the next piece that's missing, from piece n on, if there's time this frame. */
  function warm(from, o, n = Math.floor(from / PIECE)) {
    if (!mayPaint()) return;
    // Normally all the way to the end; when frames are late, only the very next.
    const end = behind() ? Math.min(o.length, (n + 1) * PIECE) : o.length;
    for (; n * PIECE < end; n++) {
      if (!pieces.has(`${o.key}|${n}`)) { paintPiece(o, n); return; }
    }
  }
  function paintPiece(o, n) {
    paintedAt = performance.now();
    const x0 = n * PIECE;
    const top = snap(typeof o.y0 === 'function' ? o.y0(x0, x0 + PIECE) : o.y0);
    const c = document.createElement('canvas');
    c.width = Math.ceil(PIECE * dpr) + 2;
    c.height = Math.ceil((o.y1 - top) * dpr);
    const x = c.getContext('2d');
    x.setTransform(dpr, 0, 0, dpr, -Math.round(x0 * dpr), -top * dpr);
    properly(() => o.draw(x, x0, x0 + PIECE + 2 / dpr));
    const p = { c, dpr, top };
    pieces.set(`${o.key}|${n}`, p);
    const pen = root.BoxerCast && root.BoxerCast.pen();
    if (pen) pen.keep(c); // on its way to the TV before it's in sight
    return p;
  }
  /** Lets go of the last level's scenery. */
  const clearStrips = () => pieces.clear();

  const api = {
    INK, steps, calm, hash, setDpr, sprite, volume, flashAt, squash, squashNow, burst, drawBursts, streak, spring, popText,
    bar, panel, pip, label, makeRope, drawRope, beam, fog, wood, metal, stone, picture, strip, warm, clearStrips, shakeBy, snap, fine, slowness, properly,
    inSprite: () => inSprite,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BoxerFx = api;
})(typeof self !== 'undefined' ? self : this);
