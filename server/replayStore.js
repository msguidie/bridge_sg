// ═══════════════════════════════════════════════════════════
// Finished games. Layout in the data store (see storage.js):
//
//   <dir>/<season>/<game id>.json   the full record (replays, rematches)
//   <dir>/<season>/index.json       one line per game: who, roles, result,
//                                   each seat's +/- (standings come from here)
//
// <season> is "preseason", "s1", "s2"… for the season the game started in.
// A finished game is in memory at once (standings, replay list) and written
// in the background: the game file first, then its index line, through the
// single write queue.
// ═══════════════════════════════════════════════════════════

const storage = require('./storage');
const seasons = require('./seasons');
const replayEngine = require('./replayEngine');

const RECORD_CACHE_LIMIT = 200;
const FRAMES_CACHE_LIMIT = 20;
const REMATCH_EXCLUDE_RECENT = 20;

const indexes = new Map(); // season key -> entries, newest first
const unsaved = new Map(); // season key -> Set of game ids not yet in the stored index
const records = new Map(); // LRU: game id -> full record
const framesCache = new Map(); // LRU: game id -> { meta, frames }

function log(message) {
  console.log(`[replay] ${message}`);
}

function lruGet(cache, key) {
  if (!cache.has(key)) return undefined;
  const value = cache.get(key);
  cache.delete(key);
  cache.set(key, value);
  return value;
}

function lruSet(cache, key, value, limit) {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, value);
  while (cache.size > limit) cache.delete(cache.keys().next().value);
}

const REPLAY_ID_RE = /^game-\d+-[a-z0-9]{1,12}$/;

function isValidReplayId(id) {
  return typeof id === 'string' && REPLAY_ID_RE.test(id);
}

function timestampFromId(id) {
  const match = /^game-(\d+)-/.exec(String(id || ''));
  return match ? Number(match[1]) : null;
}

function seasonKeyOf(id) {
  const t = timestampFromId(id);
  return t ? seasons.seasonForTime(t).key : null;
}

function indexPath(key) {
  return storage.get().path(`${key}/index.json`);
}

function gamePath(key, id) {
  if (!isValidReplayId(id)) throw new Error(`invalid replay id: ${JSON.stringify(id)}`);
  return storage.get().path(`${key}/${id}.json`);
}

function indexEntryFor(json) {
  const result = json.result || {};
  const entry = {
    id: json.id,
    t: json.t ?? null,
    e: json.e ?? null,
    players: (json.players || []).map(p => p.u),
    roles: result.roles ?? null,
    contract: result.contract ?? null,
    calledCard: result.calledCard ?? null,
    winnerSide: result.winnerSide ?? null,
    reason: result.reason ?? null,
    winners: result.winners ?? [],
    deltas: result.ratingChanges ?? null,
    lordTricks: result.lordTricks ?? 0,
    rebelTricks: result.rebelTricks ?? 0,
    turns: Array.isArray(json.actions) ? json.actions.length : 0,
    mult: json.mult === 2 ? 2 : 1,
  };
  if (json.rematchOf) entry.rematchOf = json.rematchOf;
  if (Array.isArray(json.anon) && json.anon.some(Boolean)) entry.anon = json.anon;
  return entry;
}

function newestFirst(a, b) {
  return (Number(b.t) || 0) - (Number(a.t) || 0) || String(b.id).localeCompare(String(a.id));
}

function cleanEntries(list) {
  return (Array.isArray(list) ? list : []).filter(e => e && isValidReplayId(e.id) && Array.isArray(e.players));
}

function unsavedSet(key) {
  let set = unsaved.get(key);
  if (!set) {
    set = new Set();
    unsaved.set(key, set);
  }
  return set;
}

// The stored index wins (hand edits on GitHub stick), plus games that are
// still waiting in the write queue.
function adoptStoredIndex(key, storedGames) {
  const pending = unsavedSet(key);
  const stored = cleanEntries(storedGames);
  const storedIds = new Set(stored.map(e => e.id));
  const waiting = (indexes.get(key) || []).filter(e => pending.has(e.id) && !storedIds.has(e.id));
  indexes.set(key, [...waiting, ...stored].sort(newestFirst));
}

async function loadSeason(key) {
  const file = await storage.get().read(indexPath(key));
  adoptStoredIndex(key, file && file.json && file.json.games);
}

// Reads every season's index up to the current one. Throws if one cannot be read.
async function load(now = Date.now()) {
  const last = seasons.seasonNumberAt(now);
  const keys = [];
  for (let n = 0; n <= last; n++) keys.push(seasons.seasonKey(n));
  await Promise.all(keys.map(loadSeason));
  log(`loaded ${keys.length} season index(es), ${allEntries().length} games`);
}

