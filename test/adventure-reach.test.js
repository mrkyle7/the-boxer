'use strict';
// Every platform and bit of ground, in every level and every secret room, can
// be got to from where you start (or come in), one jump after another, and
// easily: even with a jump only 80% as high and running at 85% of full speed.

const test = require('node:test');
const assert = require('node:assert');
const A = require('../public/adventure.js');

const HW = A.PLAYER_HW;
const H = A.PLAYER_H;
const AIR = 0.6;
const spans = (s, x0, x1) => x1 > s.x && x0 < s.x + s.w;

/** Where a jump (or a step off the edge) from (x, y) lands, steering toward stopAt. */
function flight(L, surfs, x, y, dir, stopAt, vy0, walk, grav) {
  const b = { x, y, vx: dir * walk, vy: vy0 };
  for (let t = 0; t < 240; t++) {
    const want = stopAt == null || Math.sign(stopAt - b.x) === dir ? dir : 0;
    b.vx += Math.max(-AIR, Math.min(AIR, want * walk - b.vx));
    b.vy = Math.min(16, b.vy + grav);
    b.x += b.vx;
    for (const s of L.solids) {
      if (b.y > s.y + 0.5 && b.y - H < s.y + s.h && spans(s, b.x - HW, b.x + HW)) b.x = b.x < s.x + s.w / 2 ? s.x - HW : s.x + s.w + HW;
    }
    const py = b.y;
    b.y += b.vy;
    if (b.vy >= 0) {
      let on = null;
      for (const s of surfs) if (spans(s, b.x - HW, b.x + HW) && py <= s.y + 0.5 && b.y >= s.y && (!on || s.y < on.y)) on = s;
      if (on) return on;
    }
    if (b.y > A.VIEW_H + 150) return null;
  }
  return null;
}

function unreachable(L) {
  const surfs = [...L.solids, ...L.platforms];
  const grav = A.GRAVITY * (L.gravity || 1);
  const vy0 = A.JUMP_V * Math.sqrt(0.8); // 80% of the height
  const walk = A.WALK * 0.85;
  const under = (x) => surfs.filter((s) => x >= s.x && x <= s.x + s.w).sort((a, b) => a.y - b.y)[0];
  const seen = new Set();
  const todo = [];
  const reach = (s) => { if (s && !seen.has(s)) { seen.add(s); todo.push(s); } };
  reach(under(120));
  for (const r of L.rooms) reach(under(r.x0 + 100));
  while (todo.length) {
    const s = todo.shift();
    const near = surfs.filter((t) => t.x < s.x + s.w + 500 && t.x + t.w > s.x - 500).map((t) => t.x + t.w / 2);
    for (let x = s.x - HW + 1; x <= s.x + s.w + HW - 1; x += 8) {
      for (const dir of [-1, 1]) {
        for (const stop of [null, ...near]) {
          if (stop != null && Math.sign(stop - x) !== dir) continue;
          reach(flight(L, surfs, x, s.y, dir, stop, vy0, walk, grav));
          if (x < s.x + 20 || x > s.x + s.w - 20) reach(flight(L, surfs, x, s.y, dir, stop, 0, walk, grav));
        }
      }
    }
  }
  return surfs.filter((s) => !seen.has(s));
}

for (const L of A.LEVELS) {
  test(`${L.name}: every platform is an easy jump from somewhere you can get to`, () => {
    const bad = unreachable(L).map((s) => `${s.hidden ? 'hidden ' : ''}${s.h ? 'ground' : 'platform'} at ${s.x},${s.y}${s.x >= A.ROOM_X - 300 ? ' (secret room)' : ''}`);
    assert.deepStrictEqual(bad, []);
  });
}
