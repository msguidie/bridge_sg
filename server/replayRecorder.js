// ═══════════════════════════════════════════════════════════
// Replay recorder for Singaporean Bridge
// Captures the initial 4 hands and a compact action stream on the room
// (room.recording), so live spectators can be served from it while the game
// is running. Guarded so a recorder failure can never affect live gameplay.
//
// Format v2 adds [winner, 'W'] when a finished trick is collected (after the
// 1.5s pause), so a replay shows exactly what the table saw, even when
// someone resigned during that pause.
// ═══════════════════════════════════════════════════════════

const replayStore = require('./replayStore');

const FORMAT_VERSION = 2;

function guard(name, fn, fallback = null) {
  try {
    return fn();
  } catch (err) {
    console.error(`[replay] ${name} failed: ${err?.message || err}`);
    return fallback;
  }
}

function begin(room) {
  return guard('begin', () => {
    if (!room || !room.id || !room.state) return null;
    const state = room.state;

    const recording = {
      v: FORMAT_VERSION,
      id: room.id,
      t: room.createdAt || Date.now(),
      e: null,
      players: state.players.map(p => ({
        u: p.username,
        a: p.avatarSeed ?? 1,
      })),
      first: state.firstBidderIndex ?? state.currentPlayerIndex,
      setup: {
        hands: state.players.map(p => p.hand.map(c => c.id)),
      },
      mult: room.mult === 2 ? 2 : 1,
      actions: [],
    };
    if (room.rematchOf) recording.rematchOf = room.rematchOf;
    if (Array.isArray(room.anon) && room.anon.some(Boolean)) recording.anon = [...room.anon];

    room.recording = recording;
    return recording;
  });
}

function compactFromActionResult(actionResult) {
  if (!actionResult || typeof actionResult.type !== 'string') return null;
  const actor = actionResult.actingPlayer;
  if (!Number.isInteger(actor)) return null;
  const pl = actionResult.payload || {};

  switch (actionResult.type) {
    case 'BID':
      return [actor, 'B', pl.level, pl.strain];
    case 'PASS':
      return [actor, 'P'];
    case 'CALL_CARD':
      return [actor, 'C', pl.calledCard.suit, pl.calledCard.rank];
    case 'PLAY_CARD':
      return [actor, 'PLAY', pl.card.id];
    default:
      return null;
  }
}

// Appends to a running recording; a finished one is never changed.
function append(room, entry) {
  const rec = room && room.recording;
  if (!rec || rec.e || !entry) return null;
  rec.actions.push(entry);
  return entry;
}

function onActionResult(room, actionResult) {
  return guard('onActionResult', () => append(room, compactFromActionResult(actionResult)));
}

function onTrickResolved(room, winnerIndex) {
  return guard('onTrickResolved', () =>
    Number.isInteger(winnerIndex) ? append(room, [winnerIndex, 'W']) : null,
  );
}

function onResign(room, playerIndex) {
  return guard('onResign', () => (Number.isInteger(playerIndex) ? append(room, [playerIndex, 'X']) : null));
}

function onTimeout(room, playerIndex) {
  return guard('onTimeout', () => (Number.isInteger(playerIndex) ? append(room, [playerIndex, 'T']) : null));
}

function finish(room) {
  return guard('finish', () => {
    const rec = room && room.recording;
    if (!rec || rec.e) return null;

    const state = room.state;
    const gr = state.gameResult || {};
    const ratingChanges = gr.ratingChanges || [0, 0, 0, 0];
    const winners = ratingChanges
      .map((delta, idx) => (delta > 0 ? idx : -1))
      .filter(idx => idx !== -1);

    const roles = state.players.map((_, idx) => {
      if (state.declarerIndex === null) return null;
      if (idx === state.declarerIndex) return 'LORD';
      if (state.partnerIndex !== null && idx === state.partnerIndex) return 'LOYALIST';
      if (state.partnerIndex !== null) return 'REBEL';
      return null;
    });

    rec.e = Date.now();
    rec.result = {
      winnerSide: gr.winnerSide || null,
      reason: gr.reason || null,
      lordTricks: gr.lordTricks ?? 0,
      rebelTricks: gr.rebelTricks ?? 0,
      tricks: state.players.map(p => p.tricksWon),
      roles,
      winners,
      ratingChanges,
      contract: state.contract ? { ...state.contract } : null,
      calledCard: state.calledCard ? { ...state.calledCard } : null,
    };

    replayStore.add(rec);
    return rec;
  });
}

function discard(room) {
  return guard('discard', () => {
    if (!room || !room.recording) return false;
    room.recording = null;
    return true;
  });
}

module.exports = {
  begin,
  onActionResult,
  onTrickResolved,
  onResign,
  onTimeout,
  finish,
  discard,
  compactFromActionResult,
  FORMAT_VERSION,
};
