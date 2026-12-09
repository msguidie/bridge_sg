const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const {
  createInitialGameState,
  clientViewForPlayer,
  processAction,
  resolvePendingTrick,
  processResign,
  calculateRatingChanges,
  cardFromId,
  sortHand,
} = require('./gameLogic');
const replayRecorder = require('./replayRecorder');
const replayStore = require('./replayStore');
const replayEngine = require('./replayEngine');
const accountStore = require('./accountStore');
const seasons = require('./seasons');
const storage = require('./storage');

const app = express();
app.use(cors());
app.use(express.json());

// ── Health & Status endpoints ──
app.get('/health', (_req, res) => {
  res.json({ status: 'healthy', timestamp: Date.now(), uptime: process.uptime() });
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  pingTimeout: 30000,
  pingInterval: 10000,
  transports: ['websocket', 'polling'],
  allowUpgrades: true,
  connectTimeout: 45000,
});

// A seat that stays disconnected this long forfeits (as a timeout).
const DISCONNECT_GRACE_MS = Number(process.env.DISCONNECT_GRACE_MS) || 2 * 60 * 1000;

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function replaySafe(fn) {
  try {
    return fn();
  } catch (err) {
    console.error('[replay] hook failed:', err?.message || err);
    return null;
  }
}

// ═══════════════════════════════════════════════════════════
// Data: accounts (names only) and finished games, loaded once at start.
// Scores are computed from the games (seasons.js); see storage.js for where
// everything is kept.
// ═══════════════════════════════════════════════════════════

let dataLoaded = false;
const LOADING_ERROR = 'Server is still loading data. Try again in a moment.';

const dataReady = (async () => {
  for (let attempt = 1; ; attempt++) {
    try {
      await Promise.all([accountStore.load(), replayStore.load()]);
      dataLoaded = true;
      broadcastLobby();
      return;
    } catch (err) {
      console.error(`[data] load attempt ${attempt} failed: ${err?.message || err}`);
      await sleep(Math.min(30000, 1000 * attempt));
    }
  }
})();

function awaitData(timeoutMs = 15000) {
  if (dataLoaded) return Promise.resolve(true);
  return Promise.race([dataReady.then(() => true), sleep(timeoutMs).then(() => false)]);
}

// Accounts deleted by hand keep their games; give them a stable avatar.
function avatarFor(username) {
  const acct = accountStore.get(username);
  if (acct) return acct.avatarSeed;
  let h = 7;
  for (const ch of String(username)) h = (h * 31 + ch.codePointAt(0)) % 100000;
  return h;
}

function seasonSummary(row) {
  return row
    ? { net: row.net, games: row.games, wins: row.wins, rank: row.rank }
    : { net: 0, games: 0, wins: 0, rank: null };
}

function currentStandings(now = Date.now()) {
  const info = seasons.seasonForTime(now);
  return { info, rows: seasons.computeStandings(replayStore.entries(info.key)) };
}

function publicAccount(acct, row) {
  return {
    username: acct.username,
    avatarSeed: acct.avatarSeed,
    createdAt: acct.createdAt,
    season: seasonSummary(row),
  };
}

function accountWithSeason(acct) {
  const { rows } = currentStandings();
  return publicAccount(acct, rows.find(r => r.username === acct.username));
}

// ═══════════════════════════════════════════════════════════
// Accounts API
// ═══════════════════════════════════════════════════════════

app.get('/api/accounts', async (_req, res) => {
  if (!(await awaitData())) return res.status(503).json({ error: LOADING_ERROR });
  await accountStore.refreshIfStale();
  const { rows } = currentStandings();
  const byName = new Map(rows.map(r => [r.username, r]));
  const list = accountStore.list().map(a => publicAccount(a, byName.get(a.username)));
  list.sort(
    (a, b) =>
      (a.season.rank ?? Infinity) - (b.season.rank ?? Infinity) || a.username.localeCompare(b.username),
  );
  res.json(list);
});

app.post('/api/accounts', async (req, res) => {
  if (!(await awaitData())) return res.status(503).json({ error: LOADING_ERROR });
  const error = accountStore.validateName(req.body?.username);
  if (error) return res.status(400).json({ error });
  try {
    const acct = await accountStore.create(req.body.username);
    if (!acct) return res.status(409).json({ error: 'Account already exists' });
    res.status(201).json(publicAccount(acct, null));
  } catch (err) {
    console.error('[accounts] create failed:', err?.message || err);
    res.status(503).json({ error: 'Could not save the account. Try again.' });
  }
});

