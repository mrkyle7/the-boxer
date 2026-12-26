// Keeps the game smooth on older machines. Every frame the game reports how
// long it took; when frames run slow the canvas is drawn at a lower
// resolution (it's scaled up to the same size on screen), and it steps back
// up if the machine turns out to have room to spare. Phones and laptops with
// sharp screens (a device pixel ratio of 2) are the ones that feel it most:
// four times the pixels to fill.
//
// The finer lighting (fx.js) is an extra on top of that. A machine gets it only
// once it has shown it draws the plain picture easily; if frames then start to
// slip it's taken away within a few frames, before the resolution is touched,
// and not tried again for a week.
(function (root) {
  'use strict';

  const STEPS = [1, 0.8, 0.65, 0.5]; // share of the screen's full resolution
  const WINDOW = 45; // frames averaged before a decision
  let level = 0;
  let sum = 0;
  let count = 0;
  let calm = 0; // windows in a row with plenty to spare
  let last = 0;

  const TRY_AFTER = 90; // easy frames in a row before the finer lighting is tried
  const RECENT = 12; // with it on, the last few frames...
  const TOO_MANY = 4; // ...and how many of them may be late before it goes
  const LATE = 24; // ms: missed a turn at 60 a second
  const KEY = 'boxer-fine-light';
  const WEEK = 7 * 24 * 3600 * 1000;
  let fine = false;
  let allowed = true;
  let easy = 0;
  let pace = 1000 / 60; // how long frames are taking just now
  let late = [];
  try {
    const [was, at] = (root.localStorage.getItem(KEY) || '').split('|');
    fine = was === 'yes';
    allowed = !(was === 'no' && Date.now() - at < WEEK);
  } catch (e) { /* no storage: found out afresh each visit */ }
  function remember(was) {
    try { root.localStorage.setItem(KEY, `${was}|${Date.now()}`); } catch (e) { /* as above */ }
  }
  function judgeLight(dt) {
    if (fine) {
      late.push(dt > LATE);
      if (late.length > RECENT) late.shift();
      if (late.filter(Boolean).length < TOO_MANY) return;
      fine = false;
      allowed = false;
      // Those slow frames were the lighting's doing: not a reason to go blurry too.
      sum = 0;
      count = 0;
      remember('no');
    } else if (allowed && level === 0) {
      easy = dt < 18.5 ? easy + 1 : 0;
      if (easy < TRY_AFTER) return;
      fine = true;
      late = [];
      remember('yes');
    }
  }

  /** Call once per animation frame with the frame's timestamp (ms). */
  function frame(now) {
    const dt = now - last;
    last = now;
    // A tab that was in the background, or a pause: not a measurement.
    if (dt <= 0 || dt > 200) return;
    pace += (dt - pace) * 0.1;
    judgeLight(dt);
    sum += dt;
    if (++count < WINDOW) return;
    const avg = sum / count;
    sum = 0;
    count = 0;
    if (avg > 24 && level < STEPS.length - 1) {
      level++;
      calm = 0;
    } else if (avg < 14 && level > 0) {
      // Fast enough at 60 fps (monitors at 144 Hz or more will show ~7ms).
      if (++calm >= 8) { level--; calm = 0; }
    } else {
      calm = 0;
    }
  }

  /** The pixel ratio to draw at, given the screen's. */
  function ratio(deviceRatio) {
    return Math.max(0.5, Math.min(2, deviceRatio || 1) * STEPS[level]);
  }

  const api = {
    frame, ratio,
    level: () => level,
    /** Whether frames are coming late: anything that can wait should. */
    behind: () => pace > 20,
    /** Whether there's time to spare for the finer lighting. */
    fine: () => fine && level === 0 && !(root.BoxerCast && root.BoxerCast.pen()), // (not in ready-made pieces)
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BoxerPerf = root.BoxerTv ? root.BoxerTv.pace : api; // a TV has its own way (tv.js)
})(typeof self !== 'undefined' ? self : this);
