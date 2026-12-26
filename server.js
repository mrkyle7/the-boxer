'use strict';

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const Game = require('./public/game.js');
const Adventure = require('./public/adventure.js');
const { createScores } = require('./scores.js');
const { createPush, filesIn } = require('./push.js');
const { createGcs } = require('./gcs.js');
const { createSaves, playerKey } = require('./saves.js');
const { createAuth } = require('./auth');
const Bot = require('./public/bot.js');

const VERSION = require('./package.json').version; // shown small in the footer

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
// Snapshots go out every tick (60 Hz): about 2 KB each in an adventure, less
// in a fight, so jumps and punches show with the least delay and older
// machines still have little to parse.
const ADVENTURE_BROADCAST_EVERY = 1;
const FIGHT_BROADCAST_EVERY = 1; // fights: every tick (60 Hz), so jumps and punches show with the least delay
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

function serveStatic(req, res) {
  let urlPath = null;
  try { urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { /* not a proper address */ }
  if (urlPath === null || urlPath.includes('\0')) {
    res.writeHead(400, { 'Content-Type': 'text/plain' }).end('Bad request');
    return;
  }
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const filePath = path.resolve(PUBLIC_DIR, rel);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

// ---- Rooms -----------------------------------------------------------------
//
// Quick matches pair two strangers and start at once. Private rooms hold two
// to four: friends join with the code or link, and whoever made the room
// starts the fight. Three or four fight in the ring seen from above (see
// public/game.js). Bots (public/bot.js) can fill corners: one straight from the
// lobby for a fight against the computer, or added by the host of a room.
// A bot takes a seat like anyone else, but has no connection.
//
// An adventure room (kind 'adventure') is the platformer in
// public/adventure.js instead: one to four people play it together, and
// there are no bots. With `versus` on it's Rivals: they can hit each other too.

const MAX_PLAYERS = Game.MAX_FIGHTERS;
// Where a fight happens: the plain ring, or one of the adventure's settings
// (with its platforms and scenery). Only the look changes, not the fighting.
const HOME = 'https://boxer.cheetahmoongames.com/';
const VENUES = ['ring', 'meadow', 'forest', 'snow', 'volcano'];
const cleanVenue = (v) => (VENUES.includes(v) ? v : 'ring');
const rooms = new Map();
let scores = null; // the adventure leaderboard (scores.js), set up by createServer
let push = null; // notifications (push.js), set up by createServer
let saves = null; // saved adventures (saves.js), set up by createServer
let quickQueue = null; // a room waiting for a random opponent

function makeCode() {
  let code;
  do {
    code = '';
    for (let i = 0; i < 4; i++) code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  } while (rooms.has(code));
  return code;
}

function send(ws, msg) {
  if (!ws || ws.isBot || ws.readyState !== ws.OPEN) return;
  const data = JSON.stringify(msg);
  ws.send(data);
  if (SCREENS.has(msg.t)) ws.screen = data;
  if (SCREENS.has(msg.t) || TV_SEES.has(msg.t)) relay(ws, data);
}

/** The game as it is now, to everyone playing (and the TVs showing them). */
function sendState(room, msg) {
  const data = JSON.stringify(msg);
  for (const p of room.fighters) {
    if (!p || p.isBot || p.readyState !== p.OPEN) continue;
    p.send(data);
  }
  if (tvs.size) stateToTvs(room, msg);
}

// ---- TVs ---------------------------------------------------------------------
//
// Casting (public/cast.js, tv.js): a Chromecast opens tv.html, which connects
// here like a player but only watches. A phone asks for a key ('tv') and hands
// it to the TV over Google Cast; the TV shows it ('watch') and is sent what
// that phone is sent. The phone stays the player: its buttons still come
// straight here, so nothing waits on the TV.
//
// Several phones can cast to one TV. It shows one of them (`lead`) for as long
// as they're in a game or waiting for one. Every phone in that same room is
// told its game is on the TV ('onTv') and turns into a controller; anyone
// else's keeps its own picture.

const SCREENS = new Set(['room', 'waiting', 'start']); // each one a new screen for the TV
const TV_SEES = new Set(['adventureOver', 'leaderboard', 'playerLeft', 'opponentLeft', 'rematchRequested', 'rematchWaiting', 'paused']);
// A TV says how many pictures of the game it has had ('got'). This many on the
// way (a third of a second) and it misses some, so it can't fall further and
// further behind what's being pressed.
const TV_BEHIND = 10;
const tvs = new Set();
const tvKeys = new Map(); // key → the player's connection

function relay(ws, data) {
  for (const tv of tvs) if (tv.lead === ws && tv.readyState === tv.OPEN) tv.send(data);
}

/** A TV gets every other one (30 a second, as many as it draws), with what happened in the one between. */
function stateToTvs(room, msg) {
  for (const tv of tvs) {
    if (!tv.lead || tv.lead.room !== room || tv.readyState !== tv.OPEN) continue;
    if (tv.video) {
      // It's showing its phone's picture: just enough to know the score by.
      tv.skipped = (tv.skipped || 0) + 1;
      if (tv.skipped < 30 && !isOver(room)) continue;
      tv.skipped = 0;
      if (mayShow(tv, isOver(room))) tv.send(JSON.stringify({ t: 'state', s: msg.s, e: [] }));
      continue;
    }
    tv.missed.push(...msg.e);
    if (tv.missed.length > 60) tv.missed.splice(0, tv.missed.length - 60);
    tv.skip = !tv.skip;
    if ((tv.skip && !isOver(room)) || !mayShow(tv, isOver(room))) continue;
    tv.send(JSON.stringify({ t: 'state', s: msg.s, e: tv.missed }));
    tv.missed = [];
  }
}

function mayShow(tv, must) {
  if (!must && tv.sent - tv.got >= TV_BEHIND) return false;
  tv.sent++;
  tv.sentAt[tv.sent % TV_BEHIND] = Date.now();
  return true;
}

/** Puts a TV on the right screen, part way through a game or not. */
function catchUp(tv) {
  const { lead } = tv;
  const room = lead && lead.room;
  tv.missed = [];
  tv.home = !(room && lead.screen);
  if (tv.home) return send(tv, { t: 'home' });
  tv.send(lead.screen);
  if (!room.game || lead.seat === null) return;
  mayShow(tv, true);
  send(tv, { t: 'state', s: simOf(room).snapshot(room.game), e: [] });
  if (adventure(room) && room.game.over) send(tv, { t: 'adventureOver', won: room.game.won });
  else if (room.paused) send(tv, { t: 'paused', on: true });
}

/** After anything that might change who's where: which phone each TV shows, and which phones are on one. */
function settleTvs() {
  if (!tvs.size && !tvKeys.size) return;
  for (const tv of tvs) {
    const there = tv.watching.map((k) => tvKeys.get(k)).filter(Boolean);
    const lead = there.find((p) => p === tv.lead && p.screen) || there.find((p) => p.screen) || there[0] || null;
    if (lead !== tv.lead) {
      tv.lead = lead;
      catchUp(tv);
      if (lead) send(tv, { t: 'lead', key: lead.tvKey }); // whose picture to ask for
    }
    else if (lead && lead.screen) tv.home = false;
    else if (!tv.home) catchUp(tv);
  }
  for (const p of tvKeys.values()) {
    const on = [...tvs].some(({ lead, watching }) => watching.includes(p.tvKey) && (p === lead || (p.room && p.room === lead.room)));
    if (on === p.onTv) continue;
    p.onTv = on;
    send(p, { t: 'onTv', on });
  }
}

const humans = (room) => room.players.filter((p) => !p.isBot);
/** Whoever runs the room: the first person in it (never a bot). */
const hostOf = (room) => humans(room)[0] || null;

/** A computer fighter at this level, named so it doesn't clash with anyone. */
function makeBot(room, level) {
  const bot = Bot.createBot(level);
  const base = Bot.LEVELS[bot.level].name;
  let name = base;
  for (let n = 2; room.players.some((p) => p.name === name); n++) name = `${base} ${n}`;
  return { isBot: true, name, level: bot.level, bot, room, seat: null };
}

function createRoom(isPublic, kind = 'fight') {
  const room = {
    code: makeCode(),
    isPublic,
    kind,
    venue: 'ring',
    // Everyone in the room, in the order they came. The first is the host.
    players: [],
    // Who's fighting in the current match; their index is their fighter.
    fighters: [],
    game: null,
    loop: null,
    rematch: new Set(),
  };
  rooms.set(room.code, room);
  return room;
}

function addPlayer(room, ws) {
  room.players.push(ws);
  ws.room = room;
  ws.seat = null;
}

const adventure = (room) => room.kind === 'adventure';
/** Which simulation the room runs. */
const simOf = (room) => (adventure(room) ? Adventure : Game);
const isOver = (room) => (adventure(room) ? room.game.over : room.game.phase === 'matchEnd');
const fighting = (room) => Boolean(room.game) && !isOver(room);
/** The fewest it takes to start (or play again). */
const minPlayers = (room) => (adventure(room) ? 1 : 2);

/** Tells everyone in a private room who's there, before the fight. */
function sendRoom(room) {
  settleGroup(room);
  const names = room.players.map((p) => p.name);
  const bots = room.players.map((p) => (p.isBot ? p.level : null));
  const host = room.players.indexOf(hostOf(room));
  room.players.forEach((p, i) => send(p, {
    t: 'room', code: room.code, kind: room.kind, versus: !!room.versus, level: room.level, venue: room.venue, players: names, bots, hostIndex: host, you: i, host: i === host, max: MAX_PLAYERS,
  }));
}

function startAdventure(room) {
  room.fighters = humans(room).slice(0, MAX_PLAYERS);
  const names = room.fighters.map((p) => p.name);
  // Carrying on from a save the first time; "play again" after that starts that level afresh.
  const resume = room.resume;
  room.resume = null;
  room.paused = false;
  // How much of each player's score is in their total already: what was
  // counted when the save was made (nothing, for saves from before totals).
  room.counted = [resume ? resume.counted || 0 : 0];
  const options = { level: room.level, versus: room.versus, resume, seed: Math.floor(Math.random() * 2 ** 31) };
  room.game = Adventure.createGame(names, options);
  room.rematch = new Set();
  room.fighters.forEach((p, i) => { p.seat = i; });
  const ahead = startRun(room, options);
  room.fighters.forEach((p, i) => {
    send(p, { t: 'start', you: i, names, code: room.code, mode: 'adventure', ...ahead(p) });
  });
  stopLoop(room);
  let n = 0;
  room.loop = setInterval(() => {
    if (room.ahead) { followAlong(room); return; }
    if (room.paused) return; // on your own, with the menu open
    Adventure.step(room.game);
    if (++n % ADVENTURE_BROADCAST_EVERY !== 0 && !room.game.over) return;
    sendState(room, { t: 'state', s: Adventure.snapshot(room.game), e: room.game.events });
    room.game.events = [];
    if (room.game.over) adventureOver(room);
  }, 1000 / Adventure.TICK_RATE);
}

function adventureOver(room) {
  stopLoop(room);
  for (const p of room.fighters) send(p, { t: 'adventureOver', won: room.game.won });
  recordScore(room);
}

// ---- Running ahead ------------------------------------------------------------
//
// A press takes a while to get here and back. That's too slow on top of a TV's
// delay when playing alone, and needless when friends are on the same Wi-Fi
// ("Phones together", below). So then a phone runs the game itself from the
// same seed (public/ahead.js), the host's if there are several, and says how far
// it's got and what was pressed at which tick ('ran'). This plays the same game
// along behind, so the score's still this one's, and no faster than real time.
// If the two ever disagree, or the phone running it for others goes quiet,
// they're all told to go by this one ('takeOver').

const AHEAD_MOST = 600; // ticks a phone can be ahead after a hiccup in its connection
const QUIET_MOST = 120; // ticks without news before it's taken over

/**
 * Decides whether a phone runs the game that's just been made. Gives what each
 * player's 'start' says about it.
 */
function startRun(room, options) {
  settleGroup(room);
  const people = humans(room);
  room.ahead = null;
  const alone = people.length === 1;
  if (!(alone ? room.mayRunAhead : room.direct)) return () => ({});
  const by = people[0].seat;
  room.ahead = { by, news: [], sums: [], to: 0, may: 30, quiet: 0 };
  const full = { ...options, lead: by };
  if (alone) return () => ({ ahead: full });
  full.ids = room.fighters.map((p) => p.pid || null);
  return (p) => ({ direct: p.seat === by ? full : { seed: options.seed, lead: by } });
}

const removeFrom = (room, seat) => (adventure(room) ? Adventure.removePlayer : Game.removeFighter)(room.game, seat);

function followAlong(room) {
  const { ahead: run, game: g } = room;
  const sim = simOf(room);
  run.may = Math.min(run.may + 1.01, g.tick + AHEAD_MOST); // (a phone's clock can run a little fast)
  const from = g.tick;
  let agree = true;
  while (agree && !isOver(room) && g.tick < run.to && g.tick < run.may) {
    while (run.news.length && run.news[0][0] <= g.tick) {
      const [, msg, seat] = run.news.shift();
      if (msg.t === 'input') sim.setHeld(g, seat, msg);
      else if (msg.t === 'action') sim.pressAction(g, seat, msg.a);
      else if (msg.t === 'type') sim.typeKey(g, seat, msg.k);
      else if (msg.t === 'gone' && !room.fighters[seat]) removeFrom(room, seat);
    }
    if (!adventure(room)) botsTick(room);
    sim.step(g);
    while (run.sums.length && run.sums[0][0] < g.tick) run.sums.shift();
    if (run.sums.length && run.sums[0][0] === g.tick) agree = run.sums.shift()[1] === sim.gist(g);
  }
  if (g.tick !== from) {
    if (tvs.size) stateToTvs(room, { t: 'state', s: sim.snapshot(g), e: g.events });
    g.events = [];
  }
  if (!agree) console.error('Running ahead: the phone and the server disagreed at tick', g.tick);
  run.quiet++;
  if (isOver(room)) {
    // In case the last of it didn't get to the other phones.
    for (const p of room.fighters) send(p, { t: 'state', s: sim.snapshot(g), e: [], last: true });
    if (adventure(room)) adventureOver(room);
    else stopLoop(room);
  } else if (!agree || (run.quiet > QUIET_MOST && humans(room).length > 1)) takeOver(room); // (alone, it's only paused)
}

function takeOver(room) {
  room.ahead = null;
  room.fighters.forEach((p, seat) => { if (!p) removeFrom(room, seat); });
  for (const p of room.fighters) send(p, { t: 'takeOver' });
}

/** Somebody's left a game that carries on without them. */
function goneFrom(room, seat, name) {
  if (room.ahead && room.ahead.by === seat) takeOver(room);
  // The phone running it says at which tick they went.
  if (!room.ahead) removeFrom(room, seat);
  for (const p of room.fighters) send(p, { t: 'playerLeft', name, seat });
}

// ---- Phones together --------------------------------------------------------------
//
// In a private room, everyone else's phone is introduced to the host's ('pair',
// and 'peer' messages passed between them), and they connect straight to each
// other if they're on the same Wi-Fi (public/peer.js). The host's phone says when
// they all have ('direct'). Their games then run on the host's phone, with this
// following along. (Not quick matches: those are strangers.)

function settleGroup(room, people = room.isPublic ? [] : humans(room)) {
  const now = people.length > 1 ? people.slice() : [];
  const was = room.group || [];
  if (now.length === was.length && now.every((p, i) => p === was[i])) return;
  room.group = now;
  const newHost = now[0] !== was[0];
  if (newHost || now.some((p) => !was.includes(p))) setDirect(room, false, was);
  for (const p of was) if (!now.includes(p)) send(p, { t: 'pair', off: true, to: [] });
  now.forEach((p, i) => {
    if (i === 0) send(p, { t: 'pair', lead: true, to: now.slice(1).map((q) => q.pid) });
    else if (newHost || !was.includes(p)) send(p, { t: 'pair', lead: false, to: [now[0].pid] });
  });
}
function setDirect(room, on, people = room.group || []) {
  if (!!room.direct === on) return;
  room.direct = on;
  for (const p of people) send(p, { t: 'direct', on });
}

/**
 * Adds what players have gained since they were last counted to their totals:
 * everyone's when the adventure ends, and one player's (`only`, their seat)
 * when they leave before that.
 */
function countPoints(room, only) {
  const g = room.game;
  if (!scores || !g) return Promise.resolve();
  const gains = [];
  room.fighters.forEach((p, i) => {
    if (!p || (only !== undefined && i !== only)) return;
    const { name, stats } = g.players[i];
    gains.push({ name, account: p.account && p.account.id, points: stats.score - (room.counted[i] || 0) });
    room.counted[i] = stats.score;
  });
  return scores.gain(gains).catch((err) => console.error('Total points:', err.message));
}

/** An adventure's over: its score goes on the leaderboard, and the team hears where it came. */
function recordScore(room) {
  const g = room.game;
  if (!scores || !g) return;
  // One entry per player: their own score, on the board for games this size.
  const players = g.players.length;
  const entries = g.players.map((p, i) => ({
    name: p.name,
    account: room.fighters[i] && room.fighters[i].account && room.fighters[i].account.id,
    score: p.stats.score,
    players,
    with: g.players.filter((q) => q !== p).map((q) => q.name),
    level: g.level + 1,
    from: (g.from || 0) + 1,
    won: !!g.won,
  }));
  const fighters = room.fighters.slice();
  countPoints(room).then(() => scores.add(entries)).then(({ ranks, top, lost }) => {
    // Each player hears where they came (their seat is their entry).
    fighters.forEach((p, i) => { if (p) send(p, { t: 'leaderboard', rank: ranks[i] || 0, top, players }); });
    // And anyone who lost a top place to them, even with the game closed.
    const best = entries.reduce((a, b) => (b.score > a.score ? b : a));
    return Promise.all(lost.map(({ account, place }) => push.tell(account, {
      title: `${best.name} knocked you off your spot!`,
      body: `They scored ${best.score.toLocaleString('en-GB')} and took your number ${place} place on the ${players > 1 ? `${players}-player` : 'solo'} adventure leaderboard.`,
      url: `/?board=${players}`,
      tag: 'the-boxer',
    })));
  }, (err) => console.error('Leaderboard:', err.message));
}

function startMatch(room) {
  if (adventure(room)) return startAdventure(room);
  room.fighters = room.players.slice(0, MAX_PLAYERS);
  const names = room.fighters.map((p) => p.name);
  const options = { fists: true, venue: room.venue, seed: Math.floor(Math.random() * 2 ** 31), bots: room.fighters.map((p) => (p.isBot ? p.level : null)) };
  room.game = Game.createGame(names, options);
  room.rematch = new Set();
  room.paused = false;
  // Only one person against bots: they can pause (nobody else is kept waiting).
  const pausable = humans(room).length === 1;
  room.fighters.forEach((p, i) => {
    p.seat = i;
    if (p.isBot) p.bot = Bot.createBot(p.level, room.game.random); // fresh for each match
  });
  const ahead = startRun(room, options);
  room.fighters.forEach((p, i) => {
    send(p, { t: 'start', you: i, names, code: room.code, mode: room.game.mode, venue: room.venue, pausable, ...ahead(p) });
  });
  stopLoop(room);
  let n = 0;
  room.loop = setInterval(() => {
    if (room.ahead) { followAlong(room); return; }
    if (room.paused) return; // on your own against bots, paused
    botsTick(room);
    Game.step(room.game);
    if (++n % FIGHT_BROADCAST_EVERY !== 0) return;
    sendState(room, { t: 'state', s: Game.snapshot(room.game), e: room.game.events });
    room.game.events = [];
    if (room.game.phase === 'matchEnd') stopLoop(room);
  }, 1000 / Game.TICK_RATE);
}

function botsTick(room) {
  room.fighters.forEach((p, i) => { if (p && p.isBot) Bot.botTick(room.game, i, p.bot); });
}

function stopLoop(room) {
  if (room.loop) clearInterval(room.loop);
  room.loop = null;
}

function closeRoom(room) {
  stopLoop(room);
  settleGroup(room, []);
  if (quickQueue === room) quickQueue = null;
  rooms.delete(room.code);
}

/** A save that was taken out but never played goes back, for its player to carry on with later. */
function putBack(ws, save) {
  saves.put(playerKey(ws.account, ws.guest), save).then(
    () => send(ws, { t: 'save', save }),
    (err) => console.error('Putting a save back:', err.message),
  );
}

function leaveRoom(ws) {
  ws.screen = null;
  const room = ws.room;
  if (!room) return;
  if (room.ahead && fighting(room)) followAlong(room); // anything it's just heard about
  ws.room = null;
  if (room.resume && room.resumer === ws) {
    // Left before it started: the save's still theirs.
    putBack(ws, room.resume);
    room.resume = null;
  }
  room.players = room.players.filter((p) => p !== ws);
  const seat = room.fighters.indexOf(ws);
  if (seat !== -1) {
    if (adventure(room)) countPoints(room, seat);
    room.fighters[seat] = null;
  }
  room.rematch.delete(ws);
  settleGroup(room);
  const others = room.players;

  // Nobody left but bots: the room goes.
  if (humans(room).length === 0) return closeRoom(room);

  if (fighting(room) && seat !== -1) {
    // One on one, the fight can't go on. In the ring the others fight on
    // while at least two are left.
    const left = room.fighters.filter(Boolean);
    if (adventure(room) && left.length >= 1) {
      // The rest carry on without them.
      goneFrom(room, seat, ws.name);
      return;
    }
    if (room.game.mode === 'ring' && left.length >= 2) {
      goneFrom(room, seat, ws.name);
      return;
    }
    others.forEach((p) => { send(p, { t: 'opponentLeft', name: ws.name }); p.room = null; });
    return closeRoom(room);
  }

  if (room.game) {
    // After a match: a rematch needs two (an adventure, one).
    if (others.length < minPlayers(room)) {
      others.forEach((p) => { send(p, { t: 'opponentLeft', name: ws.name }); p.room = null; });
      return closeRoom(room);
    }
    others.forEach((p) => send(p, { t: 'playerLeft', name: ws.name }));
    maybeRematch(room);
    return;
  }

  // Before the fight: the room waits on, with the next player as host.
  if (!room.isPublic) sendRoom(room);
}

function maybeRematch(room) {
  const present = room.players;
  if (present.length >= minPlayers(room) && present.every((p) => p.isBot || room.rematch.has(p))) startMatch(room);
}

// ---- Messages --------------------------------------------------------------

function cleanName(raw) {
  const name = String(raw || '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 16);
  return name || 'Boxer';
}

const PLAYING = new Set(['got', 'ran', 'peer', 'input', 'action', 'type', 'ping']); // many a second, and nobody moves room

const handlers = {
  hello(ws, msg) {
    // A signed-in player's name is their account's.
    if (!ws.account) ws.name = cleanName(msg.name);
    // A guest's browser keeps a random token, for their saved adventure.
    if (typeof msg.guest === 'string') ws.guest = msg.guest.slice(0, 64);
    // Tell them if they've an adventure saved, so the lobby can offer it.
    const key = playerKey(ws.account, ws.guest);
    if (key && saves) saves.get(key).then((save) => send(ws, { t: 'save', save }), () => {});
    if (ws.room && !ws.room.isPublic && !ws.room.game) sendRoom(ws.room);
  },
  create(ws, msg) {
    leaveRoom(ws);
    const room = createRoom(false);
    room.venue = cleanVenue(msg.venue);
    addPlayer(room, ws);
    sendRoom(room);
  },
  join(ws, msg) {
    const code = String(msg.code || '').toUpperCase().trim();
    const room = rooms.get(code);
    if (!room || room.isPublic) return send(ws, { t: 'error', msg: `No room called ${code || '(blank)'}.` });
    if (room === ws.room) return;
    if (room.game) return send(ws, { t: 'error', msg: 'That fight has already started.' });
    if (room.players.length >= MAX_PLAYERS) return send(ws, { t: 'error', msg: `That room is full: ${MAX_PLAYERS} is the most.` });
    leaveRoom(ws);
    addPlayer(room, ws);
    sendRoom(room);
  },
  start(ws, msg) {
    const room = ws.room;
    if (!room || room.isPublic || room.game || hostOf(room) !== ws) return;
    if (room.players.length < minPlayers(room)) return send(ws, { t: 'error', msg: 'You need at least one opponent.' });
    room.mayRunAhead = !!msg.ahead;
    startMatch(room);
  },
  /** A fight against the computer, straight from the lobby. */
  bot(ws, msg) {
    leaveRoom(ws);
    const room = createRoom(false);
    room.venue = cleanVenue(msg.venue);
    addPlayer(room, ws);
    room.players.push(makeBot(room, msg.level));
    room.mayRunAhead = !!msg.ahead;
    startMatch(room);
  },
  /** An adventure: on your own (solo), a room for friends to join, or one for rivals (versus). */
  adventure(ws, msg) {
    leaveRoom(ws);
    const room = createRoom(false, 'adventure');
    // Which level to start on (all four can be picked from the lobby).
    room.level = Math.max(0, Math.min(Adventure.LEVELS.length - 1, Math.floor(Number(msg.level)) || 0));
    room.versus = !!msg.versus && !msg.solo;
    room.mayRunAhead = !!(msg.solo && msg.ahead);
    addPlayer(room, ws);
    if (msg.solo) startMatch(room);
    else sendRoom(room);
  },
  /** The host picks where the fight happens. */
  venue(ws, msg) {
    const room = ws.room;
    if (!room || room.isPublic || room.game || hostOf(room) !== ws || adventure(room)) return;
    room.venue = cleanVenue(msg.venue);
    sendRoom(room);
  },
  /**
   * Pausing when you're the only person playing: an adventure on your own
   * (the menu's open), or a fight against bots (the pause button, or a break
   * reminder from cheetahmoongames.com/break.js).
   */
  pause(ws, msg) {
    const room = ws.room;
    if (!room || !fighting(room) || humans(room).length !== 1) return;
    room.paused = !!msg.on;
    relay(ws, JSON.stringify({ t: 'paused', on: room.paused }));
  },
  /**
   * Save & quit: keeps where you'd got to (the start of the level you're on)
   * for another day, and you leave. Anyone else in the adventure plays on.
   */
  saveQuit(ws) {
    const room = ws.room;
    if (!room || !adventure(room)) return;
    if (room.ahead && fighting(room)) followAlong(room);
    if (!fighting(room)) {
      // It ended just as they pressed it: nothing to save.
      leaveRoom(ws);
      return send(ws, { t: 'saved', ok: false });
    }
    const key = playerKey(ws.account, ws.guest);
    const save = Adventure.progress(room.game, room.fighters.indexOf(ws));
    // Leaving adds all they've gained to their total, so when they carry on,
    // the score they start with isn't added again.
    save.counted = save.mine;
    leaveRoom(ws);
    if (!key) return send(ws, { t: 'saved', ok: false });
    saves.put(key, save).then(
      () => send(ws, { t: 'saved', ok: true, save }),
      (err) => { console.error('Saving:', err.message); send(ws, { t: 'saved', ok: false }); },
    );
  },
  /** Carrying on from your save: on your own, or a room for friends to join. */
  resume(ws, msg) {
    const key = playerKey(ws.account, ws.guest);
    saves.take(key).then((save) => {
      if (!save) return send(ws, { t: 'save', save: null });
      if (ws.readyState !== ws.OPEN) return putBack(ws, save); // gone while it loaded
      leaveRoom(ws);
      const room = createRoom(false, 'adventure');
      room.level = Math.max(0, Math.min(Adventure.LEVELS.length - 1, Math.floor(Number(save.level)) || 0));
      room.resume = save;
      room.versus = !!save.versus;
      room.resumer = ws;
      room.mayRunAhead = !!(msg.solo && msg.ahead);
      addPlayer(room, ws);
      if (msg.solo) startMatch(room);
      else sendRoom(room);
      settleTvs();
    }, (err) => { console.error('Loading a save:', err.message); send(ws, { t: 'error', msg: 'Couldn’t load your save. Try again in a moment.' }); });
  },
  /** The host fills a corner with a bot. */
  addBot(ws, msg) {
    const room = ws.room;
    if (!room || room.isPublic || room.game || hostOf(room) !== ws || adventure(room)) return;
    if (room.players.length >= MAX_PLAYERS) return;
    room.players.push(makeBot(room, msg.level));
    sendRoom(room);
  },
  removeBot(ws, msg) {
    const room = ws.room;
    if (!room || room.isPublic || room.game || hostOf(room) !== ws) return;
    const p = room.players[msg.index];
    if (!p || !p.isBot) return;
    room.players.splice(msg.index, 1);
    sendRoom(room);
  },
  quick(ws) {
    if (quickQueue && quickQueue === ws.room) return;
    leaveRoom(ws);
    if (quickQueue && quickQueue.players[0]) {
      const room = quickQueue;
      quickQueue = null;
      addPlayer(room, ws);
      startMatch(room);
    } else {
      const room = createRoom(true);
      addPlayer(room, ws);
      quickQueue = room;
      send(ws, { t: 'waiting', code: room.code, private: false });
    }
  },
  input(ws, msg) {
    if (!ws.room || !ws.room.game || ws.room.ahead || typeof ws.seat !== 'number') return;
    simOf(ws.room).setHeld(ws.room.game, ws.seat, msg);
  },
  action(ws, msg) {
    if (!ws.room || !ws.room.game || ws.room.ahead || typeof ws.seat !== 'number') return;
    simOf(ws.room).pressAction(ws.room.game, ws.seat, msg.a);
  },
  type(ws, msg) {
    if (!ws.room || !ws.room.game || ws.room.ahead || typeof ws.seat !== 'number') return;
    simOf(ws.room).typeKey(ws.room.game, ws.seat, msg.k);
  },
  /** From the host's phone to another in the room, or back, so they can connect. */
  peer(ws, msg) {
    const group = (ws.room && ws.room.group) || [];
    const to = group.find((p) => p.pid === msg.to);
    if (!to || to === ws || (to !== group[0] && ws !== group[0]) || !group.includes(ws)) return;
    send(to, { t: 'peer', from: ws.pid, sdp: msg.sdp, candidate: msg.candidate });
  },
  /** Everyone's connected (the host's phone says so, and to whom), or somebody's been lost (anyone may). */
  direct(ws, msg) {
    const { room } = ws;
    const group = (room && room.group) || [];
    if (!group.includes(ws)) return;
    if (!msg.on) {
      setDirect(room, false);
      if (room.ahead && fighting(room)) takeOver(room);
      return;
    }
    const others = group.slice(1);
    if (ws === group[0] && Array.isArray(msg.with) && msg.with.length === others.length && others.every((p) => msg.with.includes(p.pid))) setDirect(room, true);
  },
  /** A phone running ahead: the tick it's got to, and what was pressed on the way. */
  ran(ws, msg) {
    const run = ws.room && ws.room.ahead;
    if (!run || ws.seat !== run.by) return;
    run.quiet = 0;
    const { tick } = ws.room.game;
    for (const one of Array.isArray(msg.news) ? msg.news.slice(0, 200) : []) {
      if (Array.isArray(one) && Number.isInteger(one[0]) && one[1] && run.news.length < 2000) run.news.push([one[0], one[1], ws.room.fighters.length > one[2] && one[2] >= 0 ? Math.floor(one[2]) : run.by]);
    }
    if (Array.isArray(msg.sum) && msg.sum[0] > tick && run.sums.length < 100) run.sums.push(msg.sum);
    if (Number.isInteger(msg.to) && msg.to > run.to) run.to = Math.min(msg.to, tick + 10 * AHEAD_MOST);
  },
  rematch(ws) {
    const room = ws.room;
    if (!room || !room.game || !isOver(room)) return;
    room.rematch.add(ws);
    const waitingFor = humans(room).filter((p) => !room.rematch.has(p)).map((p) => p.name);
    room.players.forEach((p) => {
      if (p !== ws) send(p, { t: 'rematchRequested', name: ws.name, waitingFor });
    });
    send(ws, { t: 'rematchWaiting', waitingFor });
    maybeRematch(room);
  },
  leave(ws) {
    leaveRoom(ws);
  },
  ping(ws, msg) {
    send(ws, { t: 'pong', id: msg.id });
  },
  /** A phone that's casting: the key its TV watches it with. */
  tv(ws) {
    if (!ws.tvKey) {
      ws.tvKey = crypto.randomBytes(16).toString('hex');
      tvKeys.set(ws.tvKey, ws);
    }
    send(ws, { t: 'tvKey', key: ws.tvKey });
  },
  /** A TV: how many pictures it has had, and now and then how it's doing, which its phone shows. */
  got(ws, msg) {
    const n = Math.floor(Number(msg.n));
    if (!tvs.has(ws) || !(n > ws.got && n <= ws.sent)) return;
    ws.got = n;
    if (!ws.lead || !(msg.fps >= 0)) return;
    const about = { fps: Math.round(msg.fps), size: Math.round(msg.size) || 0, lag: Date.now() - ws.sentAt[n % TV_BEHIND] };
    for (const key of ws.watching) send(tvKeys.get(key), { t: 'tvPace', ...about });
  },
  /** A TV: whether it's showing its phone's picture, or drawing the game itself. */
  video(ws, msg) {
    if (!tvs.has(ws)) return;
    ws.video = !!msg.on;
    ws.missed = [];
  },
  /** A TV: the keys of the phones casting to it. It hears which ones aren't here (yet). */
  watch(ws, msg) {
    leaveRoom(ws);
    ws.watching = (Array.isArray(msg.keys) ? msg.keys : []).slice(0, 8).map(String);
    ws.home = true;
    if (!tvs.has(ws)) { ws.sent = 0; ws.got = 0; ws.sentAt = []; ws.missed = []; }
    tvs.add(ws);
    send(ws, { t: 'watching', missing: ws.watching.filter((k) => !tvKeys.has(k)) });
  },
};

// Players signed in to their Cheetah Moon account fight under its name;
// everyone else picks a name in the lobby.
async function serveMe(auth, req, res) {
  const player = await auth.player(req);
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(player
    ? { signedIn: true, name: cleanName(player.name), version: VERSION }
    : { signedIn: false, loginUrl: auth.loginUrl(), version: VERSION }));
}

/** The leaderboard, for anyone to see. */
async function serveLeaderboard(req, res) {
  // One board for each size of team: ?players=1 (on your own, the default) to 4.
  // ?players=total: everyone's points from all their games, added up.
  const asked = new URL(req.url, 'http://x').searchParams.get('players');
  const players = asked === 'total' ? 'total' : Math.max(1, Math.min(MAX_PLAYERS, Math.floor(Number(asked)) || 1));
  const top = players === 'total' ? await scores.topTotals(20) : await scores.top(20, players);
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ players, scores: top }));
}