// ═══════════════════════════════════════════════════════════
// Seasons API: standings, awards, championship points, 3-day trend
// ═══════════════════════════════════════════════════════════

function seasonData(n, now) {
  const info = seasons.seasonInfo(n);
  const games = replayStore.entries(info.key);
  const rows = seasons.computeStandings(games);
  return { info, games, rows, awards: seasons.computeAwards(rows), completed: now >= info.end };
}

// Championship points of every finished season up to S<lastN>.
function totalsUpTo(lastN, now) {
  const finished = [];
  for (let n = 1; n <= lastN; n++) {
    const s = seasonData(n, now);
    if (s.completed) finished.push(s);
  }
  return seasons.computeTotals(finished);
}

app.get('/api/seasons', async (_req, res) => {
  if (!(await awaitData())) return res.status(503).json({ error: LOADING_ERROR });
  const now = Date.now();
  const currentN = seasons.seasonNumberAt(now);
  const list = [];
  for (let n = currentN; n >= 0; n--) {
    const s = seasonData(n, now);
    list.push({
      ...s.info,
      completed: s.completed,
      games: s.games.length,
      champions: s.rows.filter(r => r.rank === 1).map(r => r.username),
    });
  }
  const totals = totalsUpTo(currentN, now);
  res.json({
    now,
    current: seasons.seasonKey(currentN),
    seasons: list,
    totals: totals.rows.map(r => ({ ...r, avatarSeed: avatarFor(r.username) })),
  });
});

app.get('/api/seasons/:key', async (req, res) => {
  if (!(await awaitData())) return res.status(503).json({ error: LOADING_ERROR });
  const now = Date.now();
  const n = seasons.parseSeasonKey(req.params.key);
  if (n === null || n > seasons.seasonNumberAt(now)) {
    return res.status(404).json({ error: 'Season not found' });
  }
  const s = seasonData(n, now);
  const points = n > 0 && s.completed ? totalsUpTo(n, now).perSeason.find(p => p.key === s.info.key) || null : null;
  res.json({
    season: { ...s.info, completed: s.completed },
    now,
    games: s.games.length,
    rows: s.rows.map(r => ({ ...r, avatarSeed: avatarFor(r.username) })),
    awards: s.awards,
    points,
    trend: seasons.computeTrend(s.info, s.games, now),
  });
});

// ═══════════════════════════════════════════════════════════
// Replay REST API
// ═══════════════════════════════════════════════════════════

app.get('/api/replays', async (req, res) => {
  try {
    if (!(await awaitData())) return res.status(503).json({ error: LOADING_ERROR });
    res.json(await replayStore.listGames({ limit: req.query.limit, offset: req.query.offset }));
  } catch (err) {
    console.error('[replay] list failed:', err?.message || err);
    res.status(500).json({ error: 'Failed to list replays' });
  }
});

app.get('/api/replays/status', (_req, res) => {
  res.json({ ...replayStore.status(), loaded: dataLoaded });
});

app.get('/api/replays/:id', async (req, res) => {
  if (!replayStore.isValidReplayId(req.params.id)) {
    res.status(404).json({ error: 'Replay not found' });
    return;
  }
  try {
    const data = await replayStore.getFrames(req.params.id);
    if (!data) {
      res.status(404).json({ error: 'Replay not found' });
      return;
    }
    res.json({ id: req.params.id, meta: data.meta, frames: data.frames });
  } catch (err) {
    if (err?.name === 'ReplayCorruptError') {
      res.status(422).json({ error: err.message, actionIndex: err.actionIndex });
      return;
    }
    console.error('[replay] reconstruct failed:', err?.message || err);
    res.status(500).json({ error: 'Failed to reconstruct replay' });
  }
});

app.get('/api/replays/:id/raw', async (req, res) => {
  if (!replayStore.isValidReplayId(req.params.id)) {
    res.status(404).json({ error: 'Replay not found' });
    return;
  }
  try {
    const json = await replayStore.getReplay(req.params.id);
    if (!json) {
      res.status(404).json({ error: 'Replay not found' });
      return;
    }
    res.json(json);
  } catch (err) {
    console.error('[replay] raw fetch failed:', err?.message || err);
    res.status(500).json({ error: 'Failed to read replay' });
  }
});

// ═══════════════════════════════════════════════════════════
// Waiting Room (Lobby) — Strictly 4 players
// Table switches (historical rematch, everyone anonymous) belong to the
// table; changing one cancels everybody's ready. "Anonymous me" is personal.
// ═══════════════════════════════════════════════════════════

