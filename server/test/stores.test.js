const test = require('node:test');
const assert = require('node:assert/strict');
const storage = require('../storage');
const replayStore = require('../replayStore');
const replayRecorder = require('../replayRecorder');
const replayEngine = require('../replayEngine');
const accountStore = require('../accountStore');
const seasons = require('../seasons');
const {
  createInitialGameState,
  clientViewForPlayer,
  processAction,
  resolvePendingTrick,
  processResign,
} = require('../gameLogic');

const PLAYERS = ['Ann', 'Ben', 'Cat', 'Dan'].map((username, i) => ({ username, avatarSeed: i + 1 }));
const FAST = { retryDelaysMs: [5, 5, 5], parkedRetryMs: 30 };

function fresh() {
  const store = storage.configure({ memory: true, ...FAST });
  replayStore.reset();
  accountStore.reset();
  return store;
}

// Plays a whole game the way the server does (records every step, collects
// tricks with 'W'), with random legal moves. Returns the room.
function playGame(t, opts = {}) {
  const state = createInitialGameState(PLAYERS, { firstPlayerIndex: opts.first ?? 0 });
  if (opts.hands) state.players.forEach((p, i) => (p.hand = opts.hands[i]));
  const room = { id: `game-${t}-${Math.random().toString(36).slice(2, 6)}`, createdAt: t, state, mult: opts.mult || 1, rematchOf: opts.rematchOf, anon: opts.anon };
  replayRecorder.begin(room);
  const act = (seat, action) => {
    const res = processAction(state, seat, action);
    assert.ok(res.ok, res.error);
    replayRecorder.onActionResult(room, res.result);
    return res;
  };
  act(state.currentPlayerIndex, { type: 'BID', level: 1, strain: 4 });
  for (let i = 0; i < 3; i++) act(state.currentPlayerIndex, { type: 'PASS' });
  const lord = state.declarerIndex;
  const called = state.players[(lord + 1) % 4].hand[0];
  act(lord, { type: 'CALL_CARD', suit: called.suit, rank: called.rank });
  let plays = 0;
  while (state.phase === 'PLAYING') {
    if (opts.resignAfterPlays !== undefined && plays === opts.resignAfterPlays) break;
    const seat = state.currentPlayerIndex;
    const legal = clientViewForPlayer(state, seat).legalCardIds;
    const res = act(seat, { type: 'PLAY_CARD', cardId: legal[Math.floor(Math.random() * legal.length)] });
    plays++;
    if (res.trickComplete && opts.resignAfterPlays !== plays) {
      const done = resolvePendingTrick(state);
      replayRecorder.onTrickResolved(room, done.winnerIndex);
    }
  }
  if (state.phase !== 'GAME_OVER') {
    processResign(state, 1, 'FORFEIT');
    replayRecorder.onResign(room, 1);
  }
  const mult = room.mult || 1;
  state.gameResult.ratingChanges = state.gameResult.ratingChanges.map(d => d * mult);
  replayRecorder.finish(room);
  return room;
}

test('a finished game counts at once and is stored as game file + index line in its season', async () => {
  const store = fresh();
  const t = seasons.seasonInfo(1).start + 1000;
  const room = playGame(t);
  assert.equal(replayStore.entries('s1').length, 1);
  await store.flush(2000);
  const files = store.backend.files;
  assert.ok(files.has(`replays/s1/${room.id}.json`));
  const index = JSON.parse(files.get('replays/s1/index.json'));
  assert.equal(index.games.length, 1);
  assert.equal(index.games[0].id, room.id);
  assert.equal(index.games[0].deltas.reduce((a, b) => a + Math.abs(b), 0), 4);
  // Reload from storage: same standings.
  replayStore.reset();
  await replayStore.load(t + 1000);
  assert.equal(replayStore.entries('s1').length, 1);
  const frames = await replayStore.getFrames(room.id);
  assert.equal(frames.frames.at(-1).state.phase, 'GAME_OVER');
});

