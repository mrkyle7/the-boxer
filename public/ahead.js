// Running ahead: the game run on this device instead of waiting for the
// server, so a press shows at once. For a solo adventure on a TV
// (adventure-client.js) and a fight between two phones on the same Wi-Fi
// (client.js, peer.js). The server's told what was pressed at which tick, and
// plays the same game a moment later ("Running ahead" in server.js). The two
// agree because a game's all decided by its seed and the presses.
(function () {
  'use strict';

  const CHECK_EVERY = 60; // ticks between checks that the two still agree

  /**
   * sim: the simulation (adventure.js or game.js), and g the game made with it.
   * tell(msg): to the server. show(state, events): after each step.
   * waiting(): true while it's paused.
   */
  function create({ sim, g, tell, show, waiting = () => false }) {
    let news = []; // what's been pressed since the server was last told: [tick, message, seat]
    let sum = null;
    let sent = 0;
    let due = 0;
    let last = performance.now();
    const over = () => Boolean(g.over) || g.phase === 'matchEnd';

    /** Something pressed or let go. */
    function press(msg, seat = 0) {
      news.push([g.tick, msg, seat]);
      if (msg.t === 'input') sim.setHeld(g, seat, msg);
      else if (msg.t === 'action') sim.pressAction(g, seat, msg.a);
      else if (msg.t === 'type') sim.typeKey(g, seat, msg.k);
    }
    function catchUp() {
      if (g.tick === sent && !news.length) return;
      tell({ t: 'ran', to: g.tick, news, ...(sum ? { sum } : {}) });
      sent = g.tick;
      news = [];
      sum = null;
    }
    /** Every picture. */
    function run(now) {
      const gone = Math.max(0, Math.min(250, now - last)) * sim.TICK_RATE / 1000;
      last = now;
      if (over() || waiting()) return;
      due += gone;
      // One tick a picture on a 60 Hz screen, even if some come a hair early.
      const ticks = Math.floor(due + 0.15);
      if (ticks < 1) return;
      due -= ticks;
      for (let n = 0; n < ticks && !over(); n++) {
        sim.step(g);
        if (g.tick % CHECK_EVERY === 0) sum = [g.tick, sim.gist(g)];
      }
      const { events } = g;
      g.events = [];
      show(sim.snapshot(g), events);
      if (news.length || over() || g.tick - sent >= 4) catchUp();
    }
    return { press, run, catchUp };
  }

  window.BoxerAhead = { create };
}());
