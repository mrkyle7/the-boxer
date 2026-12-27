'use strict';

// Adventure mode: the player called Luna gets over holes easily.

const test = require('node:test');
const assert = require('node:assert');
const A = require('../public/adventure.js');

const EDGE = A.PLAYER_HW;

/** Luna (or whoever) by herself in a level, past "Ready?", no creatures, no secret rooms down holes. */
function playing(level, names = ['Luna']) {
  const g = A.createGame(names, { level });
  for (let k = 0; k <= A.READY_TICKS; k++) A.step(g);
  g.nextSpawn = g.L.spawns.length;
  g.enemies = [];
  g.secretWays = [];
  return g;
}

/** Puts a player down at x, with the screen around them. */
function put(g, x, y, i = 0) {
  g.camX = Math.max(0, Math.min(g.L.arenaX - 1, x - 450));
  Object.assign(g.players[i], { x, y, vx: 0, vy: 0, onGround: true, leap: null });
}

/** Holds a way for up to this long, until they land after being in the air. */
function go(g, held, ticks, each = () => {}) {
  const p = g.players[0];
  let flew = false;
  for (let k = 0; k < ticks; k++) {
    A.setHeld(g, 0, held);
    each(k, p);
    A.step(g);
    if (!p.onGround) flew = true;
    else if (flew) return;
  }
}

const holes = A.LEVELS.flatMap((L, level) => L.holes.flatMap((q) => [1, -1].map((dir) => ({
  level, q, dir, name: `${L.name}, hole at ${q.x0}, going ${dir > 0 ? 'right' : 'left'}`,
  edge: dir > 0 ? q.x0 : q.x1, top: dir > 0 ? q.y0 : q.y1, farEdge: dir > 0 ? q.x1 : q.x0, farTop: dir > 0 ? q.y1 : q.y0,
  held: dir > 0 ? { right: true } : { left: true },
}))));
const ledge = (h) => h.farTop - h.top >= 40;
/** Landed on the far side, or on a platform over the hole (from where she leaps the rest). */
function assertOver(g, h, why) {
  const p = g.players[0];
  for (let k = 0; k < 400 && (p.x - h.farEdge) * h.dir < -EDGE; k++) { A.setHeld(g, 0, h.held); A.step(g); }
  assert.ok((p.x - h.farEdge) * h.dir >= -EDGE, `${h.name}, ${why}: got to ${p.x}`);
  assert.strictEqual(p.stats.falls, 0, `${h.name}, ${why}`);
}

test('every level has its holes', () => {
  for (const L of A.LEVELS) {
    assert.ok(L.holes.length >= 4, L.name);
    for (const q of L.pits) assert.ok(L.holes.some((o) => o.x0 === q.x0 && o.x1 === q.x1), `${L.name} ${q.x0}`);
  }
});

test('walking into a hole, she stops at the edge', () => {
  for (const h of holes.filter((o) => !ledge(o))) {
    const g = playing(h.level);
    put(g, h.edge - h.dir * 60, h.top);
    for (let k = 0; k < 200; k++) { A.setHeld(g, 0, h.held); A.step(g); }
    const p = g.players[0];
    assert.ok(p.onGround && p.y === h.top && Math.abs(p.x - h.edge) <= EDGE, `${h.name}: ${p.x},${p.y}`);
    assert.strictEqual(p.stats.falls, 0);
  }
});

test('walking off a high ledge into a hole, she gets across', () => {
  const high = holes.filter(ledge);
  assert.ok(high.length > 0);
  for (const h of high) {
    const g = playing(h.level);
    put(g, h.edge - h.dir * 60, h.top);
    assertOver(g, h, 'walking off');
  }
});

test('jumping near a hole takes her over, moving or not', () => {
  for (const h of holes) {
    for (const back of [88, 60, 30, 0, -15]) {
      for (const held of [{}, h.held]) {
        const g = playing(h.level);
        put(g, h.edge - h.dir * back, h.top);
        g.players[0].facing = h.dir;
        A.pressAction(g, 0, 'jump');
        go(g, held, 200);
        const p = g.players[0];
        assert.ok((p.x - h.edge) * h.dir > EDGE, `${h.name} from ${back}: only got to ${p.x}`);
        assertOver(g, h, `from ${back}`);
      }
    }
  }
});