test('v2 replays collect tricks when the table did; a resign during the pause awards nothing', async () => {
  fresh();
  const room = playGame(seasons.seasonInfo(1).start + 5000, { resignAfterPlays: 4 });
  const { frames } = replayEngine.reconstruct(room.recording);
  const last = frames.at(-1).state;
  assert.equal(last.phase, 'GAME_OVER');
  assert.equal(last.players.reduce((s, p) => s + p.tricksWon, 0), 0, 'the pending trick was never collected');
  assert.deepEqual(last.gameResult, room.state.gameResult);
  // A full game replays to exactly the live result.
  const full = playGame(seasons.seasonInfo(1).start + 6000);
  const end = replayEngine.reconstruct(full.recording).frames.at(-1).state;
  assert.deepEqual(end.players.map(p => p.tricksWon), full.state.players.map(p => p.tricksWon));
  assert.deepEqual(end.gameResult.ratingChanges, full.state.gameResult.ratingChanges);
});

test('a rematch records x2 and its replay shows +/-2', () => {
  fresh();
  const room = playGame(seasons.seasonInfo(1).start + 7000, { mult: 2, rematchOf: 'game-1-src0' });
  const entry = replayStore.entries('s1')[0];
  assert.equal(entry.mult, 2);
  assert.equal(entry.rematchOf, 'game-1-src0');
  assert.ok(entry.deltas.every(d => Math.abs(d) === 2));
  const { frames, meta } = replayEngine.reconstruct(room.recording);
  assert.equal(meta.mult, 2);
  assert.deepEqual(frames.at(-1).state.gameResult.ratingChanges, entry.deltas);
});

test('a game index line deleted by hand on GitHub stays deleted', async () => {
  const store = fresh();
  const t = seasons.seasonInfo(1).start;
  const a = playGame(t + 1000);
  const b = playGame(t + 2000);
  await store.flush(2000);
  const path = 'replays/s1/index.json';
  const index = JSON.parse(store.backend.files.get(path));
  index.games = index.games.filter(g => g.id !== a.id);
  store.backend.files.set(path, JSON.stringify(index));
  playGame(t + 3000); // the next write reads the edited file
  await store.flush(2000);
  const ids = replayStore.entries('s1').map(e => e.id);
  assert.ok(!ids.includes(a.id));
  assert.ok(ids.includes(b.id));
  assert.equal(ids.length, 2);
});

test('rematch pool: original deals only, minus the 20 most recent games', async () => {
  fresh();
  const t0 = seasons.seasonInfo(1).start;
  const rooms = [];
  for (let i = 0; i < 25; i++) rooms.push(playGame(t0 + i * 1000));
  assert.equal(replayStore.rematchPoolSize(), 5);
  const poolIds = new Set(replayStore.rematchPool().map(e => e.id));
  assert.deepEqual(poolIds, new Set(rooms.slice(0, 5).map(r => r.id)));
  // A rematch of game 0 played now: game 0's deal is "recent" again and the rematch itself never enters.
  playGame(t0 + 100000, { mult: 2, rematchOf: rooms[0].id, hands: rooms[0].state.players.map(() => undefined) && undefined });
  const after = new Set(replayStore.rematchPool().map(e => e.id));
  assert.ok(!after.has(rooms[0].id));
  assert.ok(![...after].some(id => replayStore.findEntry(id).rematchOf));
  const picked = await replayStore.pickRematchSource(() => 0);
  assert.ok(picked && picked.record.setup.hands.length === 4);
  assert.ok(after.has(picked.entry.id));
});

test('accounts: names only, case-insensitive unique, hand deletions on GitHub stick', async () => {
  const store = fresh();
  await accountStore.load();
  assert.ok(await accountStore.create('Zed'));
  assert.equal(await accountStore.create('zed'), null);
  assert.ok(await accountStore.create('Amy'));
  assert.equal(accountStore.validateName('P3'), 'P1, P2… are reserved for anonymous games');
  assert.equal(accountStore.validateName('   '), 'Username is required');
  // Delete Zed by hand, then create someone else: Zed must not come back.
  const path = 'replays/players.json';
  const file = JSON.parse(store.backend.files.get(path));
  file.players = file.players.filter(p => p.username !== 'Zed');
  store.backend.files.set(path, JSON.stringify(file));
  assert.ok(await accountStore.create('Bob'));
  assert.deepEqual(accountStore.list().map(a => a.username).sort(), ['Amy', 'Bob']);
  assert.deepEqual(JSON.parse(store.backend.files.get(path)).players.map(p => p.username).sort(), ['Amy', 'Bob']);
});
