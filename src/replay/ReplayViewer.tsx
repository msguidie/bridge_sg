import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Gauge, Pause, Play, SkipBack, SkipForward, X } from 'lucide-react';
import useGameStore from '../store/gameStore';
import {
  ContractBadge,
  HandText,
  HiddenHand,
  RematchBadge,
  Seat,
  TableLayout,
  TrickArea,
  callsOverhang,
  seatCalls,
  standingBidIndex,
  useTableMetrics,
} from '../components/Table';
import type { SeatInfo, TableMetrics } from '../components/Table';
import type { AnonLabels, GameState, ReplayData, ReplayFrame, Strain, Suit } from '../types';
import { useReplayPlayer } from './useReplayPlayer';
import type { ReplayPlayer } from './useReplayPlayer';
import { STRAIN_SYMBOLS, SUIT_SYMBOLS, formatRank } from '../constants';

export const ROLE_LABELS = { LORD: '主公', LOYALIST: '忠臣', REBEL: '反贼' } as const;

export function frameCaption(frame: ReplayFrame, names: string[]): string {
  if (!frame || frame.i === 0) return '发牌完毕 · 等待首家叫牌';
  const actorName = frame.actor !== null ? names[frame.actor] || `Seat ${frame.actor}` : '';
  const res = frame.result;
  if (!res) return '';

  const pl = (res.payload || {}) as Record<string, any>;
  switch (res.type) {
    case 'BID': {
      const level = pl.level;
      const strain = pl.strain as Strain;
      return `${actorName} 叫牌 ${level}${STRAIN_SYMBOLS[strain]}`;
    }
    case 'PASS':
      return pl.biddingEnded ? `${actorName} Pass · 叫牌结束` : `${actorName} Pass`;
    case 'CALL_CARD': {
      const c = pl.calledCard;
      return `${actorName} [主公] 指定队友牌 ${SUIT_SYMBOLS[c.suit as Suit]}${formatRank(c.rank)}`;
    }
    case 'PLAY_CARD': {
      const c = pl.card;
      return `${actorName} 出牌 ${SUIT_SYMBOLS[c.suit as Suit]}${formatRank(c.rank)}`;
    }
    case 'TRICK_RESOLVED':
      return `${actorName} 赢下本墩 (+1 墩)`;
    case 'RESIGN':
      return `${actorName} 投降认输`;
    case 'TIMEOUT':
      return `${actorName} 思考超时`;
    default:
      return '';
  }
}

// "P2（XD）" for a seat that played anonymously.
export function labelledNames(usernames: string[], anon: AnonLabels | null | undefined): string[] {
  return usernames.map((name, seat) => (anon?.[seat] ? `${anon[seat]}（${name}）` : name));
}

// The bottom seat: your own when you played in this game, otherwise the Lord's.
function initialPerspective(replay: ReplayData, username?: string): number {
  const mine = replay.meta.players.findIndex(p => p.username === username);
  if (mine >= 0) return mine;
  const lord = replay.meta.result?.roles?.indexOf('LORD') ?? -1;
  return lord >= 0 ? lord : 0;
}

// ═══════════════════════════════════════════════════════════
// One frame on the table. Shared by replays, side-by-side replays and
// live spectating (which hides hands until an eye is opened).
// ═══════════════════════════════════════════════════════════