function writeGame(key, record, entry) {
  const store = storage.get();
  return store.enqueue(
    `game ${record.id}`,
    async () => {
      await store.createFile(gamePath(key, record.id), record, `game: ${record.id}`);
      const res = await store.updateJson(
        indexPath(key),
        current => {
          const games = cleanEntries(current && current.games).filter(g => g.id !== entry.id);
          return { v: 2, season: key, games: [entry, ...games].sort(newestFirst) };
        },
        `index: ${record.id}`,
      );
      unsavedSet(key).delete(record.id);
      if (res && res.json) adoptStoredIndex(key, res.json.games);
      log(`stored ${key}/${record.id}`);
    },
    { park: true },
  );
}

function add(record) {
  if (!record || !isValidReplayId(record.id)) return null;
  const key = seasons.seasonForTime(Number(record.t) || Date.now()).key;
  const entry = indexEntryFor(record);
  unsavedSet(key).add(record.id);
  const list = (indexes.get(key) || []).filter(e => e.id !== record.id);
  indexes.set(key, [entry, ...list].sort(newestFirst));
  lruSet(records, record.id, record, RECORD_CACHE_LIMIT);
  framesCache.delete(record.id);
  log(`recorded ${record.id} (${record.actions.length} actions) in ${key}`);
  writeGame(key, record, entry).catch(err => log(`could not store ${record.id} yet: ${err.message || err}`));
  return entry;
}

function entries(key) {
  return indexes.get(key) || [];
}

function allEntries() {
  return [...indexes.values()].flat().sort(newestFirst);
}

function findEntry(id) {
  const key = seasonKeyOf(id);
  const inSeason = key ? entries(key).find(e => e.id === id) : null;
  return inSeason || allEntries().find(e => e.id === id) || null;
}

async function listGames(options = {}) {
  const limit = Math.min(Math.max(Number(options.limit) || 50, 1), 200);
  const offset = Math.max(Number(options.offset) || 0, 0);
  const games = allEntries();
  return { games: games.slice(offset, offset + limit), total: games.length, source: storage.get().backend.kind };
}

async function getReplay(id) {
  if (!isValidReplayId(id)) return null;
  const cached = lruGet(records, id);
  if (cached) return cached;
  const key = seasonKeyOf(id);
  if (!key) return null;
  const file = await storage.get().read(gamePath(key, id));
  if (!file || !file.json) return null;
  lruSet(records, id, file.json, RECORD_CACHE_LIMIT);
  return file.json;
}

async function getFrames(id) {
  if (!isValidReplayId(id)) return null;
  const cached = lruGet(framesCache, id);
  if (cached) return cached;
  const json = await getReplay(id);
  if (!json) return null;
  const reconstructed = replayEngine.reconstruct(json);
  lruSet(framesCache, id, reconstructed, FRAMES_CACHE_LIMIT);
  return reconstructed;
}

// ── Historical rematch pool ──
// Every original deal (rematches only repeat one) is equally likely, except
// the deals of the 20 most recent games, which people may still remember.
function rematchPool() {
  const all = allEntries();
  const recent = new Set(all.slice(0, REMATCH_EXCLUDE_RECENT).map(e => e.rematchOf || e.id));
  return all.filter(e => !e.rematchOf && !recent.has(e.id));
}

function rematchPoolSize() {
  return rematchPool().length;
}

// Resolves { entry, record } for a random deal, or null when there is none.
// Skips games whose file cannot be read.
async function pickRematchSource(random = Math.random) {
  const pool = rematchPool();
  for (let tries = 0; tries < 3 && pool.length > 0; tries++) {
    const [entry] = pool.splice(Math.floor(random() * pool.length), 1);
    try {
      const record = await getReplay(entry.id);
      if (record && record.setup && Array.isArray(record.setup.hands) && record.setup.hands.length === 4) {
        return { entry, record };
      }
      log(`rematch source ${entry.id} has no usable deal`);
    } catch (err) {
      log(`rematch source ${entry.id} could not be read: ${err.message || err}`);
    }
  }
  return null;
}

function status() {
  return { ...storage.get().status(), games: allEntries().length };
}

function flush(timeoutMs) {
  return storage.get().flush(timeoutMs);
}

function reset() {
  indexes.clear();
  unsaved.clear();
  records.clear();
  framesCache.clear();
}

module.exports = {
  load,
  loadSeason,
  add,
  entries,
  allEntries,
  findEntry,
  listGames,
  getReplay,
  getFrames,
  rematchPool,
  rematchPoolSize,
  pickRematchSource,
  status,
  flush,
  reset,
  indexEntryFor,
  timestampFromId,
  seasonKeyOf,
  isValidReplayId,
  REMATCH_EXCLUDE_RECENT,
};