const waitingRoom = {
  players: [], // { socketId, username, avatarSeed, ready }
  options: { rematch: false, anonymous: false },
  starting: false, // a rematch deal is being loaded
};
const anonPrefs = new Map(); // username -> wants to play anonymously

function lobbySnapshot() {
  return {
    players: waitingRoom.players.map(p => ({
      username: p.username,
      avatarSeed: p.avatarSeed,
      ready: p.ready,
      anon: !!anonPrefs.get(p.username),
    })),
    options: { ...waitingRoom.options },
    starting: waitingRoom.starting,
    rematchPool: replayStore.rematchPoolSize(),
  };
}

// Everyone gets it: players still on a result or replay screen see who is ready.
function broadcastLobby() {
  io.emit('lobby_update', lobbySnapshot());
}

function removeFromLobby(socketId) {
  const before = waitingRoom.players.length;
  waitingRoom.players = waitingRoom.players.filter(p => p.socketId !== socketId);
  if (waitingRoom.players.length !== before) broadcastLobby();
}

function notifyLobby(message, type = 'warn') {
  for (const p of waitingRoom.players) io.to(p.socketId).emit('notice', { message, type });
}

// ═══════════════════════════════════════════════════════════
// Active Game Rooms
// ═══════════════════════════════════════════════════════════

const gameRooms = new Map();

function findActiveGame(username) {
  for (const [roomId, room] of gameRooms) {
    if (room.state.phase === 'GAME_OVER') continue;
    const seat = room.players.findIndex(p => p.username === username);
    if (seat !== -1) return { roomId, room, seat };
  }
  return null;
}

// Anonymous seats show "P1".."P4" and a blank avatar until the game is over.
function isMasked(room) {
  return !!room.anon && room.state.phase !== 'GAME_OVER';
}

function displayName(room, seat) {
  return (isMasked(room) && room.anon[seat]) || room.players[seat].username;
}

function maskPlayers(room, players) {
  if (!isMasked(room)) return players;
  players.forEach((p, idx) => {
    if (!room.anon[idx]) return;
    p.username = room.anon[idx];
    p.avatarSeed = -1;
  });
  return players;
}

// What the original game of a historical rematch was; only sent once the rematch is over.
function rematchInfo(room) {
  const e = room.rematchSource;
  if (!e) return null;
  return {
    id: e.id,
    t: e.t,
    players: e.players,
    anon: e.anon || null,
    roles: e.roles,
    contract: e.contract,
    calledCard: e.calledCard,
    winnerSide: e.winnerSide,
    reason: e.reason || null,
    lordTricks: e.lordTricks,
    rebelTricks: e.rebelTricks,
    deltas: e.deltas || null,
  };
}

// Game view plus each seat's connection state (kept on the room, not in game state).
function viewFor(room, seat) {
  const view = clientViewForPlayer(room.state, seat);
  view.serverNow = Date.now();
  view.mult = room.mult;
  view.rematch = !!room.rematchOf;
  view.anon = room.anon ? [...room.anon] : null;
  view.players.forEach((p, idx) => {
    const rp = room.players[idx];
    p.connected = !!rp?.connected;
    p.disconnectDeadline =
      rp && !rp.connected && rp.disconnectedAt ? rp.disconnectedAt + DISCONNECT_GRACE_MS : null;
  });
  maskPlayers(room, view.players);
  if (room.state.phase === 'GAME_OVER' && room.rematchSource) view.rematchInfo = rematchInfo(room);
  return view;
}

function emitGameStateToRoom(room, eventName = 'game_state_update', extraPayload = {}) {
  for (let i = 0; i < room.players.length; i++) {
    const p = room.players[i];
    if (!p.socketId) continue;
    io.to(p.socketId).emit(eventName, {
      ...extraPayload,
      roomId: room.id,
      state: viewFor(room, i),
    });
  }
}

function finalizeFinishedGame(room) {
  if (!room || room.ratingsCommitted || room.state.phase !== 'GAME_OVER') return;
  room.ratingsCommitted = true;

  if (room.trickResolveTimer) {
    clearTimeout(room.trickResolveTimer);
    room.trickResolveTimer = null;
  }

  // A historical rematch counts double. The standings are computed from the
  // recorded game (replayStore), so recording it is all the scoring there is.
  const result = room.state.gameResult;
  if (result) {
    const base = Array.isArray(result.ratingChanges) && result.ratingChanges.length
      ? result.ratingChanges
      : calculateRatingChanges(room.state);
    result.ratingChanges = base.map(delta => delta * (room.mult || 1));
  }
  replaySafe(() => replayRecorder.finish(room));
  broadcastLive();
  broadcastLobby(); // the rematch pool grew
}