export function ReplayTable({
  frame,
  names,
  perspective,
  metrics,
  header,
  topExtra,
  openHand = () => true,
  showRole = () => true,
  handAddon,
  embedded = false,
  children,
}: {
  frame: ReplayFrame;
  names: string[];
  perspective: number;
  metrics: TableMetrics;
  header: React.ReactNode;
  topExtra?: React.ReactNode;
  openHand?: (seat: number) => boolean;
  showRole?: (seat: number) => boolean;
  handAddon?: (seat: number) => React.ReactNode; // beside each hand (spectators' eye)
  embedded?: boolean;
  children?: React.ReactNode;
}) {
  const gameState = frame.state;
  const leftIdx = (perspective + 1) % 4;
  const topIdx = (perspective + 2) % 4;
  const rightIdx = (perspective + 3) % 4;
  const isPlayingPhase = gameState.phase === 'PLAYING' || gameState.phase === 'GAME_OVER';
  const bidding = gameState.phase === 'BIDDING';
  const standingBid = standingBidIndex(gameState.bidHistory);
  const caption = frameCaption(frame, names);

  const seatInfo = (idx: number): SeatInfo => {
    const p = gameState.players[idx];
    const isLord = gameState.declarerIndex === idx;
    const role = p.role && (isLord || showRole(idx)) ? ROLE_LABELS[p.role] : isLord ? '主公' : null;
    return {
      player: { ...p, username: names[idx] ?? p.username },
      isTurn: gameState.currentPlayerIndex === idx && gameState.phase !== 'GAME_OVER',
      roleTag: role,
      calledCard: isLord ? gameState.calledCard : null,
      showAvatar: !isPlayingPhase,
      showTricks: isPlayingPhase,
      offlineLabel: null,
      calls: seatCalls(gameState.bidHistory, idx),
      callPending: bidding && gameState.currentPlayerIndex === idx,
      highlightCall: standingBid,
      dimCalls: !bidding,
    };
  };
  const topInfo = seatInfo(topIdx);
  const selfInfo = seatInfo(perspective);
  const hand = (seat: number, layout: 'line' | 'stack') => {
    const cards = openHand(seat) ? (
      <HandText cards={gameState.players[seat].hand} layout={layout} metrics={metrics} />
    ) : (
      <HiddenHand count={gameState.players[seat].handCount ?? gameState.players[seat].hand.length} metrics={metrics} />
    );
    const addon = handAddon?.(seat);
    if (!addon) return cards;
    return (
      <div className="flex items-center justify-center gap-1.5 max-w-full">
        {addon}
        {cards}
      </div>
    );
  };

  const center = isPlayingPhase ? (
    <TrickArea
      trick={gameState.currentTrick}
      trickNumber={gameState.trickNumber}
      viewerIndex={perspective}
      winningCardId={gameState.trickPendingResolve?.winningCardId ?? null}
      metrics={metrics}
    />
  ) : (
    <div className="bg-[#062219]/90 border border-amber-400/25 rounded-xl px-4 py-2 text-center space-y-1 shadow-xl max-w-full">
      <div className="text-xs font-semibold text-amber-200">
        {gameState.phase === 'BIDDING' ? '竞价叫牌阶段' : '主公点将阶段'}
      </div>
      <div className="text-xs text-emerald-200/80">{caption}</div>
    </div>
  );

  return (
    <TableLayout
      metrics={metrics}
      embedded={embedded}
      header={header}
      topLeft={
        <div className="flex items-center gap-1.5 min-w-0">
          <ContractBadge contract={gameState.contract} />
          {topExtra}
        </div>
      }
      top={<Seat info={topInfo} side="top" metrics={metrics} below={hand(topIdx, metrics.portrait ? 'stack' : 'line')} />}
      left={<Seat info={seatInfo(leftIdx)} side="left" metrics={metrics} below={hand(leftIdx, 'stack')} />}
      right={<Seat info={seatInfo(rightIdx)} side="right" metrics={metrics} below={hand(rightIdx, 'stack')} />}
      center={center}
      self={<Seat info={selfInfo} side="self" metrics={metrics} />}
      hand={hand(perspective, 'line')}
      insetTop={metrics.portrait ? 0 : callsOverhang(topInfo, metrics.bidRows.top, metrics)}
      insetBottom={callsOverhang(selfInfo, metrics.bidRows.self, metrics)}
    >
      {children}
    </TableLayout>
  );
}

// ═══════════════════════════════════════════════════════════
// Playback bar (wraps onto a second line on narrow screens)
// ═══════════════════════════════════════════════════════════

export const controlButton =
  'w-7 h-7 flex items-center justify-center rounded-lg bg-[#0b3527] hover:bg-[#124936] border border-amber-400/20 text-amber-100 disabled:opacity-35 cursor-pointer';

