// Fight settings: the plain ring, or one of the adventure's four landscapes
// (meadow, forest, snowy peaks, volcano) with its platforms and scenery. It
// paints the backdrop behind the fighters; the platforms drawn are the ones the
// fight really has (Game.PLATFORMS).
//
//   drawSide(ctx, W, H, venue, clock, geo, platforms, dpr)
//     geo: { backY, frontY, sBack, sFront }: where the feet are at the back and
//     front of the floor, and how much fighters are scaled there (one on one
//     the two are the same; on a stage the floor has some depth).
(function (root) {
  'use strict';

  const NAMES = ['ring', 'meadow', 'forest', 'snow', 'volcano'];

  const THEMES = {
    meadow: {
      sky: ['#4aa8ff', '#bfe6ff', '#e8f7ff'], far: '#8fb3d9', hills: '#6fc46a', hills2: '#58a954', ground: '#6fc46a',
      top: '#3f9b3a', topLight: '#58c24f', dirt: '#7a4a24', stone: '#5e3417', plank: '#a8662f', plankDark: '#7d4820',
      floor: '#4c9a43', floorLight: '#5fb556', rope: ['#d93b40', '#ffffff', '#f4c542'], post: '#7a4a24',
    },
    forest: {
      sky: ['#070b24', '#1d1f4a', '#3a2f5e'], far: '#1a2142', hills: '#122a1c', hills2: '#0d2016', ground: '#1c3a26',
      top: '#2f5e3a', topLight: '#3f7a4a', dirt: '#3b2a1e', stone: '#2a1d14', plank: '#5e4630', plankDark: '#3d2c1c',
      floor: '#1f4a2e', floorLight: '#2c6340', rope: ['#9b7fd6', '#d8d8f0', '#6a5acd'], post: '#3d2c1c',
    },
    snow: {
      sky: ['#8fbfe8', '#d2e8fa', '#f4fbff'], far: '#b8cde3', hills: '#e3edf7', hills2: '#cfe0f0', ground: '#e9f2fb',
      top: '#e9f2fb', topLight: '#ffffff', dirt: '#9cc2e2', stone: '#7fa7cb', plank: '#b98b5a', plankDark: '#8a6238',
      floor: '#d6e6f4', floorLight: '#f2f8fd', rope: ['#d93b40', '#ffffff', '#2f6fd8'], post: '#8a6238',
    },
    volcano: {
      sky: ['#1e0a0a', '#5e1f12', '#b9481c'], far: '#2c1210', hills: '#3a1d18', hills2: '#2a1210', ground: '#463632',
      top: '#5c4a45', topLight: '#74605a', dirt: '#463632', stone: '#2f2321', plank: '#5a4440', plankDark: '#3a2a27',
      floor: '#3a2d2a', floorLight: '#52403b', rope: ['#ff7a2a', '#ffd27a', '#d93b40'], post: '#2f2321',
    },
  };

  // The mist between the hills, a middle row of hills, and what the ledges are made of.
  const AIR = {
    meadow: { fog: '226,242,255', a: 0.5, mid: '#86bf8c', made: 'wood' },
    forest: { fog: '96,104,170', a: 0.3, mid: '#17263a', made: 'wood' },
    snow: { fog: '244,250,255', a: 0.55, mid: '#cddcec', made: 'wood' },
    volcano: { fog: '214,84,34', a: 0.24, mid: '#321512', made: 'stone' },
  };

  // The same "random" scatter every frame.
  function rng(seed) {
    let s = seed;
    return () => ((s = (s * 16807) % 2147483647) / 2147483647);
  }

  function ellipse(ctx, x, y, rx, ry, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  /** The sky that never changes: the gradient, sun, moon and glow. */
  function skyStatic(ctx, W, H, T, venue) {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, T.sky[0]);
    g.addColorStop(0.65, T.sky[1]);
    g.addColorStop(1, T.sky[2]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    if (venue === 'forest') {
      ellipse(ctx, W * 0.78, 90, 56, 56, 'rgba(230,230,255,0.14)');
      ellipse(ctx, W * 0.78, 90, 36, 36, '#eceeff');
    } else if (venue === 'meadow' || venue === 'snow') {
      ellipse(ctx, W * 0.82, 80, 70, 70, 'rgba(255,240,180,0.25)');
      ellipse(ctx, W * 0.82, 80, 42, 42, '#fff6c8');
    } else if (venue === 'volcano') {
      ellipse(ctx, W * 0.5, 190, 150, 120, 'rgba(255,120,40,0.18)');
    }
  }

  /** Twinkling stars and drifting clouds, over the sky and under the hills. */
  function skyLive(ctx, W, H, venue, clock) {
    const r = rng(7);
    if (venue === 'forest') {
      for (let k = 0; k < 50; k++) {
        ellipse(ctx, r() * W, r() * H * 0.5, 1.2, 1.2, `rgba(255,255,255,${0.4 + 0.4 * Math.sin(clock * 2 + k)})`);
      }
    } else if (venue === 'meadow' || venue === 'snow') {
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      for (let k = 0; k < 5; k++) {
        const cx = ((r() * W * 1.4 + clock * (4 + k * 1.5)) % (W + 240)) - 120;
        const cy = 40 + r() * 130;
        ctx.beginPath();
        ctx.ellipse(cx, cy, 60, 18, 0, 0, Math.PI * 2);
        ctx.ellipse(cx + 30, cy - 10, 36, 16, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  /** A ridge of hills or mountains across the back. */
  function ridge(ctx, W, baseY, color, seed, height, peaky, caps) {
    const r = rng(seed);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(-10, baseY);
    const step = peaky ? 130 : 160;
    const peaks = [];
    for (let x = -10; x <= W + step; x += step) {
      const y = baseY - height * (0.4 + r() * 0.6);
      peaks.push([x, y]);
      if (peaky) ctx.lineTo(x, y);
      else ctx.quadraticCurveTo(x - step / 2, y - 30, x, y);
    }
    ctx.lineTo(W + step, baseY);
    ctx.closePath();
    ctx.fill();
    // Lit along the top, darker going down.
    const shade = ctx.createLinearGradient(0, baseY - height * 1.1, 0, baseY);
    shade.addColorStop(0, 'rgba(255,240,205,0.16)');
    shade.addColorStop(0.5, 'rgba(255,240,205,0)');
    shade.addColorStop(1, 'rgba(26,22,74,0.18)');
    ctx.fillStyle = shade;
    ctx.fill();
    if (caps) {
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      for (const [x, y] of peaks) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - 22, y + 30);
        ctx.lineTo(x - 8, y + 24);
        ctx.lineTo(x, y + 34);
        ctx.lineTo(x + 10, y + 24);
        ctx.lineTo(x + 24, y + 30);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  function tree(ctx, x, y, h, T, venue) {
    ctx.fillStyle = T.plankDark;
    ctx.fillRect(x - 5, y - h * 0.35, 10, h * 0.35);
    ctx.fillStyle = venue === 'forest' ? '#0f2a1a' : venue === 'snow' ? '#2c5a47' : '#2f8a3a';
    for (let k = 0; k < 3; k++) {
      const w = h * (0.4 - k * 0.09);
      const ty = y - h * 0.25 - k * h * 0.26;
      ctx.beginPath();
      ctx.moveTo(x - w, ty);
      ctx.lineTo(x, ty - h * 0.38);
      ctx.lineTo(x + w, ty);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(12,14,44,0.2)'; // the side away from the light
      ctx.beginPath();
      ctx.moveTo(x, ty - h * 0.38);
      ctx.lineTo(x + w, ty);
      ctx.lineTo(x + w * 0.15, ty);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = venue === 'forest' ? '#0f2a1a' : '#2f8a3a';
      if (venue === 'snow') {
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        ctx.beginPath();
        ctx.moveTo(x - w * 0.55, ty - h * 0.16);
        ctx.lineTo(x, ty - h * 0.38);
        ctx.lineTo(x + w * 0.55, ty - h * 0.16);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#2c5a47';
      }
    }
  }

  /**
   * A platform: a slab whose top is the floor you stand on, from the back
   * edge (topBack) to the front (topFront), and a plank face below.
   */
  function ledge(ctx, x, topBack, topFront, w, T, made) {
    const FX = root.BoxerFx;
    const depth = topFront - topBack;
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(x + 6, topFront + 12, w, 14);
    ctx.fillStyle = FX.INK;
    ctx.fillRect(x - 2, topFront - 1, w + 4, 18);
    if (made === 'stone') FX.stone(ctx, x, topFront, w, 15, T.plank, T.plankDark);
    else FX.wood(ctx, x, topFront, w, 15, T.plank, T.plankDark, 36);
    if (depth <= 4) {
      ctx.fillStyle = FX.INK;
      ctx.fillRect(x - 5, topBack - 7, w + 10, depth + 12);
    }
    ctx.fillStyle = T.top;
    ctx.beginPath();
    ctx.rect(x - 3, topBack - 5, w + 6, depth + 8);
    // Ragged along the front edge.
    for (let px = x; px < x + w - 10; px += 13) {
      ctx.moveTo(px, topFront + 2);
      ctx.quadraticCurveTo(px + 6, topFront + 6 + FX.hash(px) * 9, px + 13, topFront + 2);
    }
    ctx.fill();
    ctx.fillStyle = T.topLight;
    ctx.fillRect(x - 3, topBack - 5, w + 6, 3);
    if (depth > 4) {
      // With room to stand on, it's in shade towards the back.
      const g = ctx.createLinearGradient(0, topBack - 5, 0, topFront);
      g.addColorStop(0, 'rgba(26,22,74,0.3)');
      g.addColorStop(1, 'rgba(26,22,74,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - 3, topBack - 2, w + 6, depth);
    }
  }

  function lavaGlow(ctx, W, y0, y1) {
    const g = ctx.createLinearGradient(0, y0, 0, y1);
    g.addColorStop(0, '#ff8a2a');
    g.addColorStop(1, '#b8260f');
    ctx.fillStyle = g;
    ctx.fillRect(0, y0, W, y1 - y0);
  }

  function buildScene(ctx, W, H, venue, geo, platforms) {
    const T = THEMES[venue] || THEMES.meadow;
    const floorY = geo.backY; // the back of the floor
    const base = floorY - 40;
    const FX = root.BoxerFx;
    const M = AIR[venue] || AIR.meadow;
    const mist = (y0, y1, k) => FX.fog(ctx, W, y0, y1, M.fog, M.a * k);
    // Far scenery.
    const peaky = venue === 'snow' || venue === 'volcano';
    ridge(ctx, W, base - 30, T.far, 3, 220, peaky, venue === 'snow');
    mist(base - 200, base, 1);
    ridge(ctx, W, base - 10, M.mid, 13, 165, false, false);
    mist(base - 130, base + 10, 0.8);
    ridge(ctx, W, base, T.hills, 5, 120, false, false);
    ctx.fillStyle = T.hills;
    ctx.fillRect(0, base - 1, W, floorY - base);
    if (venue === 'volcano') {
      // A cone, glowing at the top.
      ctx.fillStyle = '#2a1210';
      ctx.beginPath();
      ctx.moveTo(W * 0.3, base);
      ctx.lineTo(W * 0.42, 150);
      ctx.lineTo(W * 0.5, 150);
      ctx.lineTo(W * 0.62, base);
      ctx.closePath();
      ctx.fill();
      ellipse(ctx, W * 0.46, 150, 38, 9, '#ff8a2a');
    }
    // Trees.
    if (venue !== 'volcano') {
      const r = rng(21);
      const n = venue === 'forest' ? 9 : 5;
      for (let k = 0; k < n; k++) tree(ctx, 40 + (k + r() * 0.6) * (W / n), base + 8, 80 + r() * 60, T, venue);
    }
    mist(base - 70, floorY, 0.6);
    ridge(ctx, W, floorY - 8, T.hills2, 9, 50, false, false);
    // Platforms behind the fighters.
    for (const p of platforms || []) ledge(ctx, p.x0, geo.backY - p.h * geo.sBack, geo.frontY - p.h * geo.sFront, p.x1 - p.x0, T, M.made);
    // Flowers, mushrooms, snow lumps or embers on the ledges.
    const r = rng(33);
    if (venue === 'meadow') {
      for (let k = 0; k < 18; k++) {
        const fx = 30 + r() * (W - 60);
        ctx.fillStyle = ['#ff6b8a', '#ffd23f', '#ffffff'][k % 3];
        ctx.fillRect(fx, floorY - 12 - r() * 6, 4, 4);
      }
    }
    // The floor, with its ground on top.
    const g = ctx.createLinearGradient(0, floorY - 14, 0, H);
    if (venue === 'volcano') {
      lavaGlow(ctx, W, floorY - 22, floorY + 6);
      g.addColorStop(0, T.top);
      g.addColorStop(0.15, T.dirt);
      g.addColorStop(1, T.stone);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.rect(60, floorY - 14, W - 120, H - floorY + 14);
      ctx.fill();
      ctx.fillStyle = T.topLight;
      ctx.fillRect(60, floorY - 14, W - 120, 4);
    } else {
      g.addColorStop(0, T.top);
      g.addColorStop(0.12, T.dirt);
      g.addColorStop(1, T.stone);
      ctx.fillStyle = g;
      ctx.fillRect(0, floorY - 14, W, H - floorY + 14);
      ctx.fillStyle = T.topLight;
      ctx.fillRect(0, floorY - 14, W, 4);
      ctx.fillStyle = T.top;
      ctx.fillRect(0, floorY - 10, W, 8);
    }
    if (venue === 'snow') {
      ctx.fillStyle = 'rgba(160,200,235,0.45)';
      for (let k = 0; k < 6; k++) ellipse(ctx, 100 + k * 160, floorY + 4, 46, 3, 'rgba(255,255,255,0.7)');
    }
    // Tufts and stones along the back edge, and stones set in the earth.
    const from = venue === 'volcano' ? 64 : 0;
    if (venue === 'meadow' || venue === 'forest') {
      for (const [color, odd] of [[T.top, 0], [T.topLight, 1]]) {
        ctx.fillStyle = color;
        ctx.beginPath();
        for (let x = odd * 9; x < W; x += 18) {
          const tall = 5 + FX.hash(x) * 8;
          for (const [ox, k, lean] of [[0, 0.65, -3], [3.5, 1, 0.5], [7, 0.75, 3.5]]) {
            ctx.moveTo(x + ox, floorY - 12);
            ctx.quadraticCurveTo(x + ox + 1, floorY - 12 - tall * k * 0.6, x + ox + 2 + lean, floorY - 12 - tall * k);
            ctx.quadraticCurveTo(x + ox + 4, floorY - 12 - tall * k * 0.5, x + ox + 4, floorY - 12);
          }
        }
        ctx.fill();
      }
    }
    for (let x = from; x < W - from; x += 46) {
      if (FX.hash(x + 21) < 0.5) continue;
      const w = 4 + FX.hash(x + 22) * 6;
      ctx.beginPath();
      ctx.ellipse(x + 20, floorY - 12, w, w * 0.62, 0, Math.PI, 0);
      ctx.fillStyle = T.stone;
      ctx.fill();
      ctx.strokeStyle = FX.INK;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ellipse(ctx, x + 20 - w * 0.3, floorY - 12 - w * 0.34, w * 0.35, w * 0.14, 'rgba(255,248,226,0.5)');
    }
    for (let k = 0; k < 70; k++) {
      const x = from + 8 + FX.hash(k) * (W - from * 2 - 16);
      const y = geo.frontY + 14 + FX.hash(k + 100) * (H - geo.frontY - 16);
      const big = 0.8 + FX.hash(k + 200) * 0.9;
      ellipse(ctx, x, y + 1.5, 5.6 * big, 3.6 * big, 'rgba(26,18,40,0.35)');
      ellipse(ctx, x, y, 5 * big, 3 * big, T.stone);
      ellipse(ctx, x - 1.5 * big, y - big, 2.4 * big, big, 'rgba(255,240,210,0.22)');
    }
    // Soft darkening at the edges so the fighters stand out.
    const v = ctx.createRadialGradient(W / 2, H * 0.55, H * 0.35, W / 2, H * 0.55, W * 0.65);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.28)');
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, W, H);
  }

  /** What moves in front of the scenery: embers, fireflies, snow, glints of lava. */
  function sceneLive(ctx, W, H, venue, clock, geo) {
    const floorY = geo.backY;
    if (venue === 'volcano') {
      ctx.fillStyle = 'rgba(255,230,140,0.55)';
      for (let k = 0; k < 9; k++) {
        const bx = (k * 130 + Math.sin(clock * 1.4 + k) * 20 + 40) % W;
        ctx.fillRect(bx, floorY - 22 + 4 + (k % 3) * 7, 50, 3);
      }
      for (let k = 0; k < 14; k++) {
        const t = (clock * 0.35 + k / 14) % 1;
        ellipse(ctx, W * 0.46 + Math.sin(k * 3 + clock) * 30, 150 - t * 130, 3, 3, `rgba(255,170,60,${1 - t})`);
      }
    } else if (venue === 'forest') {
      const r = rng(33);
      for (let k = 0; k < 16; k++) {
        const fx = (r() * W + clock * 8 * (k % 2 ? 1 : -1) + W) % W;
        const fy = 150 + r() * 330 + Math.sin(clock * 1.5 + k) * 10;
        ellipse(ctx, fx, fy, 2.5, 2.5, `rgba(255,240,140,${0.5 + 0.4 * Math.sin(clock * 3 + k)})`);
      }
    } else if (venue === 'snow') {
      const r = rng(33);
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      for (let k = 0; k < 60; k++) {
        const sx = (r() * W + Math.sin(clock + k) * 20 + W) % W;
        const sy = (r() * H + clock * (40 + (k % 5) * 14)) % H;
        ctx.fillRect(sx - 1, sy - 1, 2, 2);
      }
    }
  }

  // The scenery is drawn once, into two layers (the sky, and everything in
  // front of it), then just copied each frame: the big gradients are what
  // slow an old machine down. Only the moving bits are drawn live.
  let cached = null;
  function layers(W, H, venue, geo, platforms, dpr) {
    const key = [venue, W, H, dpr, geo.backY, geo.frontY, geo.sBack, geo.sFront, (platforms || []).length].join('|');
    if (cached && cached.key === key) return cached;
    const make = () => {
      const c = document.createElement('canvas');
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
      const x = c.getContext('2d');
      x.scale(dpr, dpr);
      return { c, x };
    };
    const T = THEMES[venue] || THEMES.meadow;
    const sky = make();
    skyStatic(sky.x, W, H, T, venue);
    const scene = make();
    buildScene(scene.x, W, H, venue, geo, platforms);
    cached = { key, sky: sky.c, scene: scene.c };
    return cached;
  }

  function drawSide(ctx, W, H, venue, clock, geo, platforms, dpr) {
    const L = layers(W, H, venue, geo, platforms, dpr || 1);
    ctx.drawImage(L.sky, 0, 0, W, H);
    skyLive(ctx, W, H, venue, clock);
    ctx.drawImage(L.scene, 0, 0, W, H);
    sceneLive(ctx, W, H, venue, clock, geo);
  }

  const api = { NAMES, drawSide };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BoxerVenues = api;
})(typeof self !== 'undefined' ? self : this);