function forfeitOnTimeout(room, seat) {
  if (room.trickResolveTimer) {
    clearTimeout(room.trickResolveTimer);
    room.trickResolveTimer = null;
  }
  processResign(room.state, seat, 'TIMEOUT');
  replaySafe(() => replayRecorder.onTimeout(room, seat));
  finalizeFinishedGame(room);
  emitGameStateToRoom(room, 'game_state_update', {
    lastAction: { type: 'TIMEOUT', actingPlayer: seat, payload: {} },
  });
  pushLive(room);
}

function scheduleTrickResolve(room) {
  if (room.trickResolveTimer) {
    clearTimeout(room.trickResolveTimer);
    room.trickResolveTimer = null;
  }
  if (!room.state.trickPendingResolve) return;

  const delay = Math.max(100, room.state.trickPendingResolve.resolveAt - Date.now());
  room.trickResolveTimer = setTimeout(() => {
    room.trickResolveTimer = null;
    if (!gameRooms.has(room.id)) return;
    if (!room.state.trickPendingResolve || room.state.phase !== 'PLAYING') return;

    try {
      const res = resolvePendingTrick(room.state);
      if (!res) return;
      replaySafe(() => replayRecorder.onTrickResolved(room, res.winnerIndex));

      if (room.state.phase === 'GAME_OVER') {
        finalizeFinishedGame(room);
      }

      emitGameStateToRoom(room, 'game_state_update', {
        lastAction: {
          type: 'TRICK_RESOLVED',
          actingPlayer: res.winnerIndex,
          payload: { winnerIndex: res.winnerIndex },
        },
      });
      pushLive(room);
    } catch (err) {
      console.error(`[room ${room.id}] trick resolve failed:`, err);
    }
  }, delay);
}

function validDeal(record) {
  const hands = record?.setup?.hands;
  if (!Array.isArray(hands) || hands.length !== 4) return false;
  const seen = new Set();
  for (const hand of hands) {
    if (!Array.isArray(hand) || hand.length !== 13) return false;
    for (const id of hand) {
      if (!cardFromId(id) || seen.has(id)) return false;
      seen.add(id);
    }
  }
  return Number.isInteger(record.first) && record.first >= 0 && record.first < 4;
}

// Seats are always drawn at random. A historical rematch deals the old hands
// seat by seat and the old first bidder opens again.
function startGame(lobbyPlayers, source) {
  const now = Date.now();
  const roomId = `game-${now}-${Math.random().toString(36).slice(2, 6)}`;
  const roomPlayers = shuffle(lobbyPlayers).map((p, idx) => ({
    socketId: p.socketId,
    username: p.username,
    avatarSeed: p.avatarSeed,
    seatIndex: idx,
    connected: true,
    disconnectedAt: null,
  }));

  const gameState = source
    ? createInitialGameState(roomPlayers, { firstPlayerIndex: source.record.first })
    : createInitialGameState(roomPlayers); // the first bidder is drawn at random
  if (source) {
    gameState.players.forEach((p, idx) => {
      p.hand = sortHand(source.record.setup.hands[idx].map(cardFromId));
    });
  }

  // Everyone (table switch) or whoever chose "anonymous me", numbered at random.
  const anonSeats = roomPlayers
    .map((p, idx) => (waitingRoom.options.anonymous || anonPrefs.get(p.username) ? idx : -1))
    .filter(idx => idx !== -1);
  let anon = null;
  if (anonSeats.length > 0) {
    anon = [null, null, null, null];
    shuffle(anonSeats).forEach((seat, k) => {
      anon[seat] = `P${k + 1}`;
    });
  }

  const room = {
    id: roomId,
    players: roomPlayers,
    state: gameState,
    createdAt: now,
    lastPlayerAction: now,
    ratingsCommitted: false,
    trickResolveTimer: null,
    mult: source ? 2 : 1,
    rematchOf: source ? source.entry.id : null,
    rematchSource: source ? source.entry : null,
    anon,
    recording: null,
    liveCount: 0,
  };
  gameRooms.set(roomId, room);
  replaySafe(() => replayRecorder.begin(room));

  for (let i = 0; i < roomPlayers.length; i++) {
    const rp = roomPlayers[i];
    const sock = io.sockets.sockets.get(rp.socketId);
    if (sock) sock.join(roomId);
    io.to(rp.socketId).emit('game_start', {
      roomId,
      seatIndex: i,
      playerIndex: i,
      state: viewFor(room, i),
    });
  }

  broadcastLobby();
  broadcastLive();
  offerNextGame(room);
}

