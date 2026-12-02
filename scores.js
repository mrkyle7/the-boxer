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
//                                             // -> { ranks, top } (rank 0 = didn't make it)

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createGcs } = require('./gcs.js');

const KEEP = 100; // how many scores each board holds (one board per size of team)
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

function fileStore(file) {
  let list = [];
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Array.isArray(data)) list = sortScores(data);
  } catch { /* no board yet */ }
  let saving = Promise.resolve();
  return {
    async read() { return list; },
    async add(entries) {
      const out = insert(list, entries);
      list = out.list;
      // One write at a time, to a temporary file and then into place.
      saving = saving.then(async () => {
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        await fs.promises.writeFile(tmp, JSON.stringify(list));
        await fs.promises.rename(tmp, file);
      }).catch((err) => console.error('Could not save the leaderboard:', err.message));
      await saving;
      return out.ranks;
    },
  };
}

function bucketStore(bucket, object, fetchImpl) {
  const gcs = createGcs(bucket, fetchImpl);
  let cache = null; // { list, at }

  async function load() {
    const got = await gcs.get(object);
    if (!got) return { list: [], generation: 0 };
    return { list: Array.isArray(got.data) ? sortScores(got.data) : [], generation: got.generation };
  }

  return {
    async read() {
      if (!cache || Date.now() - cache.at > CACHE_MS) cache = { list: (await load()).list, at: Date.now() };
      return cache.list;
    },
    async add(entries) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const now = await load();
        const out = insert(now.list, entries);
        if (await gcs.put(object, out.list, now.generation)) {
          cache = { list: out.list, at: Date.now() };
          return out.ranks;
        }
        // Someone else saved first: read theirs and try again.
      }
      throw new Error('saving the board: too busy');
    },
  };
}

function createScores({
  bucket = process.env.SCORES_BUCKET,
  object = process.env.SCORES_OBJECT || 'adventure-leaderboard.json',
  file = process.env.SCORES_FILE || path.join(os.tmpdir(), 'the-boxer-leaderboard.json'),
  fetchImpl = globalThis.fetch,
} = {}) {
  const store = bucket ? bucketStore(bucket, object, fetchImpl) : fileStore(file);
  return {
    where: bucket ? `gs://${bucket}/${object}` : file,
    /** The best n on the board for games of `players` players (1: on your own). */
    async top(n = 10, players = 1) {
      return (await store.read()).filter((e) => !teamScore(e) && boardOf(e) === players).slice(0, n);
    },
    /**
     * Saves a game's scores: one entry per player (all on the same board).
     * Nothing scored, nothing saved. Says where each came, and that board's top n.
     */
    async add(raw, n = 10) {
      const entries = (Array.isArray(raw) ? raw : [raw]).map(cleanEntry);
      const board = entries.length ? boardOf(entries[0]) : 1;
      const scoring = entries.filter((e) => e.score > 0);
      const saved = scoring.length ? await store.add(scoring) : [];
      const ranks = entries.map((e) => { const k = scoring.indexOf(e); return k >= 0 ? saved[k] : 0; });
      return { ranks, top: await this.top(n, board) };
    },
  };
}

module.exports = { createScores, sortScores, cleanEntry, boardOf, KEEP };
