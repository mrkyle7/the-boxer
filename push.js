'use strict';

// Notifications, with Web Push: "somebody took your place on the leaderboard",
// even with the game closed. The Elf does the same (its src/push.js);
// "A leaderboard" and "Notifications" in ADDING_A_GAME.md say how they work.
//
// The key pair that signs them is made by the first server that needs one and
// kept in the bucket, so there are no secrets to set up. Players' devices are
// kept there too. A player looking at the game isn't sent anything: its page
// (public/alerts.js) says so every few seconds while it's shown and in focus.
//
//   const push = createPush({ files: filesIn(store) });
//   if (await push.serve(req, res, pathname, auth, backTo)) return;   // its routes, below
//   await push.tell(playerId, { title, body, url, tag });
//
//   GET  /api/notifications       → { publicKey } to subscribe with
//   POST /api/notifications       { endpoint, keys }: tell this device
//   POST /api/notifications/off   { endpoint }: stop
//   POST /api/looking             { tab, looking }: whether a page is being looked at

const webpush = require('web-push');

const KEYS_FILE = 'config/vapid.json';
const DEVICES_FILE = 'config/devices.json'; // { [push service URL]: { player, keys, added } }
const SUBJECT = 'mailto:admin@cheetahmoongames.com';
const TTL_SECONDS = 24 * 60 * 60;
const MAX_DEVICES = 10;       // for each player: their newest
const LOOKING_MS = 30 * 1000; // pages say so again every 15 seconds
const MAX_TABS = 5000;
const MAX_BODY = 4096;
const POSTS = ['/api/notifications', '/api/notifications/off', '/api/looking'];

// The two things this needs of a store whose files have generations:
// read(name) → the data (null if none), and update(name, change), which starts
// again from what's there if another server wrote it first. `change(data)`
// gives the new contents, or undefined to leave it alone.
function filesIn(store) {
  return {
    read: async (name) => (await store.read(name)).data,
    async update(name, change) {
      for (let tries = 0; tries < 6; tries++) {
        const { data, generation } = await store.read(name);
        const next = change(data);
        if (next === undefined) return data;
        const saved = await store.write(name, next, generation);
        if (saved !== null && saved !== false) return next;
      }
      throw new Error(`write ${name}: too busy`);
    },
  };
}

// A browser's subscription with only what the server keeps, or null. The
// server sends to the endpoint, so it must be an https URL on a named host,
// never an address on the server's own network.
function validSubscription(body) {
  const { endpoint, keys } = body || {};
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return null;
  if (!keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') return null;
  if (keys.p256dh.length > 200 || keys.auth.length > 100) return null;
  let url;
  try { url = new URL(endpoint); } catch { return null; }
  const host = url.hostname.replace(/\.$/, '');
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  if (!host.includes('.') || host.endsWith('.localhost') || host.endsWith('.internal')) return null;
  if (/^[\d.]+$/.test(host) || host.startsWith('[')) return null; // IP addresses
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

// The JSON object a request sends, or null if it isn't one.
async function readBody(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > MAX_BODY) return null;
  }
  try {
    const body = JSON.parse(text);
    return body && typeof body === 'object' ? body : null;
  } catch {
    return null;
  }
}

function createPush({ files, clock = () => Date.now(), send = webpush.sendNotification, log = console }) {
  const tabs = new Map(); // page → { player, until }
  let keys = null;

  // The pair in the bucket, or a new one saved there. If two servers make one
  // at once, both use whichever was saved first.
  function loadKeys() {
    keys = keys || files.update(KEYS_FILE, (was) => (was ? undefined : webpush.generateVAPIDKeys()))
      .catch((err) => { keys = null; throw err; });
    return keys;
  }

  const forget = (endpoint, player) => files.update(DEVICES_FILE, (was) => {
    if (!was || !was[endpoint] || (player && was[endpoint].player !== player)) return undefined;
    const next = { ...was };
    delete next[endpoint];
    return next;
  });

  // A device belongs to whoever turned notifications on there last.
  const add = (player, sub) => files.update(DEVICES_FILE, (was) => {
    const had = was && was[sub.endpoint];
    if (had && had.player === player && had.keys.p256dh === sub.keys.p256dh && had.keys.auth === sub.keys.auth) return undefined;
    const next = { ...was, [sub.endpoint]: { player, keys: sub.keys, added: clock() } };
    const mine = Object.keys(next).filter((e) => next[e].player === player).sort((a, b) => next[b].added - next[a].added);
    for (const e of mine.slice(MAX_DEVICES)) delete next[e];
    return next;
  });

  function look(player, tab, looking) {
    const now = clock();
    if (!looking) { if ((tabs.get(tab) || {}).player === player) tabs.delete(tab); return; }
    if (tabs.size >= MAX_TABS) for (const [t, l] of tabs) if (l.until <= now) tabs.delete(t);
    if (tabs.size < MAX_TABS || tabs.has(tab)) tabs.set(tab, { player, until: now + LOOKING_MS });
  }

  async function answer(req, pathname, auth, backTo) {
    if (req.method === 'GET' && pathname === '/api/notifications') return [200, { publicKey: (await loadKeys()).publicKey }];
    if (req.method !== 'POST') return [405, { error: 'POST only' }];
    // Another site's page can't send JSON here without our say-so.
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return [415, { error: 'Send JSON.' }];
    const body = await readBody(req);
    if (!body) return [400, { error: 'That didn’t make sense.' }];
    const player = await auth.player(req);
    if (!player) return [401, { signedIn: false, loginUrl: auth.loginUrl(backTo) }];
    if (pathname === '/api/looking') {
      if (typeof body.tab !== 'string' || body.tab.length > 60) return [400, { error: 'Which page?' }];
      look(player.id, body.tab, body.looking === true);
    } else if (pathname === '/api/notifications') {
      const sub = validSubscription(body);
      if (!sub) return [400, { error: 'This browser can’t take notifications.' }];
      await add(player.id, sub);
    } else if (typeof body.endpoint === 'string') await forget(body.endpoint, player.id);
    return [200, {}];
  }

  return {
    loadKeys,
    add,
    remove: forget,
    look,

    // Answers its own routes: false if the request is for something else.
    async serve(req, res, pathname, auth, backTo) {
      if (!POSTS.includes(pathname)) return false;
      let status, body;
      try {
        [status, body] = await answer(req, pathname, auth, backTo);
      } catch (err) {
        log.error(`${req.method} ${pathname}: ${err.message}`);
        [status, body] = [503, { error: 'Try again in a moment.' }];
      }
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
      return true;
    },

    // Tells a player on every device they turned notifications on for, unless
    // they're looking at the game. Never throws: the score is saved either way.
    async tell(player, message) {
      try {
        const now = clock();
        for (const l of tabs.values()) if (l.player === player && l.until > now) return;
        const devices = Object.entries((await files.read(DEVICES_FILE)) || {}).filter(([, d]) => d.player === player);
        if (!devices.length) return;
        const vapidDetails = { subject: SUBJECT, ...(await loadKeys()) };
        await Promise.all(devices.map(async ([endpoint, d]) => {
          try {
            await send({ endpoint, keys: d.keys }, JSON.stringify(message), { vapidDetails, TTL: TTL_SECONDS, topic: message.tag, timeout: 8000 });
          } catch (err) {
            if (err.statusCode === 404 || err.statusCode === 410) await forget(endpoint);
            else log.error(`push: not sent: ${err.message}`);
          }
        }));
      } catch (err) {
        log.error(`push: not sent: ${err.message}`);
      }
    },
  };
}

module.exports = { createPush, filesIn, validSubscription, LOOKING_MS };