async function checkGameStart() {
  if (waitingRoom.starting) return;
  const ready = [...waitingRoom.players];
  if (ready.length !== 4 || !ready.every(p => p.ready)) return;

  if (!waitingRoom.options.rematch) {
    waitingRoom.players = [];
    startGame(ready, null);
    return;
  }

  waitingRoom.starting = true;
  broadcastLobby();
  let source = null;
  try {
    source = await replayStore.pickRematchSource();
  } catch (err) {
    console.error('[lobby] rematch pick failed:', err?.message || err);
  }
  waitingRoom.starting = false;

  // Someone may have left, cancelled or changed a switch while the deal loaded.
  const now = waitingRoom.players;
  const unchanged =
    now.length === 4 && now.every(p => p.ready) && ready.every(p => now.includes(p)) && waitingRoom.options.rematch;
  if (!unchanged) {
    broadcastLobby();
    return;
  }
  if (!source || !validDeal(source.record)) {
    for (const p of waitingRoom.players) p.ready = false;
    broadcastLobby();
    notifyLobby('No historical deal could be loaded. Ready up again to retry.');
    return;
  }
  waitingRoom.players = [];
  startGame(ready, source);
}

// ═══════════════════════════════════════════════════════════
// Live spectating. Spectators get every frame of the running game (the
// replay engine run over the live recording, so they see exactly what a
// replay shows), then each new frame as it happens. Frames are numbered;
// a client that misses one asks for the whole list again.
// ═══════════════════════════════════════════════════════════

const SPECTATE_PREFIX = 'spectate:';

function spectateChannel(roomId) {
  return SPECTATE_PREFIX + roomId;
}

function hasSpectators(room) {
  const members = io.sockets.adapter.rooms.get(spectateChannel(room.id));
  return !!members && members.size > 0;
}

function liveFrames(room) {
  if (!room.recording) return [];
  try {
    const { frames } = replayEngine.reconstruct(room.recording);
    for (const frame of frames) maskPlayers(room, frame.state.players);
    return frames;
  } catch (err) {
    console.error(`[spectate] ${room.id} frames failed:`, err?.message || err);
    return [];
  }
}

// After the game: who was behind each P-number.
function revealFor(room) {
  if (!room.anon || room.state.phase !== 'GAME_OVER') return null;
  return room.anon.map((label, idx) =>
    label ? { label, username: room.players[idx].username, avatarSeed: room.players[idx].avatarSeed } : null,
  );
}

function spectatePayload(room, frames, from) {
  const over = room.state.phase === 'GAME_OVER';
  return {
    roomId: room.id,
    from,
    frames: frames.slice(from),
    total: frames.length,
    over,
    mult: room.mult,
    rematch: !!room.rematchOf,
    anon: room.anon ? [...room.anon] : null,
    reveal: revealFor(room),
    rematchInfo: over ? rematchInfo(room) : null,
  };
}

function pushLive(room) {
  if (!room || !hasSpectators(room)) return;
  const frames = liveFrames(room);
  const from = Math.min(room.liveCount || 0, frames.length);
  if (frames.length === from) return;
  io.to(spectateChannel(room.id)).emit('spectate_frames', spectatePayload(room, frames, from));
  room.liveCount = frames.length;
}

function liveTables() {
  return [...gameRooms.values()]
    .filter(room => room.state.phase !== 'GAME_OVER')
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(room => ({
      roomId: room.id,
      startedAt: room.createdAt,
      phase: room.state.phase,
      rematch: !!room.rematchOf,
      anonymous: !!room.anon,
      players: maskPlayers(
        room,
        room.players.map(p => ({ username: p.username, avatarSeed: p.avatarSeed })),
      ),
    }));
}

function broadcastLive() {
  io.emit('live_tables', liveTables());
}

app.get('/api/live', (_req, res) => {
  res.json(liveTables());
});

// Spectators still looking at a finished table can follow the next one.
function offerNextGame(newRoom) {
  for (const [name, members] of io.sockets.adapter.rooms) {
    if (!name.startsWith(SPECTATE_PREFIX) || members.size === 0) continue;
    const old = gameRooms.get(name.slice(SPECTATE_PREFIX.length));
    if (old && old.id === newRoom.id) continue;
    if (old && old.state.phase !== 'GAME_OVER') continue;
    io.to(name).emit('spectate_next', { roomId: newRoom.id });
  }
}

function endForSpectators(room, reason) {
  io.to(spectateChannel(room.id)).emit('spectate_ended', { roomId: room.id, reason });
}

function leaveSpectating(socket) {
  for (const name of socket.rooms) {
    if (name.startsWith(SPECTATE_PREFIX)) socket.leave(name);
  }
}

