// Notifications for when somebody takes your place at the top of the
// leaderboard (sw.js shows them, push.js sends them), and telling the
// server while the game's being looked at, so it doesn't send one then.
(function () {
  'use strict';
  const LOOK_EVERY_MS = 15 * 1000;
  const post = (url, body, more) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), ...more });

  // The bytes of the server's public key, which comes as base64url.
  function bytes(text) {
    const b = atob((text + '='.repeat((4 - (text.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(b, (c) => c.charCodeAt(0));
  }

  const alerts = {
    // On an iPhone, only once the game's on the Home Screen.
    supported: 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
    on: false,

    // Makes sure the server knows this device, if notifications are allowed.
    async sync() {
      alerts.on = false;
      if (!alerts.supported || Notification.permission !== 'granted') return false;
      try {
        const key = bytes((await (await fetch('/api/notifications', { cache: 'no-store' })).json()).publicKey);
        const reg = await navigator.serviceWorker.ready;
        let sub = await reg.pushManager.getSubscription();
        const was = sub && sub.options.applicationServerKey && new Uint8Array(sub.options.applicationServerKey);
        if (was && was.join() !== key.join()) { await sub.unsubscribe(); sub = null; } // made with an old key: no use now
        if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        alerts.on = (await post('/api/notifications', sub.toJSON())).ok;
      } catch { /* off, then */ }
      return alerts.on;
    },
    async turnOn() { return (await Notification.requestPermission()) === 'granted' && alerts.sync(); },
    async turnOff() {
      alerts.on = false;
      try {
        const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
        if (!sub) return;
        const { endpoint } = sub;
        await sub.unsubscribe();
        await post('/api/notifications/off', { endpoint });
      } catch { /* nothing arrives without the subscription anyway */ }
    },

    // Call once, when somebody's signed in.
    start() {
      const tab = (crypto.randomUUID && crypto.randomUUID()) || String(Math.random()).slice(2);
      let told = false, timer = null;
      function report() {
        const looking = document.visibilityState === 'visible' && document.hasFocus();
        if (looking || told) post('/api/looking', { tab, looking }, { keepalive: true }).catch(() => {});
        told = looking;
        clearTimeout(timer); timer = looking ? setTimeout(report, LOOK_EVERY_MS) : null;
      }
      for (const ev of ['focus', 'blur', 'pageshow', 'pagehide']) addEventListener(ev, report);
      document.addEventListener('visibilitychange', report);
      report();
      // Turned off since, on purpose: stay off. Otherwise keep the server's copy fresh.
      if (alerts.supported) navigator.serviceWorker.ready.then((reg) => reg.pushManager.getSubscription()).then((sub) => sub && alerts.sync()).catch(() => {});
    },
  };
  // Makes `button` the switch for them, for somebody who's signed in.
  alerts.button = (button) => {
    button.hidden = !alerts.supported || Notification.permission === 'denied';
    const label = () => { button.textContent = alerts.on ? 'Tell me if I’m beaten: on' : 'Tell me if I’m beaten'; };
    label();
    button.onclick = async () => {
      button.disabled = true;
      if (alerts.on) await alerts.turnOff(); else await alerts.turnOn();
      button.disabled = false; label();
      if (Notification.permission === 'denied') button.textContent = 'Notifications are blocked';
    };
  };
  window.LeaderAlerts = alerts;
})();
