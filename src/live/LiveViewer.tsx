import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { Eye, EyeOff, Radio } from 'lucide-react';
import useGameStore from '../store/gameStore';
import type { SpectateState } from '../store/gameStore';
import { RematchBadge, useTableMetrics } from '../components/Table';
import { RematchReveal } from '../components/GameBoard';
import { useReplayPlayer } from '../replay/useReplayPlayer';
import { EndOverlay, PlaybackBar, ReplayTable, ResultSummary, frameCaption } from '../replay/ReplayViewer';

// Which hands a spectator has opened; kept for the next game they watch.
let rememberedEyes: boolean[] = [false, false, false, false];

// Watching a table from the side: every move so far can be stepped through,
// new moves arrive as they happen. Hands start face down; the eye on a seat
// opens it, "全部明牌" opens all four.
export default function LiveViewer() {
  const { spectate, spectateLoading, spectateError, leaveLive } = useGameStore();

  if (spectateError) {
    return (
      <div className="game-shell mahjong-felt-bg mahjong-table-frame flex items-center justify-center p-4">
        <div className="bg-[#07241b]/92 rounded-2xl p-6 w-80 max-w-full text-center space-y-4 border border-amber-400/25 shadow-2xl">
          <h2 className="text-lg font-display font-bold text-amber-100">No live game</h2>
          <p className="text-xs text-rose-400">{spectateError}</p>
          <button
            onClick={leaveLive}
            className="w-full py-2.5 bg-amber-500 hover:bg-amber-400 text-[#062118] rounded-xl font-semibold transition text-xs cursor-pointer"
          >
            Back
          </button>
        </div>
      </div>
    );
  }

  if (spectateLoading || !spectate || spectate.frames.length === 0) {
    return (
      <div className="game-shell mahjong-felt-bg mahjong-table-frame flex items-center justify-center p-4">
        <div className="text-center space-y-2">
          <span className="inline-block animate-spin h-5 w-5 border-2 border-amber-300 border-t-transparent rounded-full" />
          <p className="text-emerald-200/75 text-xs">Joining the table...</p>
        </div>
      </div>
    );
  }

  return <LiveStage key={spectate.roomId} live={spectate} />;
}