function closeRoom(room, reason) {
  for (const p of room.players) {
    if (p.socketId) {
      io.to(p.socketId).emit('room_closed', { reason });
      const s = io.sockets.sockets.get(p.socketId);
      if (s) s.leave(room.id);
    }
  }
  if (room.trickResolveTimer) {
    clearTimeout(room.trickResolveTimer);
    room.trickResolveTimer = null;
  }
  if (room.state.phase !== 'GAME_OVER') endForSpectators(room, reason);
  replaySafe(() => replayRecorder.discard(room));
  gameRooms.delete(room.id);
  broadcastLive();
}

// ═══════════════════════════════════════════════════════════
// Socket.IO connection handling
// ═══════════════════════════════════════════════════════════

const socketUsers = new Map();

// Handlers get a plain-object payload and a callable ack whatever the client
// sent, and a throw or rejection is logged instead of crashing the process
// (which would drop every table at once).
function handle(socket, event, handler) {
  socket.on(event, (...args) => {
    const ack = typeof args[args.length - 1] === 'function' ? args.pop() : () => {};
    const payload = args[0] && typeof args[0] === 'object' ? args[0] : {};
    Promise.resolve()
      .then(() => handler(payload, ack))
      .catch(err => console.error(`[socket] ${event} failed:`, err));
  });
}

function lobbyEntry(socket) {
  return waitingRoom.players.find(x => x.socketId === socket.id) || null;
}

// A page loaded before pages could update themselves keeps running its old
// code: the game works there, but without the newer screens (lobby switches,
// replay after the game...). Current pages send `client` when they log in;
// the others are asked to refresh, through a message every version shows.
const CLIENT_VERSION = 2;
const REFRESH_MESSAGE = '网页有新版本，请刷新（存到主屏幕的请从后台划掉再打开）';

function askOutdatedToRefresh(socket) {
  if (socket.data.clientVersion >= CLIENT_VERSION) return;
  const now = Date.now();
  if (now - (socket.data.refreshAskedAt || 0) < 30000) return; // login + lobby: once
  socket.data.refreshAskedAt = now;
  socket.emit('action_error', { message: REFRESH_MESSAGE });
}

