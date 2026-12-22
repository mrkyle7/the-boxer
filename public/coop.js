// Team challenges: one in each adventure level, each different, and none of
// them can be done alone. They're a bonus: nobody has to do one to finish a
// level, and on your own they just stand there waiting for a friend.
//
//   1 Meadow   bell     one holds the flower open, the other rings the bell; then swap
//   2 Forest   lanterns light two lanterns at the same moment, three times
//   3 Peaks    snowball push a giant snowball together, and bowl over the skittles
//   4 Volcano  seesaw   jump on one end to launch your friend up to the fire gems
//   5 Desert   pharaoh  copy the pharaoh's moves, together
//   6 Beach    volley   keep the beach ball up, taking turns to hit it
//   7 Candy    taffy    pull a sweet from both ends until it snaps
//   8 Moon     rocket   a console each: punch yours when it lights up, and count down
//
// adventure.js runs this on the server (create, step, camCap, snapshot) and
// coop-client.js draws it. All of a level's challenge is in g.coop. Who a
// player is matters throughout (not just how many hits land), so no cheat
// code lets one player do both halves.

(function (root) {
  'use strict';

  const GROUND_Y = 486;
  const VIEW_W = 1000;
  const HW = 20;

  const REWARD = 500; // for everyone in the team
  const NEAR = 420; // this close to it, it's announced
  const SKIP_TICKS = 40; // everyone waiting at the right-hand edge this long moves on

  // Where each one is (x is its middle, always on flat ground with nothing
  // overhead), and how many things there are to do (goal).
  // skipX: past here (all of you) means you'd rather get on with the level.
  const CHALLENGES = [
    { kind: 'bell', x: 1750, goal: 6, title: 'The shy flower', hint: 'One stands on a pad to open the flower, the other punches the bell' },
    { kind: 'lanterns', x: 4170, goal: 3, title: 'Ghost lanterns', hint: 'A lantern each: count to three and punch them at the same time' },
    { kind: 'snowball', x: 6240, goal: 1, title: 'Snowball bowling', hint: 'It’s too heavy for one: get behind it and push together' },
    { kind: 'seesaw', x: 4020, goal: 3, title: 'The lava seesaw', hint: 'One stands on the low end, the other jumps onto the high end. Grab the gems!' },
    { kind: 'pharaoh', x: 1720, goal: 5, title: 'Pharaoh says', hint: 'A pad each: both do the move the pharaoh shows you' },
    { kind: 'volley', x: 6060, goal: 8, title: 'Beach volley', hint: 'Punch the ball to each other, and don’t let it touch the sand' },
    { kind: 'taffy', x: 1760, goal: 1, skipX: 1985, title: 'The great taffy pull', hint: 'Grab an end each and walk apart' },
    { kind: 'rocket', x: 6190, goal: 8, title: 'Rocket countdown', hint: 'A console each: punch yours when it lights up, and not before' },
  ];

  const PAD = 160; // the flower's and the pharaoh's pads, either side
  const LANTERN = 170;
  const LANTERN_TICKS = [60, 45, 34]; // how long one stays lit, waiting for the other
  const BALL_FROM = -270; // the snowball's start, from the middle
  const BALL_TO = 10; // push it this far and it rolls away by itself
  const PINS = 170;
  const SEESAW = 95; // each end, from the middle
  const SEESAW_H = 64; // how high the raised end is
  const LAUNCH_V = -22;
  const GEM_Y = 110;
  const POSES = ['punch', 'kick', 'block', 'jump'];
  const POSE_TICKS = 240;
  const VOLLEY_G = 0.18;
  const VOLLEY_R = 26;
  const TAFFY_HALF = 90;
  const TAFFY_SNAP = 140;
  const CONSOLE = 150;

  /** A level's challenge, ready to go. */
  function create(level) {
    const C = CHALLENGES[level];
    const c = { level, kind: C.kind, x: C.x, goal: C.goal, n: 0, t: 0, on: false, seen: false, done: false, skipped: false, skipT: 0, doneT: 0 };
    if (c.kind === 'bell') Object.assign(c, { open: false, ringer: -1 });
    if (c.kind === 'lanterns') Object.assign(c, { lit: [0, 0], by: [-1, -1], rest: 0 });
    if (c.kind === 'snowball') Object.assign(c, { bx: C.x + BALL_FROM, rolling: false, pushing: 0 });
    if (c.kind === 'seesaw') Object.assign(c, { low: -1, gems: [true, true, true], flying: [] });
    if (c.kind === 'pharaoh') Object.assign(c, { pose: null, last: null, left: 0, rest: 60, ok: [false, false], was: [] });
    if (c.kind === 'volley') Object.assign(c, { bx: C.x, by: GROUND_Y - VOLLEY_R, vx: 0, vy: 0, live: false, last: -1 });
    if (c.kind === 'taffy') Object.assign(c, { s: 0, grip: [-1, -1], ...taffyEnds(C.x, 0, 0) });
    if (c.kind === 'rocket') Object.assign(c, { n: C.goal, going: false, lit: -1, left: 0, rest: 0, owner: [-1, -1] });
    return c;
  }

  /** The taffy's ends: it stretches both ways, but not off the left of the screen. */
  function taffyEnds(x, s, camX) {
    const l = Math.max(camX + 50, x - TAFFY_HALF - s);
    return { l, r: l + 2 * (TAFFY_HALF + s) };
  }

  const inGame = (g) => g.players.filter((p) => !p.out);

  /**
   * How far the camera may go: it waits at a challenge the team hasn't done,
   * so nobody running ahead scrolls it away, until everyone moves on.
   */
  function camCap(g) {
    const c = g.coop;
    if (!c || c.done || c.skipped || inGame(g).length < 2) return Infinity;
    const cap = c.x - VIEW_W / 2;
    return g.camX > cap ? Infinity : cap;
  }

  /**
   * One tick. `tools` is what it needs of adventure.js: rand(g),
   * collect(g, p, i, pickup) and hurtEnemy(...).
   */
  function step(g, tools) {
    const c = g.coop;
    if (!c || g.inRoom || g.phase !== 'run') return;
    if (c.done) {
      c.doneT++;
      if (c.kind === 'snowball' && c.doneT < 200) c.bx += 7;
      return;
    }
    const team = inGame(g);
    c.on = team.length >= 2;
    if (!c.on) return;
    c.t++;
    const up = [];
    g.players.forEach((p, i) => { if (!p.out && p.state !== 'ko') up.push({ p, i }); });
    if (!c.seen && up.some(({ p }) => Math.abs(p.x - c.x) < NEAR)) {
      c.seen = true;
      say(g, 'coopStart', { title: CHALLENGES[c.level].title });
    }
    if (!c.seen) return;

    // Everyone waiting over on the right: they'd rather get on.
    const skipX = CHALLENGES[c.level].skipX || c.x + 320;
    const leaving = !c.skipped && up.length === team.length && up.every(({ p }) => p.x > skipX);
    c.skipT = leaving ? c.skipT + 1 : 0;
    if (c.skipT >= SKIP_TICKS) c.skipped = true;

    if (STEPS[c.kind](g, c, up, tools)) finish(g, c, up, tools);
  }

  const say = (g, type, more) => g.events.push({ type, ...more });
  const good = (g, c, x, y) => say(g, 'coopGood', { n: c.n, goal: c.goal, kind: c.kind, x, y });
  const oops = (g, x, y, text) => say(g, 'coopOops', { x, y, text });

  /** This player's punch or kick landing on something (once a swing). */
  function hits(p, key, x, y0, y1, hw) {
    const b = p.box;
    if (!b || p.hits.includes(key) || b.x1 <= x - hw || b.x0 >= x + hw || b.y1 <= y0 || b.y0 >= y1) return false;
    p.hits.push(key);
    return true;
  }
  const standing = (p, x, hw) => p.onGround && p.y > GROUND_Y - 4 && Math.abs(p.x - x) < hw;

  // Each of these is one tick of its challenge, and says whether it's done.
  const STEPS = {
    bell(g, c, up) {
      const pads = up.filter(({ p }) => standing(p, c.x - PAD, 38) || standing(p, c.x + PAD, 38));
      const open = pads.length > 0;
      if (open !== c.open) { c.open = open; say(g, 'coopPetals', { x: c.x, y: GROUND_Y - 90, open }); }
      for (const { p, i } of up) {
        if (pads.some((q) => q.i === i) || !hits(p, 'coop', c.x, GROUND_Y - 130, GROUND_Y - 20, 36)) continue;
        if (!c.open) { oops(g, c.x, GROUND_Y - 150, 'Shut tight!'); continue; }
        // Half way, whoever was on the pad has a go.
        if (c.n >= c.goal / 2 && i === c.ringer) { oops(g, c.x, GROUND_Y - 150, 'Swap places!'); continue; }
        if (c.n < c.goal / 2) c.ringer = i;
        c.n++;
        good(g, c, c.x, GROUND_Y - 100);
        if (c.n === c.goal / 2) say(g, 'coopSwap', {});
      }
      return c.n >= c.goal;
    },

    lanterns(g, c, up) {
      if (c.rest > 0) {
        if (--c.rest === 0) { c.lit = [0, 0]; c.by = [-1, -1]; }
        return false;
      }
      const xs = [c.x - LANTERN, c.x + LANTERN];
      for (const k of [0, 1]) {
        if (c.lit[k] > 0 && --c.lit[k] === 0) { c.by[k] = -1; oops(g, xs[k], GROUND_Y - 130, 'Poof!'); }
        for (const { p, i } of up) {
          if (!hits(p, `coop${k}`, xs[k], GROUND_Y - 110, GROUND_Y - 10, 26)) continue;
          if (c.by[1 - k] === i) { oops(g, xs[k], GROUND_Y - 130, 'One each!'); continue; }
          if (c.lit[k] > 0) continue; // hitting it again won't keep it going
          say(g, 'coopLight', { x: xs[k], y: GROUND_Y - 80 });
          c.lit[k] = LANTERN_TICKS[c.n];
          c.by[k] = i;
        }
      }
      if (!c.lit[0] || !c.lit[1]) return false;
      c.n++;
      c.rest = 70;
      good(g, c, c.x, GROUND_Y - 160);
      return c.n >= c.goal;
    },

    snowball(g, c, up, tools) {
      const start = c.x + BALL_FROM;
      const r = ballR(c);
      if (c.rolling) {
        c.bx += 7;
        for (const e of g.enemies) {
          if (!e.dead && !e.hidden && Math.abs(e.x - c.bx) < r + 20 && e.y > GROUND_Y - 2 * r) tools.hurtEnemy(g, e, 99, 1, 14, -1, true);
        }
        if (c.bx < c.x + PINS - r) return false;
        c.n = 1;
        return true;
      }
      let pushing = 0;
      const reach = r * 0.85 + HW;
      for (const { p } of up) {
        // In the way of it, and not up on top or jumping over.
        if (p.car > 0 || p.surf > 0 || p.y < GROUND_Y - 2 * r + 20 || Math.abs(p.x - c.bx) > reach + 1) continue;
        const left = p.x < c.bx;
        p.x = c.bx + (left ? -reach : reach);
        if (left && p.held.right && p.onGround) pushing++;
      }
      c.pushing = pushing;
      if (pushing >= 2) c.bx += 1.4;
      else if (pushing === 0 && c.bx > start) c.bx = Math.max(start, c.bx - 0.4);
      if (c.bx >= c.x + BALL_TO) { c.rolling = true; say(g, 'coopRoll', { x: c.bx, y: GROUND_Y - r }); }
      return false;
    },

    seesaw(g, c, up) {
      for (const { p, i } of up) {
        if (p.onGround) c.flying = c.flying.filter((k) => k !== i);
        // Landing on the raised end tips it, and up goes whoever's on the other.
        const high = c.x - c.low * SEESAW;
        const top = GROUND_Y - SEESAW_H;
        if (p.vy < 0 || p.prevY === undefined || p.prevY > top || p.y < top || Math.abs(p.x - high) > 44) continue;
        const from = c.low;
        c.low = -from;
        const launched = up.filter((q) => q.i !== i && standing(q.p, c.x + from * SEESAW, 48));
        for (const q of launched) {
          q.p.vy = LAUNCH_V;
          q.p.onGround = false;
          q.p.coyote = 0;
          if (!c.flying.includes(q.i)) c.flying.push(q.i);
        }
        say(g, 'coopTip', { x: high, y: GROUND_Y, launched: launched.length > 0 });
        break; // one landing a tick
      }
      for (const { p, i } of up) {
        if (!c.flying.includes(i)) continue; // only a launch gets you up there
        gemXs(c).forEach((x, k) => {
          if (!c.gems[k] || Math.abs(p.x - x) > HW + 22 || p.y < GEM_Y - 22 || p.y - 104 > GEM_Y + 22) return;
          c.gems[k] = false;
          c.n++;
          good(g, c, x, GEM_Y);
        });
      }
      return c.n >= c.goal;
    },

    pharaoh(g, c, up, tools) {
      const pads = [c.x - PAD, c.x + PAD].map((x) => up.find(({ p }) => Math.abs(p.x - x) < 60));
      // What each of them has just started doing, if anything.
      const doing = pads.map((q) => {
        if (!q) return null;
        const { p } = q;
        const was = c.was[q.i] || { state: p.state, onGround: p.onGround };
        if (p.state === 'attack' && p.t === 0) return p.move === 'kick' ? 'kick' : p.move === 'punch' || p.move === 'fire' ? 'punch' : null;
        if (p.state === 'block' && was.state !== 'block') return 'block';
        if (!p.onGround && was.onGround && p.vy < -8) return 'jump';
        return null;
      });
      for (const { p, i } of up) c.was[i] = { state: p.state, onGround: p.onGround };
      if (!pads[0] || !pads[1]) { c.pose = null; c.rest = 60; return false; }
      if (!c.pose) {
        if (--c.rest > 0) return false;
        const choice = POSES.filter((q) => q !== c.last);
        c.pose = c.last = choice[Math.floor(tools.rand(g) * choice.length)];
        c.ok = [false, false];
        c.left = POSE_TICKS - c.n * 20;
        say(g, 'coopPose', { x: c.x, y: GROUND_Y - 200, pose: c.pose });
        return false;
      }
      for (const k of [0, 1]) {
        if (!doing[k] || c.ok[k]) continue;
        if (doing[k] === c.pose) {
          c.ok[k] = true;
          say(g, 'coopLight', { x: pads[k].p.x, y: GROUND_Y - 60 });
        } else {
          oops(g, pads[k].p.x, GROUND_Y - 150, 'Wrong move!');
          c.n = Math.max(0, c.n - 1);
          c.pose = null;
          c.rest = 70;
          return false;
        }
      }
      if (c.ok[0] && c.ok[1]) {
        c.n++;
        c.pose = null;
        c.rest = 50;
        good(g, c, c.x, GROUND_Y - 190);
        return c.n >= c.goal;
      }
      if (--c.left <= 0) {
        oops(g, c.x, GROUND_Y - 190, 'Too slow!');
        c.pose = null;
        c.rest = 50;
      }
      return false;
    },

    volley(g, c, up, tools) {
      if (c.live) {
        c.vy += VOLLEY_G;
        c.bx += c.vx;
        c.by += c.vy;
        if (c.by >= GROUND_Y - VOLLEY_R) {
          c.by = GROUND_Y - VOLLEY_R;
          c.live = false;
          c.last = -1;
          c.n = 0;
          oops(g, c.bx, GROUND_Y - 60, 'Dropped it!');
        }
      }
      for (const { p, i } of up) {
        if (i === c.last) continue; // not twice running
        if (!hits(p, 'coop', c.bx, c.by - VOLLEY_R, c.by + VOLLEY_R, VOLLEY_R)) continue;
        // Up and over to somebody else, a bit quicker each time.
        const mates = up.filter((q) => q.i !== i);
        const to = mates.length ? mates[Math.floor(tools.rand(g) * mates.length)].p.x : c.x;
        const aim = Math.max(c.x - 330, Math.min(c.x + 330, to + Math.sign(p.x - to) * 30));
        const flight = 86 - c.n * 3;
        c.vx = (aim - c.bx) / flight;
        c.vy = (GROUND_Y - 70 - c.by) / flight - 0.5 * VOLLEY_G * flight;
        c.live = true;
        c.last = i;
        c.n++;
        good(g, c, c.bx, c.by);
        break;
      }
      return c.n >= c.goal;
    },

    taffy(g, c, up) {
      const { l, r } = c;
      // The left end first: the right one can only be held while someone has
      // the left, so nobody just walking past gets stuck to it.
      const at = (x, key) => up.find(({ p }) => p.onGround && p.held[key] && Math.abs(p.x - x) < 40);
      const a = at(l, 'left');
      const b = a && at(r, 'right');
      const both = !!(a && b);
      const third = Math.floor((c.s * 3) / TAFFY_SNAP);
      c.s = both ? c.s + 0.8 : Math.max(0, c.s - 1);
      if (Math.floor((c.s * 3) / TAFFY_SNAP) > third && c.s < TAFFY_SNAP) say(g, 'coopStretch', { x: c.x, y: GROUND_Y - 60 });
      Object.assign(c, taffyEnds(c.x, c.s, g.camX), { grip: [a ? a.i : -1, b ? b.i : -1] });
      if (a) { a.p.x = c.l - 12; a.p.vx = 0; a.p.facing = 1; }
      if (b) { b.p.x = c.r + 12; b.p.vx = 0; b.p.facing = -1; }
      if (c.s < TAFFY_SNAP) return false;
      // Snap! And over they go (gently: there are holes about).
      for (const [q, dir] of [[a, -1], [b, 1]]) Object.assign(q.p, { vx: dir * 5, vy: -12, onGround: false });
      c.n = 1;
      return true;
    },

    rocket(g, c, up, tools) {
      const xs = [c.x - CONSOLE, c.x + CONSOLE];
      const by = xs.map((x) => up.find(({ p }) => Math.abs(p.x - x) < 90));
      if (!c.going) {
        if (!by[0] || !by[1]) return false;
        Object.assign(c, { going: true, n: c.goal, lit: -1, rest: 80, owner: [by[0].i, by[1].i] });
        say(g, 'coopCountdown', {});
        return false;
      }
      const slip = (k, text) => {
        c.n = Math.min(c.goal, c.n + 1);
        c.lit = -1;
        c.rest = 50;
        oops(g, xs[k], GROUND_Y - 120, text);
      };
      for (const { p, i } of up) {
        for (const k of [0, 1]) {
          if (!hits(p, `coop${k}`, xs[k], GROUND_Y - 100, GROUND_Y - 6, 30)) continue;
          if (c.owner[1 - k] === i) { oops(g, xs[k], GROUND_Y - 120, 'One each!'); continue; }
          c.owner[k] = i;
          if (c.lit !== k) {
            // A punch still coming out as the last light went off doesn't count.
            if (c.lit >= 0 || c.rest < 20) slip(k, 'Too soon!');
            continue;
          }
          c.n--;
          c.lit = -1;
          c.rest = 34;
          good(g, c, xs[k], GROUND_Y - 90);
          if (c.n === 0) return true;
        }
      }
      if (c.lit >= 0) {
        if (--c.left <= 0) slip(c.lit, 'Missed it!');
      } else if (--c.rest <= 0) {
        // Somebody's wandered off, and it's all to do again: wait for them.
        if (c.n === c.goal && (!by[0] || !by[1])) { c.going = false; return false; }
        // And if they've swapped ends, whoever's at each has it now.
        if (c.n === c.goal) c.owner = [by[0].i, by[1].i];
        c.lit = tools.rand(g) < 0.5 ? 0 : 1;
        c.left = 70 + c.n * 8;
        say(g, 'coopLight', { x: xs[c.lit], y: GROUND_Y - 70 });
      }
      return false;
    },
  };

  const ballR = (c) => 44 + Math.max(0, Math.min(1, (c.bx - c.x - BALL_FROM) / (BALL_TO - BALL_FROM))) * 16;
  const gemXs = (c) => [c.x - SEESAW, c.x, c.x + SEESAW];

  /** They did it: a star, points for everyone, a life for the team, and a shower of coins. */
  function finish(g, c, up, tools) {
    c.done = true;
    if (!g.stars.includes(c.level)) g.stars.push(c.level);
    for (const p of g.players) {
      if (p.left) continue;
      p.stats.score += REWARD;
      g.score += REWARD;
    }
    say(g, 'coopDone', { x: c.x, y: GROUND_Y - 120, kind: c.kind, reward: REWARD, stars: g.stars.length });
    // (Nobody need be on their feet: the snowball rolls on by itself.)
    const i = up.length ? up[0].i : g.players.findIndex((p) => !p.left);
    tools.collect(g, g.players[i], i, { type: 'life', x: c.x, y: GROUND_Y - 60 });
    for (let k = 0; k < 11; k++) {
      const u = k / 10 - 0.5;
      const heart = k === 2 || k === 8;
      g.extra.push({ id: `t${g.nextId++}`, type: heart ? 'heart' : 'coin', x: c.x + u * 400, y: GROUND_Y - 150 + u * u * 400 });
    }
  }

  /** What the browser needs to draw it. */
  function snapshot(g) {
    const c = g.coop;
    if (!c) return null;
    const { was, flying, by, skipT, t, ...rest } = c;
    for (const k of ['bx', 'by', 's', 'l', 'r', 'vx']) if (typeof rest[k] === 'number') rest[k] = Math.round(rest[k] * 10) / 10;
    if (c.kind === 'volley') rest.by = Math.round(c.by * 10) / 10;
    rest.on = inGame(g).length >= 2;
    return rest;
  }

  const api = {
    CHALLENGES, REWARD, PAD, LANTERN, LANTERN_TICKS, PINS, SEESAW, SEESAW_H, GEM_Y, POSE_TICKS, VOLLEY_R, TAFFY_HALF, TAFFY_SNAP, CONSOLE,
    BALL_FROM, create, step, camCap, snapshot, ballR, gemXs,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BoxerCoop = api;
})(typeof self !== 'undefined' ? self : this);