test('a running jump works from any distance', () => {
  for (const h of holes) {
    for (let back = 250; back >= 0; back -= 25) {
      const g = playing(h.level);
      put(g, h.edge - h.dir * (back + 30), h.top);
      go(g, h.held, 300, (k, p) => { if (p.onGround && (h.edge - p.x) * h.dir <= back && !p.jumpBuf) A.pressAction(g, 0, 'jump'); });
      assert.strictEqual(g.players[0].stats.falls, 0, h.name);
      // From too far off it lands short of the hole; she'd stop at the edge and jump again.
      // (Going left, the screen doesn't follow, so there's less room for a run-up.)
      if (back <= (h.dir > 0 ? 150 : 50)) assertOver(g, h, `running from ${back}`);
    }
  }
});

test('coming off a platform over a hole, she gets across', () => {
  let n = 0;
  A.LEVELS.forEach((L, level) => {
    for (const q of L.holes) {
      for (const s of L.platforms.filter((o) => o.x < q.x1 && o.x + o.w > q.x0)) {
        for (const dir of [1, -1]) {
          const g = playing(level);
          put(g, s.x + s.w / 2, s.y);
          n++;
          assertOver(g, {
            name: `${L.name} platform ${s.x}`, dir, farEdge: dir > 0 ? q.x1 : q.x0, held: dir > 0 ? { right: true } : { left: true },
          }, 'walking off');
        }
      }
    }
  });
  assert.ok(n > 0);
});

test('she can turn back in the air', () => {
  const g = playing(0);
  const q = g.L.holes[0];
  put(g, q.x0 - 60, q.y0);
  A.pressAction(g, 0, 'jump');
  go(g, { right: true }, 10);
  go(g, { left: true }, 200);
  const p = g.players[0];
  assert.ok(p.onGround && p.x < q.x0 + EDGE, `${p.x}`);
  assert.strictEqual(p.stats.falls, 0);
});

test('a hit on the way over hurts, but she still makes it', () => {
  for (const h of holes) {
    for (const at of [5, 20, 35]) {
      const g = playing(h.level);
      put(g, h.edge, h.top);
      g.players[0].facing = h.dir;
      A.pressAction(g, 0, 'jump');
      go(g, h.held, 300, (k) => { if (k === at) A.hurtPlayer(g, g.players[0], 0, 5, -h.dir); });
      assert.strictEqual(g.players[0].stats.falls, 0, `${h.name} hit at ${at}`);
      assertOver(g, h, `hit at ${at}`);
    }
  }
});

test('with a friend left behind and no room on the screen, she waits on this side', () => {
  const g = playing(0, ['Luna', 'Bob']);
  const q = g.L.holes[0];
  put(g, q.x0 - 60, q.y0);
  g.camX = q.x0 + 60 - A.VIEW_W;
  Object.assign(g.players[1], { x: g.camX + 40, y: A.GROUND_Y });
  for (let k = 0; k < 300; k++) {
    A.setHeld(g, 0, { right: true });
    if (k % 60 === 30) A.pressAction(g, 0, 'jump');
    A.step(g);
  }
  assert.strictEqual(g.players[0].stats.falls, 0);
  assert.ok(g.players[0].x < q.x1);
});

test('down at the edge climbs into a hole with a secret room, and does nothing at any other', () => {
  const g = playing(0);
  const q = g.L.pits[1];
  put(g, q.x0 - 10, A.GROUND_Y);
  go(g, { down: true }, 5);
  assert.strictEqual(g.inRoom, null);
  go(g, {}, 2);
  g.secretWays = [q.way];
  go(g, { down: true }, 5);
  assert.strictEqual(g.inRoom.room, 0);
});

test('everybody else still falls in', () => {
  const g = playing(0, ['Bob']);
  const q = g.L.holes[0];
  put(g, q.x0 - 60, q.y0);
  for (let k = 0; k < 90; k++) { A.setHeld(g, 0, { right: true }); A.step(g); }
  assert.strictEqual(g.players[0].stats.falls, 1);
});