io.on('connection', socket => {
  handle(socket, 'login', async ({ username, client }, ack) => {
    socket.data.clientVersion = Number(client) || 0;
    if (!(await awaitData())) return ack({ error: LOADING_ERROR, retry: true });
    await accountStore.refreshIfStale();
    const acct = accountStore.get(username);
    if (!acct) return ack({ error: 'Account not found' });
    socketUsers.set(socket.id, acct.username);
    ack({ ok: true, success: true, account: accountWithSeason(acct), inGame: !!findActiveGame(acct.username) });
    askOutdatedToRefresh(socket);
  });

  handle(socket, 'enter_lobby', (_payload, ack) => {
    const username = socketUsers.get(socket.id);
    if (!username) return ack({ action: 'error', error: 'Login required' });
    askOutdatedToRefresh(socket);
    const acct = accountStore.get(username);
    if (!acct) return ack({ action: 'error', error: 'Account not found' });
    leaveSpectating(socket);

    // Seamless Reconnect if user is in an active game
    const active = findActiveGame(username);
    if (active) {
      const { roomId, room, seat } = active;
      const rp = room.players[seat];
      const wasDisconnected = !rp.connected;
      rp.socketId = socket.id;
      rp.connected = true;
      rp.disconnectedAt = null;
      room.lastPlayerAction = Date.now();
      socket.join(roomId);

      socket.emit('game_start', {
        roomId,
        seatIndex: seat,
        playerIndex: seat,
        state: viewFor(room, seat),
        isReconnect: true,
      });

      emitGameStateToRoom(room, 'game_state_update', {});
      if (wasDisconnected) {
        socket.to(roomId).emit('player_reconnected', { username: displayName(room, seat), seatIndex: seat });
      }
      return ack({ action: 'rejoin_game' });
    }

    // Normal lobby entry (max 4 players)
    waitingRoom.players = waitingRoom.players.filter(p => p.username !== username);
    if (waitingRoom.players.length >= 4) {
      socket.emit('action_error', { message: 'Lobby is full (4/4 players)' });
      return ack({ action: 'lobby_full', error: 'Lobby is full (4/4 players)' });
    }

    waitingRoom.players.push({
      socketId: socket.id,
      username: acct.username,
      avatarSeed: acct.avatarSeed,
      ready: false,
    });
    broadcastLobby();
    ack({ action: 'lobby', lobbyState: lobbySnapshot() });
  });

  handle(socket, 'toggle_ready', async () => {
    const p = lobbyEntry(socket);
    if (!p || waitingRoom.starting) return;
    p.ready = !p.ready;
    broadcastLobby();
    await checkGameStart();
  });

  // Table switches: { key: 'rematch' | 'anonymous', value: boolean }
  handle(socket, 'set_table_option', ({ key, value }, ack) => {
    const p = lobbyEntry(socket);
    if (!p) return ack({ error: 'Not in the lobby' });
    if (key !== 'rematch' && key !== 'anonymous') return ack({ error: 'Unknown option' });
    const on = !!value;
    if (key === 'rematch' && on && replayStore.rematchPoolSize() === 0) {
      return ack({ error: `Historical deals unlock after more than ${replayStore.REMATCH_EXCLUDE_RECENT} games` });
    }
    if (waitingRoom.options[key] !== on) {
      waitingRoom.options[key] = on;
      for (const x of waitingRoom.players) x.ready = false;
      broadcastLobby();
    }
    ack({ ok: true });
  });

  handle(socket, 'toggle_anon', (_payload, ack) => {
    const p = lobbyEntry(socket);
    if (!p) return ack({ error: 'Not in the lobby' });
    anonPrefs.set(p.username, !anonPrefs.get(p.username));
    broadcastLobby();
    ack({ ok: true, anon: anonPrefs.get(p.username) });
  });

  handle(socket, 'leave_lobby', () => {
    removeFromLobby(socket.id);
  });

  handle(socket, 'return_to_lobby', ({ roomId }, ack) => {
    if (typeof roomId === 'string') socket.leave(roomId);
    ack({ ok: true });
  });

  // ── Game actions (Bidding, Calling Partner, Playing Cards) ──
  handle(socket, 'game_action', ({ roomId, action }, ack) => {
    const room = gameRooms.get(roomId);
    if (!room) {
      ack({ error: 'Room not found' });
      return;
    }
    const playerIdx = room.players.findIndex(p => p.socketId === socket.id);
    if (playerIdx === -1) {
      ack({ error: 'Not in room' });
      return;
    }

    room.lastPlayerAction = Date.now();
    const res = processAction(room.state, playerIdx, action);
    if (res.error) {
      socket.emit('action_error', { message: res.error });
      ack({ error: res.error });
      return;
    }

    replaySafe(() => replayRecorder.onActionResult(room, res.result));
    if (res.trickComplete) scheduleTrickResolve(room);

    if (room.state.phase === 'GAME_OVER') {
      finalizeFinishedGame(room);
    }

    emitGameStateToRoom(room, 'game_state_update', {
      lastAction: res.result,
    });
    pushLive(room);
    ack({ ok: true });
  });

  // ── Resign (Forfeit) ──
  handle(socket, 'resign_game', ({ roomId }) => {
    const room = gameRooms.get(roomId);
    if (!room) return;
    const playerIdx = room.players.findIndex(p => p.socketId === socket.id);
    if (playerIdx === -1) return;
    if (room.state.phase === 'GAME_OVER') return;

    room.lastPlayerAction = Date.now();
    if (room.trickResolveTimer) {
      clearTimeout(room.trickResolveTimer);
      room.trickResolveTimer = null;
    }
    processResign(room.state, playerIdx, 'FORFEIT');
    replaySafe(() => replayRecorder.onResign(room, playerIdx));
    finalizeFinishedGame(room);

    emitGameStateToRoom(room, 'game_state_update', {
      lastAction: { type: 'RESIGN', actingPlayer: playerIdx, payload: {} },
    });
    pushLive(room);
  });

  // ── Quit Room (Return everyone to lobby) ──
  handle(socket, 'quit_room', ({ roomId }) => {
    const room = gameRooms.get(roomId);
    if (!room) return;
    const playerIdx = room.players.findIndex(p => p.socketId === socket.id);
    if (playerIdx === -1) return;
    closeRoom(room, `${displayName(room, playerIdx)} left the room`);
  });

  // ── Live tables & spectating (no login needed) ──
  handle(socket, 'live_list', (_payload, ack) => {
    ack({ tables: liveTables() });
  });

  handle(socket, 'spectate_join', ({ roomId }, ack) => {
    let room = typeof roomId === 'string' ? gameRooms.get(roomId) : null;
    if (!room && typeof roomId !== 'string') {
      const [latest] = liveTables();
      room = latest ? gameRooms.get(latest.roomId) : null;
    }
    if (!room) return ack({ error: 'This game is no longer available' });
    leaveSpectating(socket);
    socket.join(spectateChannel(room.id));
    const frames = liveFrames(room);
    room.liveCount = Math.max(room.liveCount || 0, frames.length);
    ack({ ok: true, ...spectatePayload(room, frames, 0) });
  });

  handle(socket, 'spectate_leave', (_payload, ack) => {
    leaveSpectating(socket);
    ack({ ok: true });
  });

  // ── Liveness probe (clients ask when they come back from the background) ──
  handle(socket, 'ping_check', (_payload, ack) => {
    ack({ ok: true });
  });

  // ── Disconnect ──
  handle(socket, 'disconnect', () => {
    const username = socketUsers.get(socket.id);
    socketUsers.delete(socket.id);
    removeFromLobby(socket.id);
    if (!username) return;

    for (const [roomId, room] of gameRooms) {
      if (room.state.phase === 'GAME_OVER') continue;
      const seat = room.players.findIndex(
        p => p.username === username && p.socketId === socket.id,
      );
      if (seat === -1) continue;
      room.players[seat].connected = false;
      room.players[seat].disconnectedAt = Date.now();
      emitGameStateToRoom(room, 'game_state_update', {});
      socket.to(roomId).emit('player_disconnected', { username: displayName(room, seat), seatIndex: seat });
      break;
    }
  });

  // A fresh page learns about running tables straight away.
  socket.emit('live_tables', liveTables());
});

