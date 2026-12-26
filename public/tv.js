// The TV's side of casting: a Chromecast opens tv.html, and each phone casting
// to it (cast.js) sends it a key over Google Cast:
//
//   phone → TV   { type: 'watch', key }
//
// It then watches that phone's game straight from the game's server ("TVs" in
// server.js), drawn by the same code as on the phone: this borrows the game's
// screens from index.html and runs its scripts, which check window.BoxerTv and
// never send anything. So a change to the game is on the TV as well.
//
// Chromecasts can be years behind: keep to plain, older JavaScript here.
(function () {
  'use strict';

  const CHANNEL = 'urn:x-cast:com.cheetahmoongames.boxer';
  const $ = (id) => document.getElementById(id);

  // ---- Which phones --------------------------------------------------------

  const keys = new Map(); // a phone (its Cast sender) → its key
  let send = null; // to the server, while connected
  let again = null;

  function watch() {
    clearTimeout(again);
    if (send) send({ t: 'watch', keys: Array.from(keys.values()) });
  }

  function home() {
    $('tv-paused').hidden = true;
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === 'tv-home'));
  }

  window.BoxerTv = {
    /** More than one player looking at this TV. */
    shared: () => keys.size > 1,
    open(fn) { send = fn; watch(); },
    close() { send = null; clearTimeout(again); home(); },
    /** Messages only a TV gets. True if there's nothing more to do with this one. */
    message(m) {
      if (m.t === 'home') { home(); return true; }
      if (m.t === 'paused') { $('tv-paused').hidden = !m.on; return true; }
      // A phone that has lost its connection may be back in a moment, and a
      // new one's key can get here first.
      if (m.t === 'watching') { if (m.missing.length) again = setTimeout(watch, 3000); return true; }
      if (m.t !== 'state') $('tv-paused').hidden = true;
      if (m.t === 'room') { m.host = false; m.you = -1; } // whose room it is, not "yours"
      return false;
    },
  };

  // ---- The game --------------------------------------------------------------

  // The drawing uses this, and older Chromecasts don't have it.
  const pen = CanvasRenderingContext2D.prototype;
  if (!pen.roundRect) {
    pen.roundRect = function roundRect(x, y, w, h, radius) {
      const r = Math.max(0, Math.min(Number(radius) || 0, Math.abs(w) / 2, Math.abs(h) / 2));
      this.moveTo(x + r, y);
      this.arcTo(x + w, y, x + w, y + h, r);
      this.arcTo(x + w, y + h, x, y + h, r);
      this.arcTo(x, y + h, x, y, r);
      this.arcTo(x, y, x + w, y, r);
      this.closePath();
    };
  }

  fetch('/').then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); }).then((text) => {
    const page = new DOMParser().parseFromString(text, 'text/html');
    const app = document.importNode(page.getElementById('app'), true);
    app.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    app.prepend($('tv-home'));
    document.body.prepend(app);
    // Its own scripts, in order (not the site's, like break.js).
    page.querySelectorAll('body script[src]').forEach((s) => {
      const el = document.createElement('script');
      el.src = `/${s.getAttribute('src')}`;
      el.async = false;
      document.body.append(el);
    });
  }).catch(() => setTimeout(() => location.reload(), 5000));

  // ---- The phones ----------------------------------------------------------------

  if (!window.cast || !cast.framework) return; // opened in an ordinary browser
  const context = cast.framework.CastReceiverContext.getInstance();
  context.addCustomMessageListener(CHANNEL, (event) => {
    const m = event.data;
    if (!m || m.type !== 'watch' || typeof m.key !== 'string') return;
    keys.set(event.senderId, m.key);
    watch();
  });
  context.addEventListener(cast.framework.system.EventType.SENDER_DISCONNECTED, (event) => {
    if (keys.delete(event.senderId)) watch();
  });
  const options = new cast.framework.CastReceiverOptions();
  options.disableIdleTimeout = true; // it plays no video, so it always looks idle
  options.skipPlayersLoad = true;
  options.customNamespaces = { [CHANNEL]: cast.framework.system.MessageType.JSON };
  context.start(options);
}());