function LiveStage({ live }: { live: SpectateState }) {
  const { leaveLive, openLive, openReplay, openCompare, liveTables } = useGameStore();
  const metrics = useTableMetrics();
  const frames = live.frames;
  const last = frames.length - 1;
  const player = useReplayPlayer(frames.length, { keyboard: false });
  const [following, setFollowing] = useState(true);
  const [eyes, setEyes] = useState<boolean[]>(rememberedEyes);
  const [overlayHidden, setOverlayHidden] = useState(false);
  const frame = frames[Math.min(player.index, last)];
  const state = frame.state;

  useEffect(() => {
    rememberedEyes = eyes;
  }, [eyes]);

  // Following: always on the newest move.
  useEffect(() => {
    if (following) player.seek(last);
  }, [following, last]);

  // Autoplay that catches up with the table carries on following it.
  const wasPlaying = useRef(false);
  useEffect(() => {
    if (wasPlaying.current && !player.playing && player.atEnd) setFollowing(true);
    wasPlaying.current = player.playing;
  }, [player.playing, player.atEnd]);

  const back = useCallback(() => {
    setFollowing(false);
    player.stepBack();
  }, [player]);
  const forward = useCallback(() => {
    if (player.index + 1 >= last) setFollowing(true);
    else player.stepForward();
  }, [player, last]);
  const goLive = useCallback(() => {
    if (player.playing) player.togglePlay();
    setFollowing(true);
  }, [player]);
  const togglePlay = useCallback(() => {
    if (following) return; // already live
    player.togglePlay();
  }, [following, player]);

  // ← / → step through the game, Space plays from where you are.
  const keys = useRef({ back, forward, togglePlay });
  keys.current = { back, forward, togglePlay };
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        keys.current.back();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        keys.current.forward();
      } else if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        keys.current.togglePlay();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const allOpen = eyes.every(Boolean);
  const over = live.over && state.phase === 'GAME_OVER';
  useEffect(() => {
    if (!over) setOverlayHidden(false);
  }, [over]);

  // Names: P-numbers stay until the game is over, then "P2（XD）".
  const names = state.players.map((p, seat) => {
    const r = live.reveal?.[seat];
    return r ? `${r.label}（${r.username}）` : p.username;
  });
  const next = live.nextRoomId ?? liveTables.find(t => t.roomId !== live.roomId)?.roomId ?? null;
  const finished = live.over || !!live.ended;

  const eye = (seat: number) => (
    <button
      onClick={() => setEyes(e => e.map((v, i) => (i === seat ? !v : v)))}
      aria-label={eyes[seat] ? 'Hide this hand' : 'Show this hand'}
      aria-pressed={eyes[seat]}
      className={`flex-shrink-0 w-6 h-6 flex items-center justify-center rounded-md border transition cursor-pointer ${
        eyes[seat] ? 'bg-amber-500 border-amber-300 text-[#062118]' : 'bg-[#0b3527] border-amber-400/30 text-emerald-200/80 hover:text-amber-100'
      }`}
    >
      {eyes[seat] ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
    </button>
  );

  const status = live.ended ? (
    <span className="px-2 h-7 flex items-center rounded-lg bg-[#0b3527] border border-amber-400/20 text-[11px] text-emerald-200/80">已关闭</span>
  ) : live.over ? (
    <span className="px-2 h-7 flex items-center rounded-lg bg-[#0b3527] border border-amber-400/20 text-[11px] text-emerald-200/80">已结束</span>
  ) : following ? (
    <span className="px-2 h-7 flex items-center gap-1 rounded-lg bg-rose-600/90 text-[11px] font-bold text-white">
      <Radio className="w-3 h-3" /> 直播中
    </span>
  ) : (
    <button
      onClick={goLive}
      className="px-2 h-7 flex items-center gap-1 rounded-lg bg-rose-600/90 hover:bg-rose-500 text-[11px] font-bold text-white cursor-pointer"
    >
      <Radio className="w-3 h-3" /> 回到直播{last - player.index > 0 ? ` (+${last - player.index})` : ''}
    </button>
  );

  return (
    <ReplayTable
      frame={frame}
      names={names}
      perspective={0}
      metrics={metrics}
      openHand={seat => eyes[seat] || state.phase === 'GAME_OVER'}
      showRole={seat => eyes[seat] || state.phase === 'GAME_OVER'}
      handAddon={state.phase === 'GAME_OVER' ? undefined : eye}
      topExtra={live.rematch ? <RematchBadge /> : null}
      header={
        <PlaybackBar
          player={player}
          caption={frameCaption(frame, names)}
          onExit={leaveLive}
          title={status}
          onBack={back}
          onForward={forward}
          onTogglePlay={togglePlay}
          playDisabled={following}
          extra={
            <button
              onClick={() => setEyes(allOpen ? [false, false, false, false] : [true, true, true, true])}
              aria-pressed={allOpen}
              className={`px-2 h-7 flex items-center gap-1 rounded-lg border text-[11px] font-semibold transition cursor-pointer ${
                allOpen ? 'bg-amber-500 border-amber-300 text-[#062118]' : 'bg-[#0b3527] border-amber-400/20 text-amber-100'
              }`}
            >
              <Eye className="w-3 h-3" /> 全部明牌
            </button>
          }
        />
      }
    >
      <AnimatePresence>
        {finished && player.index === last && !overlayHidden && (
          <EndOverlay onClose={() => setOverlayHidden(true)}>
            {live.ended ? (
              <div className="text-center space-y-1">
                <h2 className="text-lg font-display font-bold text-amber-200">这局已关闭</h2>
                <p className="text-xs text-emerald-200/75">{live.ended}</p>
              </div>
            ) : (
              <>
                <ResultSummary state={state} names={names} />
                {live.rematchInfo && <RematchReveal info={live.rematchInfo} players={state.players.map((_, i) => ({ username: names[i] }))} />}
                {live.rematchInfo && (
                  <div className="flex gap-1.5">
                    <button
                      onClick={() => void openReplay(live.rematchInfo!.id, 'LIVE')}
                      className="flex-1 py-2 bg-[#0b3527] hover:bg-[#124936] border border-amber-400/25 rounded-xl text-xs font-semibold text-amber-100 transition cursor-pointer"
                    >
                      回放原局
                    </button>
                    <button
                      onClick={() => void openCompare(live.roomId, live.rematchInfo!.id, 'LIVE')}
                      className="flex-1 py-2 bg-[#0b3527] hover:bg-[#124936] border border-amber-400/25 rounded-xl text-xs font-semibold text-amber-100 transition cursor-pointer"
                    >
                      对照看
                    </button>
                  </div>
                )}
              </>
            )}
            {next ? (
              <button
                onClick={() => void openLive(next)}
                className="w-full py-2.5 bg-rose-600 hover:bg-rose-500 text-white rounded-xl font-semibold transition text-xs cursor-pointer"
              >
                继续看下一局
              </button>
            ) : (
              <p className="text-[11px] text-emerald-200/60 text-center">下一局开始时，这里会出现「继续看下一局」。</p>
            )}
            <button
              onClick={leaveLive}
              className="w-full py-2 bg-[#0b3527] hover:bg-[#124936] border border-amber-400/25 text-amber-100 rounded-xl font-semibold transition text-xs cursor-pointer"
            >
              Exit
            </button>
          </EndOverlay>
        )}
      </AnimatePresence>
    </ReplayTable>
  );
}