// ═══════════════════════════════════════════════════════════
// Periodic room cleanup & disconnect monitor
// ═══════════════════════════════════════════════════════════

const ROOM_MAX_AGE_MS = 2 * 60 * 60 * 1000;
const INACTIVITY_TIMEOUT_MS = 10 * 60 * 1000;

setInterval(() => {
  const now = Date.now();
  for (const [roomId, room] of gameRooms) {
    if (room.state.phase === 'GAME_OVER' && now - room.createdAt > 5 * 60 * 1000) {
      gameRooms.delete(roomId);
      continue;
    }
    if (now - room.createdAt > ROOM_MAX_AGE_MS) {
      closeRoom(room, 'Game timed out (max duration reached)');
      continue;
    }
    if (room.state.phase !== 'GAME_OVER' && now - room.lastPlayerAction > INACTIVITY_TIMEOUT_MS) {
      closeRoom(room, 'Room closed due to 10 minutes of inactivity');
    }
  }
}, 60 * 1000);

// The seat that has been gone longest past the grace period, or -1. Only while
// someone is still at the table: a table everyone left just expires.
function expiredDisconnect(room, now) {
  if (!room.players.some(p => p.connected)) return -1;
  let seat = -1;
  room.players.forEach((p, idx) => {
    if (p.connected || !p.disconnectedAt || now - p.disconnectedAt < DISCONNECT_GRACE_MS) return;
    if (seat === -1 || p.disconnectedAt < room.players[seat].disconnectedAt) seat = idx;
  });
  return seat;
}

setInterval(() => {
  const now = Date.now();
  for (const [, room] of gameRooms) {
    if (room.state.phase === 'GAME_OVER') continue;
    try {
      const gone = expiredDisconnect(room, now);
      if (gone !== -1) forfeitOnTimeout(room, gone);
    } catch (err) {
      console.error(`[room ${room.id}] tick failed:`, err);
    }
  }
}, 1000);

// ═══════════════════════════════════════════════════════════
// Shutdown: Render stops the old instance on every deploy. Finish the queued
// GitHub writes first so no finished game is lost.
// ═══════════════════════════════════════════════════════════

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[server] ${signal}: saving queued writes before exit`);
  const done = await storage.get().flush(25000);
  console.log(done ? '[server] all writes saved' : '[server] gave up waiting for writes');
  process.exit(0);
}
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

// ═══════════════════════════════════════════════════════════
// Start standalone server (Render) or export for Vite dev server
// ═══════════════════════════════════════════════════════════

if (require.main === module) {
  const PORT = process.env.PORT || 10000;
  server.listen(PORT, () => {
    console.log(`Singaporean Bridge Server listening on port ${PORT}`);

    // Self-ping keeps a free Render instance awake. Set KEEP_AWAKE=0 to let it
    // sleep when idle (saves free instance hours; first visit then waits ~1 min).
    const RENDER_URL = process.env.RENDER_EXTERNAL_URL;
    if (RENDER_URL && process.env.KEEP_AWAKE !== '0') {
      setInterval(() => {
        fetch(`${RENDER_URL}/health`).catch(() => {});
      }, 5 * 60 * 1000);
    }
  });
}

module.exports = { app, server, io };
