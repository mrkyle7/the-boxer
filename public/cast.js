// Playing on a TV: the phone's side of Google Cast. The phone stays in the
// game and becomes its controller; the TV (tv.html, tv.js) connects to the
// game's server itself and draws the picture. All that goes over Cast is a key
// that lets the TV watch this phone's game (see "TVs" in server.js).
//
// Works in Chrome on Android and computers. iPhone browsers can't cast.
(function () {
  'use strict';

  // The game's receiver, registered at https://cast.google.com/publish with
  // the address https://boxer.cheetahmoongames.com/tv.html (see "Casting to a
  // TV" in CLAUDE.md). It isn't a secret. Empty: no Cast button, and nothing
  // of Google's is loaded.
  const APP_ID = 'AD7CF32B';
  const CHANNEL = 'urn:x-cast:com.cheetahmoongames.boxer';

  const button = document.getElementById('castButton');
  let session = null;
  let showing = false;
  let started = () => {};
  let lock = null;

  // A phone that locks itself is no use as a controller.
  async function stayAwake() {
    if (!session || document.hidden || !navigator.wakeLock) return;
    try { lock = await navigator.wakeLock.request('screen'); } catch { /* low battery */ }
    if (!session) letSleep();
  }
  function letSleep() {
    if (lock) lock.release().catch(() => {});
    lock = null;
  }
  document.addEventListener('visibilitychange', stayAwake);

  /** The server says whether this phone's game is the one on the TV. */
  function playing(on) {
    showing = Boolean(on && session);
    document.body.classList.toggle('casting', showing);
  }

  // You're looking at the TV, not at your thumbs: a buzz says a button went down.
  document.addEventListener('pointerdown', (e) => {
    if (showing && navigator.vibrate && e.target.closest('.touch button, .kb button')) navigator.vibrate(12);
  });

  function connected(to) {
    session = to;
    const name = session.getCastDevice().friendlyName;
    button.setAttribute('aria-pressed', 'true');
    button.setAttribute('aria-label', `Playing on ${name}. Change or stop`);
    document.querySelectorAll('[data-tv-name]').forEach((e) => { e.textContent = name; });
    stayAwake();
    started();
  }

  function disconnected() {
    if (!session) return;
    session = null;
    letSleep();
    playing(false);
    button.setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-label', 'Play on a TV');
  }

  window.BoxerCast = {
    connected: () => Boolean(session),
    showing: () => showing,
    playing,
    /** Hands the TV the key to watch with. */
    watch(key) {
      if (session) Promise.resolve(session.sendMessage(CHANNEL, { type: 'watch', key })).catch(() => {});
    },
    /** What to do when a TV connects. */
    listen(fn) { started = fn; if (session) fn(); },
  };

  if (!APP_ID || window.BoxerTv) return; // (the TV runs the game's scripts too)

  // eslint-disable-next-line no-underscore-dangle
  window.__onGCastApiAvailable = (available) => {
    if (!available) return;
    const { CastContext, CastContextEventType, CastState, SessionState } = cast.framework;
    const context = CastContext.getInstance();
    const noTv = document.getElementById('noTv');
    // One may turn up while they're reading why there wasn't.
    context.addEventListener(CastContextEventType.CAST_STATE_CHANGED, () => {
      if (context.getCastState() !== CastState.NO_DEVICES_AVAILABLE && noTv.open) noTv.close();
    });
    context.addEventListener(CastContextEventType.SESSION_STATE_CHANGED, (e) => {
      if (e.sessionState === SessionState.SESSION_STARTED || e.sessionState === SessionState.SESSION_RESUMED) {
        connected(context.getCurrentSession());
      } else if (e.sessionState === SessionState.SESSION_ENDED) {
        disconnected();
      }
    });
    context.setOptions({
      receiverApplicationId: APP_ID,
      autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED,
    });
    // Google's own list of TVs, or "Stop casting" when there's one already.
    // With no TV found the button stays, and says so.
    button.addEventListener('click', () => {
      if (context.getCastState() === CastState.NO_DEVICES_AVAILABLE) noTv.showModal();
      else context.requestSession().catch(() => {});
    });
    document.getElementById('noTvClose').addEventListener('click', () => noTv.close());
    noTv.addEventListener('click', (e) => { if (e.target === noTv) noTv.close(); });
    button.hidden = false;
  };
  const sdk = document.createElement('script');
  sdk.src = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';
  document.head.append(sdk);
}());