export function PlaybackBar({
  player,
  caption,
  onExit,
  exitLabel = 'Exit',
  title,
  onBack = player.stepBack,
  onForward = player.stepForward,
  onTogglePlay = player.togglePlay,
  playDisabled = false,
  extra,
}: {
  player: ReplayPlayer;
  caption: string;
  onExit?: () => void;
  exitLabel?: string;
  title?: React.ReactNode;
  onBack?: () => void;
  onForward?: () => void;
  onTogglePlay?: () => void;
  playDisabled?: boolean;
  extra?: React.ReactNode;
}) {
  const lastIndex = Math.max(0, player.frameCount - 1);
  return (
    <div className="w-full flex items-center gap-1.5 flex-wrap z-30 flex-shrink-0 mb-1">
      {onExit && (
        <button
          onClick={onExit}
          aria-label={exitLabel}
          className="px-2.5 h-7 flex items-center gap-1 rounded-lg bg-rose-950/70 hover:bg-rose-900 border border-rose-400/30 text-xs text-rose-200 cursor-pointer flex-shrink-0"
        >
          <X className="w-3.5 h-3.5" /> {exitLabel}
        </button>
      )}
      {title}
      <span className="flex-1 min-w-[120px] text-xs text-amber-100/90 truncate">{caption}</span>
      <div className="flex items-center gap-1 flex-shrink-0">
        {extra}
        <span className="text-[11px] font-mono-num text-emerald-200/70 min-w-[3rem] text-right">
          {player.index}/{lastIndex}
        </span>
        <input
          type="range"
          min={0}
          max={Math.max(1, lastIndex)}
          value={player.index}
          onChange={e => player.seek(Number(e.target.value))}
          aria-label="Replay position"
          className="w-16 sm:w-28 h-1 accent-amber-400 cursor-pointer"
        />
        <button onClick={onBack} disabled={player.index === 0} aria-label="Previous frame" className={controlButton}>
          <SkipBack className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={onTogglePlay}
          disabled={playDisabled}
          aria-label={player.playing ? 'Pause' : 'Play'}
          className="w-7 h-7 flex items-center justify-center rounded-lg bg-amber-500 hover:bg-amber-400 text-[#062118] font-bold cursor-pointer disabled:opacity-40 disabled:cursor-default"
        >
          {player.playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
        </button>
        <button onClick={onForward} disabled={player.atEnd} aria-label="Next frame" className={controlButton}>
          <SkipForward className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={player.cycleSpeed}
          aria-label={`Playback speed ${player.speed}x`}
          className="px-2 h-7 flex items-center gap-1 rounded-lg bg-[#0b3527] hover:bg-[#124936] border border-amber-400/20 text-[11px] font-mono-num text-amber-100 cursor-pointer"
        >
          <Gauge className="w-3 h-3" />
          {player.speed}&times;
        </button>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════
// Result summary (last frame)
// ═══════════════════════════════════════════════════════════

export function ResultSummary({ state, names }: { state: GameState; names: string[] }) {
  const result = state.gameResult;
  if (!result) return null;
  return (
    <>
      <div className="text-center space-y-1">
        <h2 className="text-xl font-display font-bold text-amber-300">
          {state.partnerIndex === null ? '本局提前结束' : result.winnerSide === 'LORD_WIN' ? '主公 & 忠臣 获胜' : '反贼方 获胜'}
        </h2>
        {state.contract && (
          <p className="text-xs text-emerald-200/75 font-mono-num">
            定约 {state.contract.level}
            {STRAIN_SYMBOLS[state.contract.strain]} · 主忠 {result.lordTricks}/{state.contract.lordTarget} 墩 · 反贼{' '}
            {result.rebelTricks}/{state.contract.rebelTarget} 墩
          </p>
        )}
      </div>
      <div className="space-y-1.5">
        {state.players.map((p, idx) => {
          const delta = result.ratingChanges[idx] ?? 0;
          const roleLabel = p.role ? ROLE_LABELS[p.role] : null;
          return (
            <div
              key={idx}
              className="flex items-center justify-between px-3 py-1.5 rounded-xl bg-[#0a3124]/80 border border-amber-400/20 text-xs"
            >
              <div className="min-w-0 truncate">
                {roleLabel && <strong className="text-amber-300 mr-1.5">[{roleLabel}]</strong>}
                <span className="text-amber-50">{names[idx] ?? p.username}</span>
              </div>
              <div className="font-mono-num flex items-center gap-3 flex-shrink-0">
                <span className="text-emerald-200/75">{p.tricksWon} 墩</span>
                <span className={delta > 0 ? 'text-amber-300 font-bold' : 'text-rose-400 font-bold'}>
                  {delta > 0 ? `+${delta}` : delta}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

// The panel over the last frame. `contained`: inside one side of a split view.
export function EndOverlay({
  children,
  onClose,
  contained = false,
}: {
  children: React.ReactNode;
  onClose: () => void;
  contained?: boolean;
}) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className={`${contained ? 'absolute' : 'fixed'} inset-0 bg-black/60 z-[55] flex items-center justify-center p-3`}
    >
      <motion.div
        initial={{ scale: 0.92 }}
        animate={{ scale: 1 }}
        className="relative bg-[#07241b] border border-amber-400/35 rounded-2xl p-5 max-w-md w-full space-y-3.5 shadow-2xl max-h-full overflow-y-auto"
      >
        <button
          onClick={onClose}
          aria-label="Close summary"
          className="absolute top-3 right-3 text-emerald-200/60 hover:text-amber-200 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
        {children}
      </motion.div>
    </motion.div>
  );
}

// While you watch a replay after a game: the others may be ready again.
export function LobbyReadyHint({ className = '' }: { className?: string }) {
  const { lobbyPlayers, replayReturn, returnToLobby, myAccount } = useGameStore();
  if (replayReturn !== 'GAME') return null;
  const ready = lobbyPlayers.filter(p => p.ready && p.username !== myAccount?.username).length;
  if (ready === 0) return null;
  return (
    <button
      onClick={returnToLobby}
      className={`px-3 h-7 rounded-full bg-amber-500 hover:bg-amber-400 text-[#062118] text-xs font-semibold shadow-md cursor-pointer whitespace-nowrap flex-shrink-0 ${className}`}
    >
      {ready} ready in the lobby · Go to lobby
    </button>
  );
}

// ═══════════════════════════════════════════════════════════
// The replay screen
// ═══════════════════════════════════════════════════════════

export default function ReplayViewer() {
  const { currentReplay, replayLoading, replayError, closeReplayViewer, replayReturn } = useGameStore();
  const backLabel = replayReturn === 'GAME' ? 'Back to Result' : replayReturn === 'LIVE' ? 'Back to Live' : 'Back to Replays';

  if (replayError) {
    return (
      <div className="game-shell mahjong-felt-bg mahjong-table-frame flex items-center justify-center p-4">
        <div className="bg-[#07241b]/92 rounded-2xl p-6 w-80 max-w-full text-center space-y-4 border border-amber-400/25 shadow-2xl">
          <h2 className="text-lg font-display font-bold text-amber-100">Replay Unavailable</h2>
          <p className="text-xs text-rose-400">{replayError}</p>
          <button
            onClick={closeReplayViewer}
            className="w-full py-2.5 bg-amber-500 hover:bg-amber-400 text-[#062118] rounded-xl font-semibold transition text-xs cursor-pointer"
          >
            {backLabel}
          </button>
        </div>
      </div>
    );
  }

  if (replayLoading || !currentReplay || currentReplay.frames.length === 0) {
    return (
      <div className="game-shell mahjong-felt-bg mahjong-table-frame flex items-center justify-center p-4">
        <div className="text-center space-y-2">
          <span className="inline-block animate-spin h-5 w-5 border-2 border-amber-300 border-t-transparent rounded-full" />
          <p className="text-emerald-200/75 text-xs">Loading replay...</p>
        </div>
      </div>
    );
  }

  return (
    <ReplayStage
      key={currentReplay.id}
      replay={currentReplay}
      onExit={closeReplayViewer}
      exitLabel={replayReturn === 'REPLAY_BROWSER' ? 'Exit' : backLabel}
    />
  );
}

function ReplayStage({ replay, onExit, exitLabel }: { replay: ReplayData; onExit: () => void; exitLabel: string }) {
  const myName = useGameStore(s => s.myAccount?.username);
  const { openReplay, openCompare, replayReturn } = useGameStore();
  const metrics = useTableMetrics();
  const frames = replay.frames;
  const player = useReplayPlayer(frames.length);
  const [perspective] = useState(() => initialPerspective(replay, myName));
  const frame = frames[Math.min(player.index, frames.length - 1)];
  const gameState = frame.state;
  const [overlayHidden, setOverlayHidden] = useState(false);
  const names = labelledNames(
    replay.meta.players.map(p => p.username),
    replay.meta.anon,
  );
  const rematchOf = replay.meta.rematchOf || null;

  useEffect(() => {
    if (gameState.phase !== 'GAME_OVER') setOverlayHidden(false);
  }, [gameState.phase]);

  return (
    <ReplayTable
      frame={frame}
      names={names}
      perspective={perspective}
      metrics={metrics}
      header={<PlaybackBar player={player} caption={frameCaption(frame, names)} onExit={onExit} exitLabel={exitLabel} />}
      topExtra={
        <>
          {rematchOf ? <RematchBadge /> : null}
          <LobbyReadyHint />
        </>
      }
    >
      <AnimatePresence>
        {gameState.phase === 'GAME_OVER' && gameState.gameResult && !overlayHidden && (
          <EndOverlay onClose={() => setOverlayHidden(true)}>
            <ResultSummary state={gameState} names={names} />
            {rematchOf && (
              <div className="flex gap-1.5">
                <button
                  onClick={() => void openReplay(rematchOf, replayReturn)}
                  className="flex-1 py-2 bg-[#0b3527] hover:bg-[#124936] border border-amber-400/25 rounded-xl text-xs font-semibold text-amber-100 transition cursor-pointer"
                >
                  回放原局
                </button>
                <button
                  onClick={() => void openCompare(replay.id, rematchOf, replayReturn)}
                  className="flex-1 py-2 bg-[#0b3527] hover:bg-[#124936] border border-amber-400/25 rounded-xl text-xs font-semibold text-amber-100 transition cursor-pointer"
                >
                  对照看
                </button>
              </div>
            )}
            <button
              onClick={onExit}
              className="w-full py-2.5 bg-amber-500 hover:bg-amber-400 text-[#062118] rounded-xl font-semibold transition text-xs cursor-pointer"
            >
              Exit Replay
            </button>
          </EndOverlay>
        )}
      </AnimatePresence>
    </ReplayTable>
  );
}
