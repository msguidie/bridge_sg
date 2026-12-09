// ═══════════════════════════════════════════════════════════
// Accounts: just a name and an avatar, kept in <dir>/players.json of the data
// store. Scores are not stored here; they are computed from the season
// indexes (seasons.js), so an account can never disagree with the games.
//
// The stored file is the source of truth. It is read again before every
// change and whenever the account list is older than REFRESH_MS, so an
// account deleted by hand on GitHub stays deleted.
// ═══════════════════════════════════════════════════════════

const storage = require('./storage');

const PLAYERS_FILE = 'players.json';
const REFRESH_MS = 30 * 1000;
const NAME_MAX = 16;

const players = new Map(); // username -> { username, avatarSeed, createdAt }
let loadedAt = 0;
let refreshing = null;

function log(message) {
  console.log(`[accounts] ${message}`);
}

function filePath() {
  return storage.get().path(PLAYERS_FILE);
}

function isAccount(value) {
  return !!value && typeof value === 'object' && typeof value.username === 'string' && value.username.length > 0;
}

function normalize(acct) {
  return {
    username: acct.username,
    avatarSeed: Number.isInteger(acct.avatarSeed) ? acct.avatarSeed : 1,
    createdAt: Number(acct.createdAt) || null,
  };
}

function toList(json) {
  return Array.isArray(json && json.players) ? json.players.filter(isAccount).map(normalize) : [];
}

function replaceAll(list) {
  players.clear();
  for (const acct of list) players.set(acct.username, acct);
  loadedAt = Date.now();
}

async function load() {
  const file = await storage.get().read(filePath());
  replaceAll(toList(file && file.json));
  log(`loaded ${players.size} accounts`);
}

// Never throws: on a failed read the current list stays.
async function refreshIfStale() {
  if (Date.now() - loadedAt < REFRESH_MS) return;
  if (!refreshing) {
    refreshing = load()
      .catch(err => log(`refresh failed: ${err.message || err}`))
      .finally(() => {
        refreshing = null;
      });
  }
  await refreshing;
}

function get(username) {
  return typeof username === 'string' ? players.get(username) || null : null;
}

function list() {
  return [...players.values()];
}

// Returns an error message, or null when the name can be used.
function validateName(raw) {
  if (typeof raw !== 'string') return 'Username is required';
  const name = raw.trim();
  if (!name) return 'Username is required';
  if (name.length > NAME_MAX) return `Username must be at most ${NAME_MAX} characters`;
  if (/^p\s*\d+$/i.test(name)) return 'P1, P2… are reserved for anonymous games';
  return null;
}

function sameName(a, b) {
  return a.toLocaleLowerCase() === b.toLocaleLowerCase();
}

// Resolves the new account, or null if the name is taken (any letter case).
// Rejects when the store could not be written after a few tries.
async function create(rawName) {
  const name = String(rawName).trim();
  const acct = { username: name, avatarSeed: Math.floor(Math.random() * 100000), createdAt: Date.now() };
  let taken = false;
  const store = storage.get();
  const res = await store.enqueue(
    `account ${name}`,
    () =>
      store.updateJson(
        filePath(),
        current => {
          const existing = toList(current);
          if (existing.some(p => sameName(p.username, name))) {
            taken = true;
            return null;
          }
          return { v: 2, players: [...existing, acct].sort((a, b) => a.createdAt - b.createdAt) };
        },
        `players: add ${name}`,
      ),
    { attempts: 3 },
  );
  replaceAll(toList(res && res.json));
  return taken ? null : acct;
}

function reset() {
  players.clear();
  loadedAt = 0;
  refreshing = null;
}

module.exports = {
  load,
  refreshIfStale,
  get,
  list,
  create,
  validateName,
  reset,
  PLAYERS_FILE,
};
