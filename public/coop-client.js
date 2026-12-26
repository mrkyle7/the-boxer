// Draws the team challenges (coop.js) and makes their noises.
// adventure-client.js hands over its canvas and helpers once, then calls
// draw() with the scenery, hud() over the top, and event() for the news.
(function () {
  'use strict';

  const C = window.BoxerCoop;
  const GY = 486;
  const W = 1000;
  const H = 560;
  const FONT = 'Bangers, Anton, Impact, sans-serif';
  const TAU = Math.PI * 2;

  window.BoxerCoopArt = function (tools) {
    let { ctx } = tools;
    const { ellipse, roundRect, star, announce, floatText, sparks, dust, play, shake } = tools;

    function box(x, y, w, h, r, color) {
      ctx.fillStyle = color;
      roundRect(x, y, w, h, r);
      ctx.fill();
    }
    function line(points, color, width) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      points.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
      ctx.lineCap = 'butt';
      ctx.lineJoin = 'miter';
    }
    function shape(points, color) {
      ctx.fillStyle = color;
      ctx.beginPath();
      points.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.fill();
    }
    function words(text, x, y, size, color, align = 'center') {
      ctx.font = `${size}px ${FONT}`;
      ctx.textAlign = align;
      ctx.lineWidth = Math.max(3, size / 6);
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.strokeText(text, x, y);
      ctx.fillStyle = color;
      ctx.fillText(text, x, y);
    }
    /** A bobbing arrow: over here. */
    function arrow(x, y, clock) {
      const b = Math.sin(clock * 6) * 5;
      shape([[x - 11, y - 14 + b], [x + 11, y - 14 + b], [x, y + b]], '#ffd23f');
    }
    const anyoneAt = (s, x, hw) => s.players.some((p) => !p.out && p.state !== 'ko' && p.onGround && Math.abs(p.x - x) < hw);

    // Shown things ease towards how they are, so nothing jumps.
    const eased = {};
    function ease(key, to, k = 0.15) {
      if (eased[key] === undefined) eased[key] = to;
      eased[key] += (to - eased[key]) * k;
      return eased[key];
    }

    const DRAW = {
      bell(c, s, clock) {
        const { x } = c;
        const open = ease('petals', c.open || c.done ? 1 : 0, 0.18);
        for (const px of [x - C.PAD, x + C.PAD]) {
          const down = anyoneAt(s, px, 38);
          const y = GY - (down ? 4 : 11);
          line([[px, GY - 2], [x, GY - 2]], down ? '#ffd23f' : '#2f7a2b', 4);
          box(px - 38, y, 76, 14, 6, down ? '#ffd23f' : '#ff7ab8');
          ellipse(px, y + 2, 30, 3, 'rgba(255,255,255,0.5)');
          if (c.on && !c.done && !c.open) arrow(px, GY - 124, clock);
        }
        const sway = Math.sin(clock * 1.5) * 3;
        line([[x, GY], [x + sway, GY - 60]], '#2f7a2b', 12);
        ellipse(x - 24, GY - 18, 24, 8, '#3f9b3a', 0.4);
        ellipse(x + 24, GY - 18, 24, 8, '#3f9b3a', -0.4);
        const cy = GY - 82;
        const swing = c.done ? Math.sin(clock * 14) * 0.4 : ease('ring', 0, 0.06) * Math.sin(clock * 20);
        const bell = () => {
          ctx.save();
          ctx.translate(x + sway, cy - 26);
          ctx.rotate(swing);
          shape([[-20, 40], [-15, 10], [-8, 0], [8, 0], [15, 10], [20, 40]], '#ffd23f');
          ellipse(0, 40, 22, 5, '#e0a400');
          ellipse(0, 46, 6, 6, '#a87400');
          ellipse(-7, 18, 3, 10, 'rgba(255,255,255,0.6)', 0.2);
          ctx.restore();
        };
        // Shut, the petals hide the bell; open, it hangs in front of them.
        if (open < 0.5) bell();
        for (let k = 0; k < 7; k++) {
          const u = k / 6 - 0.5;
          const a = u * (0.5 + open * 4.2);
          const len = 48;
          ellipse(x + sway + Math.sin(a) * len * 0.9 * (0.45 + open), cy + 22 - Math.cos(a) * len * (1 - open * 0.25), 19 - open * 3, 40 - open * 8, k % 2 ? '#b98cff' : '#d0a8ff', a);
        }
        if (open >= 0.5) bell();
        // Fast asleep until someone holds it open.
        else {
          line([[x - 16, cy - 4], [x - 10, cy], [x - 4, cy - 4]], '#4a2a7a', 3);
          line([[x + 4, cy - 4], [x + 10, cy], [x + 16, cy - 4]], '#4a2a7a', 3);
        }
      },

      lanterns(c, s, clock) {
        for (const k of [0, 1]) {
          const x = c.x + (k ? 1 : -1) * C.LANTERN;
          const lit = c.done || c.lit[k] > 0;
          line([[x, GY], [x, GY - 96], [x + (k ? -18 : 18), GY - 104]], '#4a4458', 7);
          const lx = x;
          const ly = GY - 62;
          if (lit) ellipse(lx, ly, 74 + Math.sin(clock * 20) * 4, 74, 'rgba(140,255,200,0.16)');
          box(lx - 20, ly - 28, 40, 56, 9, '#2c2838');
          box(lx - 14, ly - 21, 28, 42, 6, lit ? '#b8ffd8' : '#4a5a68');
          // A little ghost lives in each.
          const bob = Math.sin(clock * 4 + k * 2) * 2;
          ellipse(lx, ly - 2 + bob, 10, 12, lit ? '#ffffff' : '#74869a');
          ellipse(lx - 4, ly - 4 + bob, 1.8, lit ? 3 : 1, '#1a1a2a');
          ellipse(lx + 4, ly - 4 + bob, 1.8, lit ? 3 : 1, '#1a1a2a');
          if (lit) ellipse(lx, ly + 4 + bob, 3, 3.5, '#1a1a2a');
          if (c.lit[k] > 0 && !c.done && !(c.lit[0] && c.lit[1])) {
            // The time left for the other one.
            ctx.strokeStyle = '#ffd23f';
            ctx.lineWidth = 5;
            ctx.beginPath();
            ctx.arc(lx, ly, 42, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, c.lit[k] / C.LANTERN_TICKS[c.n]));
            ctx.stroke();
          } else if (c.on && !lit) arrow(lx, GY - 130, clock);
        }
        // Each pair lit lets a ghost out to dance.
        for (let k = 0; k < c.n; k++) {
          const gx = c.x + (k - (c.n - 1) / 2) * 64;
          const gy = GY - 190 - Math.abs(Math.sin(clock * 3 + k)) * 24;
          ellipse(gx, gy, 20, 24, 'rgba(235,255,245,0.85)');
          for (let j = -1; j <= 1; j++) ellipse(gx + j * 13, gy + 20 + Math.sin(clock * 8 + j) * 3, 7, 9, 'rgba(235,255,245,0.85)');
          ellipse(gx - 7, gy - 4, 3, 4, '#1a1a2a');
          ellipse(gx + 7, gy - 4, 3, 4, '#1a1a2a');
          ellipse(gx, gy + 7, 4, 5, '#1a1a2a');
        }
      },

      snowball(c, s, clock) {
        // Six skittles dressed as penguins.
        const flown = c.done ? c.doneT : 0;
        for (let k = 0; k < 6; k++) {
          const row = k < 3 ? 0 : k < 5 ? 1 : 2;
          const px = c.x + C.PINS + row * 32 + (k % 2) * 12;
          const py = GY - [0, 6, 12, 2, 9, 4][k];
          const fx = px + flown * (4 + k * 1.4);
          const fy = py - flown * (9 - k * 0.5) + flown * flown * 0.24;
          if (fy > H + 80) continue;
          ctx.save();
          ctx.translate(fx, fy - 24);
          ctx.rotate(flown * (0.18 + k * 0.04));
          ellipse(0, 4, 14, 22, '#22304a');
          ellipse(0, 8, 9, 16, '#ffffff');
          ellipse(0, -20, 10, 10, '#22304a');
          ellipse(-3, -21, 2, 2.5, '#ffffff');
          ellipse(4, -21, 2, 2.5, '#ffffff');
          shape([[-3, -17], [5, -17], [1, -11]], '#ffa030');
          box(-11, -12, 22, 5, 2, '#e03a3e');
          ctx.restore();
        }
        const r = C.ballR(c);
        const bx = ease('ball', c.bx, 0.5);
        if (Math.abs(bx - c.bx) > 200) eased.ball = c.bx;
        const strain = c.pushing === 1 ? Math.sin(clock * 40) * 1.5 : 0;
        ellipse(bx, GY + 2, r, 7, 'rgba(0,0,0,0.2)');
        ellipse(bx + strain, GY - r, r, r, '#c4dcf0');
        ellipse(bx + strain - 3, GY - r - 4, r - 5, r - 6, '#f4faff');
        // Bits stuck in it, going round.
        ctx.save();
        ctx.translate(bx + strain, GY - r);
        ctx.rotate(bx / r);
        line([[-r * 0.7, 0], [-r * 0.35, -8]], '#8a6238', 5);
        ellipse(r * 0.4, r * 0.35, 7, 5, '#9cb8d0');
        ellipse(r * 0.1, -r * 0.55, 9, 6, '#d6e6f4');
        shape([[r * 0.5, -r * 0.2], [r * 0.5, -r * 0.42], [r * 0.85, -r * 0.3]], '#ff8a30');
        ctx.restore();
        if (c.on && !c.done && !c.rolling) {
          if (c.pushing === 1) words('One more!', bx, GY - 2 * r - 20, 24, '#ffd23f');
          else if (!c.pushing) arrow(bx - r - 22, GY - 124, clock);
        }
      },

      seesaw(c, s, clock) {
        const tilt = ease('tilt', c.low, 0.35);
        const hgt = C.SEESAW_H;
        const mid = GY - hgt / 2 - 4;
        shape([[c.x - 26, GY], [c.x + 26, GY], [c.x, mid]], '#2f2321');
        ellipse(c.x, mid + 4, 7, 7, '#ff8a30');
        const L = C.SEESAW + 34;
        const dy = (tilt * hgt) / 2 * (L / C.SEESAW) * 0.8;
        line([[c.x - L, mid - dy], [c.x + L, mid + dy]], '#6a3a22', 13);
        line([[c.x - L, mid - dy - 4], [c.x + L, mid + dy - 4]], '#a8602f', 5);
        if (c.on && !c.done) {
          const high = c.x - c.low * C.SEESAW;
          const low = c.x + c.low * C.SEESAW;
          if (!anyoneAt(s, low, 48)) words('Stand here', low, GY - 126, 20, '#ffd23f');
          else words('Jump on!', high, GY - hgt - 60, 22, '#ffd23f');
        }
        C.gemXs(c).forEach((x, k) => {
          if (!c.gems[k]) return;
          const y = C.GEM_Y + Math.sin(clock * 3 + k) * 5;
          ellipse(x, y, 32 + Math.sin(clock * 5) * 3, 32, 'rgba(255,140,40,0.28)');
          shape([[x, y - 20], [x + 17, y - 5], [x, y + 21], [x - 17, y - 5]], '#ff5a2a');
          shape([[x, y - 20], [x + 7, y - 5], [x, y + 21], [x - 7, y - 5]], '#ffb040');
          star(x + 12, y - 14, 4, '#fff6c8');
        });
      },

      pharaoh(c, s, clock) {
        const { x } = c;
        for (const k of [0, 1]) {
          const px = x + (k ? 1 : -1) * C.PAD;
          const here = s.players.some((p) => !p.out && Math.abs(p.x - px) < 60);
          box(px - 50, GY - 8, 100, 10, 3, c.ok[k] ? '#4fd36a' : here ? '#ffd23f' : '#a86c30');
          ellipse(px, GY - 3, 12, 3, '#2a6ab0');
          if (c.on && !c.done && !here) arrow(px, GY - 124, clock);
        }
        // His throne, then the pharaoh himself, doing the move.
        box(x - 56, GY - 34, 112, 36, 4, '#b8803e');
        box(x - 44, GY - 52, 88, 20, 3, '#d8a050');
        const pose = c.done ? (Math.floor(clock * 4) % 2 ? 'jump' : 'punch') : c.pose;
        const lift = pose === 'jump' ? Math.abs(Math.sin(clock * 6)) * 26 : 0;
        const jab = pose === 'punch' || pose === 'kick' ? Math.max(0, Math.sin(clock * 9)) : 0;
        const y = GY - 52 - lift;
        const leg = pose === 'kick' ? jab * 44 : 0;
        line([[x - 8, y - 26], [x - 10, y]], '#c88a50', 10);
        line([[x + 8, y - 26], [x + 10 + leg, y - leg * 0.6]], '#c88a50', 10);
        shape([[x - 20, y - 20], [x + 20, y - 20], [x + 14, y - 66], [x - 14, y - 66]], '#f4ead0');
        box(x - 19, y - 34, 38, 7, 2, '#2a6ab0');
        if (pose === 'block') {
          line([[x - 14, y - 60], [x - 16, y - 82], [x - 4, y - 92]], '#c88a50', 9);
          line([[x + 14, y - 60], [x + 16, y - 82], [x + 4, y - 92]], '#c88a50', 9);
        } else {
          const up = pose === 'jump' ? -30 : 26;
          line([[x - 14, y - 60], [x - 30, y - 60 + up]], '#c88a50', 9);
          if (pose === 'punch') line([[x + 14, y - 60], [x + 24 + jab * 34, y - 62]], '#c88a50', 9);
          else line([[x + 14, y - 60], [x + 30, y - 60 + up]], '#c88a50', 9);
        }
        shape([[x - 28, y - 58], [x - 20, y - 104], [x, y - 114], [x + 20, y - 104], [x + 28, y - 58]], '#2a6ab0');
        line([[x - 22, y - 70], [x - 17, y - 98]], '#ffd23f', 4);
        line([[x + 22, y - 70], [x + 17, y - 98]], '#ffd23f', 4);
        ellipse(x, y - 82, 15, 18, '#c88a50');
        ellipse(x - 6, y - 85, 3, 3.5, '#1a1a1a');
        ellipse(x + 6, y - 85, 3, 3.5, '#1a1a1a');
        line([[x - 5, y - 74], [x, y - 72], [x + 5, y - 74]], '#6a3418', 2.5);
        box(x - 3, y - 66, 6, 14, 2, '#2a6ab0');
        ellipse(x, y - 108, 5, 7, '#ffd23f');
        if (pose === 'block') { ellipse(x - 6, y - 92, 10, 10, '#e03a3e'); ellipse(x + 6, y - 92, 10, 10, '#e03a3e'); }
        if (pose === 'punch') ellipse(x + 30 + jab * 34, y - 62, 11, 10, '#e03a3e');
        if (c.pose && !c.done) {
          box(x - 74, GY - 250, 148, 46, 12, '#fff6e0');
          shape([[x - 10, GY - 206], [x + 10, GY - 206], [x, GY - 190]], '#fff6e0');
          ctx.font = `32px ${FONT}`;
          ctx.textAlign = 'center';
          ctx.fillStyle = '#b8382a';
          ctx.fillText(`${c.pose.toUpperCase()}!`, x, GY - 216);
          ctx.fillRect(x - 60, GY - 210, 120 * Math.max(0, c.left / C.POSE_TICKS), 4);
        }
      },

      volley(c, s, clock) {
        const { x } = c;
        line([[x, GY], [x, GY - 92]], '#8a5a34', 7);
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.lineWidth = 2;
        for (let k = 0; k < 5; k++) { ctx.beginPath(); ctx.moveTo(x - 9, GY - 88 + k * 11); ctx.lineTo(x + 9, GY - 82 + k * 11); ctx.stroke(); }
        box(x - 12, GY - 96, 24, 6, 3, '#ff5a5a');
        const r = C.VOLLEY_R;
        const by = c.done ? GY - 260 - Math.abs(Math.sin(clock * 3)) * 40 : c.by;
        const bx = ease('vx', c.done ? x : c.bx, 0.6);
        const yy = ease('vy', by, 0.6);
        ellipse(bx, GY + 2, 20, 5, 'rgba(0,0,0,0.22)');
        ctx.save();
        ctx.translate(bx, yy);
        ctx.rotate(bx * 0.02);
        const colors = ['#ff5a5a', '#ffffff', '#ffd23f', '#ffffff', '#3aa0ff', '#ffffff'];
        colors.forEach((color, k) => {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.arc(0, 0, r, (k * TAU) / 6, ((k + 1) * TAU) / 6);
          ctx.fill();
        });
        ellipse(0, 0, 5, 5, '#ffffff');
        ctx.restore();
        ctx.strokeStyle = 'rgba(0,0,0,0.25)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(bx, yy, r, 0, TAU);
        ctx.stroke();
        if (c.on && !c.done && !c.live) arrow(bx, GY - 74, clock);
        if (c.live && c.n > 1) words(String(c.n), bx, yy - 34, 28, '#ffd23f');
      },

      taffy(c, s, clock) {
        const l = ease('l', c.l, 0.5);
        const r = ease('r', c.r, 0.5);
        const y = GY - 52;
        const k = c.s / C.TAFFY_SNAP;
        const colors = ['#ff7ab8', '#ffffff', '#7ae0d0'];
        const end = (x, dir) => {
          shape([[x, y], [x + dir * 26, y - 20], [x + dir * 20, y], [x + dir * 26, y + 20]], '#ffd23f');
          ellipse(x, y, 9, 11, '#e0a400');
        };
        if (c.done) {
          // Snapped: the ends lie on the floor.
          ctx.save();
          ctx.translate(0, 40);
          end(c.l, -1);
          end(c.r, 1);
          ctx.restore();
          return;
        }
        line([[c.x - 60, GY], [c.x - 60, y + 14]], '#ffffff', 6);
        line([[c.x + 60, GY], [c.x + 60, y + 14]], '#ffffff', 6);
        // Fat in the middle when it's short, thin and trembling when it's stretched.
        const thick = 24 - k * 17;
        const N = 24;
        for (let n = 0; n < N; n++) {
          const u = n / (N - 1);
          const wob = Math.sin(u * Math.PI) * (k * Math.sin(clock * 38 + u * 9) * 5 + Math.sin(clock * 3) * 2);
          ellipse(l + (r - l) * u, y + wob, (r - l) / N + 3, thick * (0.55 + 0.45 * Math.sin(u * Math.PI)) + 3, colors[n % 3], 0.3);
        }
        end(l, -1);
        end(r, 1);
        // And a face, more and more worried.
        const eye = 4 + k * 4;
        const wob = k * Math.sin(clock * 38) * 3;
        for (const dx of [-11, 11]) {
          ellipse(c.x + dx, y - 5 + wob, eye + 2, eye + 2, '#ffffff');
          ellipse(c.x + dx, y - 5 + wob, eye * 0.5, eye * 0.5, '#1a1a1a');
        }
        ellipse(c.x, y + 9 + wob, 5 + k * 4, 2 + k * 7, '#6a1840');
        if (c.on) {
          if (c.grip[0] < 0) words('◀ Pull left', l, GY - 126, 20, '#ffd23f');
          else if (c.grip[1] < 0) words('Pull right ▶', r, GY - 126, 20, '#ffd23f');
          else words('Keep pulling!', c.x, GY - 130, 26, '#ffd23f');
        }
      },

      rocket(c, s, clock) {
        const lift = c.done ? Math.max(0, c.doneT - 20) ** 2 * 0.05 : 0;
        const jig = c.done && lift < 900 ? Math.sin(clock * 60) * 2 : 0;
        const x = c.x + jig;
        const y = GY - 12 - lift;
        box(c.x - 46, GY - 10, 92, 12, 3, '#4a5260');
        if (y > -260) {
          if (c.done) {
            for (let k = 0; k < 5; k++) ellipse(x + Math.sin(clock * 30 + k) * 7, y + 12 + k * 16, 18 - k * 3, 17, k < 2 ? '#fff3b0' : k < 4 ? '#ffb040' : '#ff5a2a');
          }
          shape([[x - 24, y - 44], [x - 50, y], [x - 20, y - 8]], '#e03a3e');
          shape([[x + 24, y - 44], [x + 50, y], [x + 20, y - 8]], '#e03a3e');
          ellipse(x, y - 82, 28, 84, '#e8ecf4');
          ctx.save();
          ctx.beginPath();
          ctx.rect(x - 30, y - 170, 60, 44);
          ctx.clip();
          ellipse(x, y - 82, 28, 84, '#e03a3e');
          ctx.restore();
          ellipse(x, y - 98, 15, 15, '#4a5260');
          ellipse(x, y - 98, 11, 11, '#7ad0ff');
          ellipse(x - 4, y - 102, 3, 3, '#ffffff');
          if (c.going && !c.done) words(String(c.n), x, y - 36, 44, '#ffd23f');
        }
        for (const k of [0, 1]) {
          const px = c.x + (k ? 1 : -1) * C.CONSOLE;
          const lit = c.lit === k || c.done;
          line([[px, GY - 3], [c.x, GY - 3]], '#4a5260', 4);
          if (lit) ellipse(px, GY - 62, 56 + Math.sin(clock * 16) * 5, 56, 'rgba(90,255,130,0.25)');
          box(px - 26, GY - 48, 52, 50, 6, '#5a6474');
          box(px - 30, GY - 60, 60, 18, 6, '#8a94a4');
          ellipse(px, GY - 62, 21, lit ? 9 : 14, '#3a4250');
          ellipse(px, GY - 65, 17, lit ? 8 : 12, lit ? '#5aff82' : '#a02a2e');
          if (c.going && lit && !c.done) words('Punch!', px, GY - 122, 26, '#5aff82');
          else if (c.on && !c.done && !c.going && !anyoneAt(s, px, 90)) arrow(px, GY - 124, clock);
        }
      },
    };

    /** The challenge itself, in the level (under the players). */
    function draw(s, clock) {
      const c = s.coop;
      if (!c || Math.abs(c.x - s.camX - W / 2) > W + 200) return;
      ctx.save();
      // On your own it's only waiting for a friend.
      if (!c.on && !c.done) ctx.globalAlpha = 0.6;
      DRAW[c.kind](c, s, clock);
      ctx.restore();
    }

    /** What to do and how it's going, along the bottom, when you're near it. */
    function hud(s) {
      const team = s.players.length > 1;
      if (team && s.stars) {
        for (let k = 0; k < s.stars; k++) star(W - 72 - k * 22, 92, 9, '#ffd23f');
      }
      const c = s.coop;
      if (!c || c.done || s.phase !== 'run' || !s.players.some((p) => !p.out && Math.abs(p.x - c.x) < 460)) return;
      const info = C.CHALLENGES[c.level];
      const text = c.on ? info.hint : 'This one takes two: play with a friend to try it';
      ctx.font = '17px Barlow, system-ui, sans-serif';
      const pips = c.on && c.goal > 1 ? c.goal : 0;
      const title = `Team challenge: ${info.title}`;
      const textW = ctx.measureText(text).width;
      ctx.font = `21px ${FONT}`;
      const w = Math.max(textW + 32, ctx.measureText(title).width + pips * 15 + 48);
      const x = (W - w) / 2;
      box(x, H - 62, w, 54, 10, 'rgba(10,14,22,0.82)');
      const got = c.kind === 'rocket' ? c.goal - c.n : c.n;
      words(title, x + 16, H - 38, 21, '#ffd23f', 'left');
      for (let k = 0; k < pips; k++) ellipse(x + w - 20 - (pips - 1 - k) * 15, H - 45, 5.5, 5.5, k < got ? '#5aff82' : 'rgba(255,255,255,0.25)');
      ctx.font = '17px Barlow, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(text, x + 16, H - 17);
    }

    /** True if it was one of ours. */
    function event(e) {
      switch (e.type) {
        case 'coopStart': announce('Team challenge!', e.title, '#7dffb0', 110); play('horn'); return true;
        case 'coopGood':
          sparks(e.x, e.y, '#ffd23f', 16, 5);
          if (e.kind !== 'volley' && e.kind !== 'rocket') floatText(e.x, e.y - 20, `${e.n} of ${e.goal}`, '#ffd23f', 28);
          if (e.kind === 'bell') { eased.ring = 0.7; play('bell'); } else if (e.kind === 'volley') play('hit', 0.4);
          else play('tinkle');
          return true;
        case 'coopOops': floatText(e.x, e.y, e.text, '#ff8a8a', 26); play('block'); return true;
        case 'coopPetals': if (e.open) { sparks(e.x, e.y, '#d0a8ff', 10, 3); play('whoosh'); } else play('shrink'); return true;
        case 'coopSwap': announce('Swap places!', 'Now the other one rings it', '#ffd23f', 90); return true;
        case 'coopLight': sparks(e.x, e.y, '#b8ffd8', 8, 3); play('blink'); return true;
        case 'coopPose': play('clang'); return true;
        case 'coopRoll': announce('Look out!', null, '#dff2ff', 50); play('slide'); return true;
        case 'coopTip': dust(e.x, e.y, 10); shake(6); play(e.launched ? 'whoosh' : 'slam'); return true;
        case 'coopStretch': floatText(e.x, e.y - 60, 'Creeeak!', '#ff7ab8', 28); play('screech'); return true;
        case 'coopCountdown': announce('Stand by!', 'Punch your console when it lights up', '#7ad0ff', 80); play('zap'); return true;
        case 'coopDone': {
          const cheer = { bell: 'Ding dong!', lanterns: 'Boo-tiful!', snowball: 'Strike!', seesaw: 'Sky high!', pharaoh: 'Pharaoh approves!', volley: 'What a rally!', taffy: 'Snap!', rocket: 'Lift off!' }[e.kind];
          const all = e.stars === C.CHALLENGES.length;
          announce(all ? 'Dream team!' : cheer, all ? 'Every team challenge done' : `Teamwork! +${e.reward} each and an extra life`, '#ffd23f', 150);
          for (const color of ['#ff5a5a', '#ffd23f', '#5aff82', '#7ad0ff', '#ff7ab8']) sparks(e.x, e.y, color, 14, 8);
          shake(e.kind === 'rocket' || e.kind === 'snowball' ? 18 : 8);
          if (e.kind === 'snowball' || e.kind === 'taffy') play('slam');
          if (e.kind === 'rocket') play('roar');
          play('fanfare');
          return true;
        }
      }
      return false;
    }

    /** A new level: nothing eases over from the last one. */
    function reset() { for (const k of Object.keys(eased)) delete eased[k]; }

    return {
      /** What to draw on from now on. */
      use(c) { ctx = c; }, draw, hud, event, reset };
  };
})();
