'use strict';

// The adventure leaderboard: the best scores anyone has made, for everyone
// to see. Scores come from the server's own game (the client never says
// what it scored), once a game ends.
//
// Where they're kept:
//   - SCORES_BUCKET set: a JSON file (SCORES_OBJECT, default
//     "adventure-leaderboard.json") in that Google Cloud Storage bucket, so
//     every server (Cloud Run may run several, and replaces them on every
//     deploy) shares one board that lasts. The server's own service account
//     needs to be able to read and write objects in the bucket; it signs in
//     with Cloud Run's metadata server (no keys, no dependencies). Writes use
//     the object's generation, so two servers saving at once can't lose a
//     score: the loser reads again and retries.
//   - Otherwise: a JSON file on disk (SCORES_FILE, default in the system's
//     temp folder). Fine on your own machine; on Cloud Run it's lost when the
//     server is replaced.
//
//   const scores = createScores();
//   await scores.top(10, players)             // [{ name, score, players, with, ... }]
//   await scores.add([{ name: 'Ann', score, players: 2, with: ['Bob'] }, ...])
//                                             // -> { ranks, top, lost } (rank 0 = didn't make it)
//
// An entry can also say whose it is (`account`, a signed-in player's id), so
// they can be told when they lose a top place. It's never given out by `top`.
//
// Beside the boards, every player's total: all the points they've ever gained,
// however each game ended. It's kept the same way, in a file of its own
// ("adventure-leaderboard-totals.json").
//
//   await scores.topTotals(10)                // [{ name, score }]
//   await scores.gain([{ name: 'Ann', account: 'id or nothing', points: 300 }])

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createGcs } = require('./gcs.js');

const KEEP = 100; // how many scores each board holds (one board per size of team)
const TELL = 3; // losing one of the top places on a board is worth a notification
const CACHE_MS = 15 * 1000; // how long a read from the bucket is trusted

/** Best first; equal scores, whoever got there first. */
function sortScores(list) {
  return list.sort((a, b) => b.score - a.score || String(a.at).localeCompare(String(b.at)));
}

/**
 * Tidies an entry: one player's own score, and what the board shows with it.
 * `players` is how many played (which board it's on); `with`, who else.
 */
function cleanEntry(e) {
  const players = Math.max(1, Math.min(4, Math.floor(Number(e.players) || 1)));
  return {
    name: String(e.name || 'Boxer').slice(0, 16),
    score: Math.max(0, Math.floor(Number(e.score) || 0)),
    players,
    ...(players > 1 ? { with: (Array.isArray(e.with) ? e.with : []).slice(0, players - 1).map((n) => String(n || 'Boxer').slice(0, 16)) } : {}),
    level: Math.max(1, Math.floor(Number(e.level) || 1)), // the level they got to
    from: Math.max(1, Math.floor(Number(e.from) || 1)), // the level they started on
    won: !!e.won,
    ...(e.account ? { account: String(e.account) } : {}), // never sent to a page: see shown()
    at: e.at || new Date().toISOString(),
  };
}

/** How many played: which board a score is on. (Early entries say it with a team list.) */
const boardOf = (e) => (typeof e.players === 'number' ? e.players : Array.isArray(e.team) ? e.team.length : 1) || 1;
/** Early boards had a few team scores (a team's total): the boards are players' own scores now. */
const teamScore = (e) => typeof e.players !== 'number' && Array.isArray(e.team) && e.team.length > 1;

/**
 * Puts entries on their boards (each board keeps its best KEEP); says where
 * each came on its board (1 = top, 0 = not on it).
 */
function insert(list, entries) {
  let next = list.filter((e) => !teamScore(e));
  for (const entry of entries) {
    const board = boardOf(entry);
    const mine = sortScores([...next.filter((e) => boardOf(e) === board), entry]).slice(0, KEEP);
    next = [...next.filter((e) => boardOf(e) !== board), ...mine];
  }
  next = sortScores(next);
  const ranks = entries.map((entry) => next.filter((e) => boardOf(e) === boardOf(entry)).indexOf(entry) + 1);
  return { list: next, ranks };
}

/** An entry as anyone may see it: not whose account it is. */
const shown = ({ account, ...e }) => e;

/**
 * Each signed-in player's best place on one board, and how many players are
 * ahead of it: { account: { place, ahead } }. The two differ because a player
 * can be on a board more than once.
 */
function places(list, board) {
  const best = {};
  const players = new Set();
  list.filter((e) => !teamScore(e) && boardOf(e) === board).forEach((e, k) => {
    if (e.account && !(e.account in best)) best[e.account] = { place: k + 1, ahead: players.size };
    // Guests go by name; everyone who didn't type one is somebody different.
    players.add(e.account || (e.name.toLowerCase() === NO_NAME ? `guest ${k}` : `guest ${e.name}`));
  });
  return best;
}

/** The name everyone who doesn't type one gets: not one player, so it has no total. */
const NO_NAME = 'boxer';

/** Whose total it is: a signed-in player's account, or a guest's name (null: neither). */
function totalKey({ account, name }) {
  if (account) return `acct:${account}`;
  const key = String(name || '').trim().toLowerCase();
  return key && key !== NO_NAME ? `name:${key}` : null;
}