/** Where notifications are kept: the scores' bucket, or memory without one. */
function pushFiles({ bucket = process.env.SCORES_BUCKET } = {}) {
  if (!bucket) {
    const files = new Map();
    return { read: async (name) => files.get(name) || null, update: async (name, change) => {
      const next = change(files.get(name) || null);
      if (next !== undefined) files.set(name, next);
      return files.get(name) || null;
    } };
  }
  const gcs = createGcs(bucket);
  return filesIn({ read: async (name) => (await gcs.get(name)) || { data: null, generation: 0 }, write: gcs.put });
}

function createServer({ auth = createAuth(), scores: board = createScores(), saves: store = createSaves(), push: alerts = createPush({ files: pushFiles() }) } = {}) {
  scores = board;
  push = alerts;
  saves = store;
  const server = http.createServer((req, res) => {
    const route = req.url.split('?')[0]; // (not new URL: it throws on some addresses, '//' say)
    if (route === '/api/me') {
      serveMe(auth, req, res).catch(() => res.writeHead(500).end());
      return;
    }
    if (route === '/api/leaderboard') {
      serveLeaderboard(req, res).catch(() => res.writeHead(500).end());
      return;
    }
    if (route === '/api/looking' || route.startsWith('/api/notifications')) {
      push.serve(req, res, route, auth, HOME).then((done) => { if (!done) res.writeHead(404).end(); }).catch(() => res.destroy());
      return;
    }
    serveStatic(req, res);
  });
  let connections = 0;
  const wss = new WebSocketServer({ server, maxPayload: 4096 });

  wss.on('connection', (ws, req) => {
    ws.name = 'Boxer';
    ws.pid = ++connections; // what the others in a room call this phone (public/peer.js)
    ws.account = null;
    ws.room = null;
    ws.screen = null; // the last whole screen they were sent, for a TV
    ws.isAlive = true;
    // The upgrade request carries the login cookie. Messages wait until it's
    // checked, so a fight never starts under the wrong name.
    const ready = auth.player(req).then((player) => {
      if (!player) return;
      ws.account = player;
      ws.name = cleanName(player.name);
    }, () => {});
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', (data) => {
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      const handler = Object.prototype.hasOwnProperty.call(handlers, msg.t) && handlers[msg.t];
      if (handler) ready.then(() => {
        handler(ws, msg);
        if (!PLAYING.has(msg.t)) settleTvs();
        // A guest starting to play: tell the owner (auth.js keeps it to
        // one report per name every few minutes).
        if (!ws.account && !ws.guestReported && ['quick', 'create', 'join', 'bot', 'adventure'].includes(msg.t)) {
          ws.guestReported = true;
          auth.guestSeen(ws.name);
        }
      }).catch((err) => console.error(`Message '${msg.t}':`, err.message)); // one bad message mustn't stop everyone's game
    });
    // A broken or oversized message: ws closes the connection ('close' follows).
    ws.on('error', (err) => console.error('Connection:', err.message));
    ws.on('close', () => ready.then(() => {
      tvs.delete(ws);
      tvKeys.delete(ws.tvKey);
      leaveRoom(ws);
      settleTvs();
    }));
  });

  // Drop connections that stop answering heartbeats.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, 15000);
  wss.on('close', () => clearInterval(heartbeat));
  server.on('close', () => {
    clearInterval(heartbeat);
    for (const room of rooms.values()) stopLoop(room);
    rooms.clear();
    tvs.clear();
    tvKeys.clear();
    quickQueue = null;
  });

  return server;
}

if (require.main === module) {
  const alerts = createPush({ files: pushFiles() });
  // Now, not at the first notification, so a problem shows up straight away.
  alerts.loadKeys().catch((err) => console.error(`push: no keys: ${err.message}`));
  createServer({ push: alerts }).listen(PORT, () => {
    console.log(`The Boxer is up on http://localhost:${PORT} (leaderboard: ${scores.where})`);
  });
}

// rooms: for the tests, to reach into a game.
module.exports = { createServer, rooms };