/**
 * Adds points to the totals, { key: { name, score } }. An account's first
 * points take over the total under its name, from before they signed in.
 */
function addPoints(totals, gains) {
  const next = { ...totals };
  for (const g of gains) {
    const key = totalKey(g);
    const points = Math.floor(Number(g.points) || 0);
    if (!key || points <= 0) continue;
    const guest = totalKey({ name: g.name });
    let had = next[key];
    if (!had && guest && next[guest]) {
      had = next[guest];
      delete next[guest];
    }
    next[key] = { name: String(g.name || 'Boxer').slice(0, 16), score: (had ? had.score : 0) + points };
  }
  return next;
}

/** Where totals start: the games still on the boards from before totals were kept. */
const totalsFrom = (list) => addPoints({}, list.filter((e) => !teamScore(e)).map((e) => ({ name: e.name, points: e.score })));

// A store keeps one JSON value. `read()` gives it (null: nothing saved yet);
// `update(change)` saves what `change(value)` makes of it, and returns that.

function fileStore(file) {
  let value = null;
  try { value = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* nothing yet */ }
  let saving = Promise.resolve();
  return {
    async read() { return value; },
    async update(change) {
      value = change(value);
      // One write at a time, to a temporary file and then into place.
      saving = saving.then(async () => {
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        await fs.promises.writeFile(tmp, JSON.stringify(value));
        await fs.promises.rename(tmp, file);
      }).catch((err) => console.error('Could not save the leaderboard:', err.message));
      await saving;
      return value;
    },
  };
}

function bucketStore(gcs, object) {
  let cache = null; // { value, at }

  async function load() {
    const got = await gcs.get(object);
    return got ? { value: got.data, generation: got.generation } : { value: null, generation: 0 };
  }

  return {
    async read() {
      if (!cache || Date.now() - cache.at > CACHE_MS) cache = { value: (await load()).value, at: Date.now() };
      return cache.value;
    },
    async update(change) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const now = await load();
        const value = change(now.value);
        if (await gcs.put(object, value, now.generation)) {
          cache = { value, at: Date.now() };
          return value;
        }
        // Someone else saved first: read theirs and try again.
      }
      throw new Error('saving the board: too busy');
    },
  };
}

const asList = (value) => (Array.isArray(value) ? sortScores(value) : []);
/** The totals live beside the board: "board.json" has "board-totals.json". */
const totalsName = (name) => `${name.replace(/\.json$/, '')}-totals.json`;

function createScores({
  bucket = process.env.SCORES_BUCKET,
  object = process.env.SCORES_OBJECT || 'adventure-leaderboard.json',
  file = process.env.SCORES_FILE || path.join(os.tmpdir(), 'the-boxer-leaderboard.json'),
  fetchImpl = globalThis.fetch,
} = {}) {
  const gcs = bucket ? createGcs(bucket, fetchImpl) : null;
  const store = gcs ? bucketStore(gcs, object) : fileStore(file);
  const totals = gcs ? bucketStore(gcs, totalsName(object)) : fileStore(totalsName(file));
  return {
    where: bucket ? `gs://${bucket}/${object}` : file,
    /** The best n on the board for games of `players` players (1: on your own). */
    async top(n = 10, players = 1) {
      return asList(await store.read()).filter((e) => !teamScore(e) && boardOf(e) === players).slice(0, n).map(shown);
    },
    /**
     * Saves a game's scores: one entry per player (all on the same board).
     * Nothing scored, nothing saved. Says where each came, that board's top n,
     * and who else lost a top place to them: [{ account, place }], the place they had.
     */
    async add(raw, n = 10) {
      const entries = (Array.isArray(raw) ? raw : [raw]).map(cleanEntry);
      const board = entries.length ? boardOf(entries[0]) : 1;
      const scoring = entries.filter((e) => e.score > 0);
      let saved = [];
      let lost = [];
      if (scoring.length) {
        await store.update((value) => {
          const out = insert(asList(value), scoring);
          saved = out.ranks;
          const before = places(asList(value), board);
          const after = places(out.list, board);
          lost = Object.entries(before)
            .filter(([account, was]) => was.place <= TELL && !(after[account] && after[account].ahead <= was.ahead)
              && !entries.some((e) => e.account === account))
            .map(([account, was]) => ({ account, place: was.place }));
          return out.list;
        });
      }
      const ranks = entries.map((e) => { const k = scoring.indexOf(e); return k >= 0 ? saved[k] : 0; });
      return { ranks, top: await this.top(n, board), lost };
    },
    /** The n players with the most points from all their games: [{ name, score }]. */
    async topTotals(n = 10) {
      const all = (await totals.read()) || totalsFrom(asList(await store.read()));
      return Object.values(all).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, n);
    },
    /**
     * Adds what players just gained to their totals: [{ name, account, points }]
     * (`account`: their account's id, if they're signed in). Call it before
     * `add` for the same game: the very first totals are made from the boards,
     * and would count that game twice.
     */
    async gain(gains) {
      if (!gains.some((g) => totalKey(g) && g.points > 0)) return;
      const before = (await totals.read()) ? null : asList(await store.read());
      await totals.update((value) => addPoints(value || totalsFrom(before || []), gains));
    },
  };
}

module.exports = { createScores, sortScores, cleanEntry, boardOf, KEEP };
