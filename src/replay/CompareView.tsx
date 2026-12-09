import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { X } from 'lucide-react';
import useGameStore from '../store/gameStore';
import { useElementSize, useTableMetrics } from '../components/Table';
import type { ReplayData } from '../types';
import { useReplayPlayer } from './useReplayPlayer';
import {
  EndOverlay,
  LobbyReadyHint,
  PlaybackBar,
  ReplayTable,
  ResultSummary,
  frameCaption,
  labelledNames,
} from './ReplayViewer';

const TITLES = ['本局', '原局'] as const;

// A computer with a mouse and room for two tables gets them side by side;
// anything else (phones) gets tabs.
function useSplit(): boolean {
  const check = () =>
    window.innerWidth >= 1000 && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const [split, setSplit] = useState(check);
  useEffect(() => {
    const update = () => setSplit(check());
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return split;
}

// This game and its original deal: each side has its own controls, driven
// with the mouse (the keyboard would not know which side you mean).
export default function CompareView() {
  const { compare, closeCompare, replayReturn } = useGameStore();
  const myName = useGameStore(s => s.myAccount?.username);
  const split = useSplit();
  const [tab, setTab] = useState<0 | 1>(0);
  if (!compare) return null;
  // The same seat at the bottom on both sides (it held the same hand): yours if you played.
  const mine = compare.replays[0]?.meta.players.findIndex(p => p.username === myName) ?? -1;
  const perspective = mine >= 0 ? mine : 0;
  const backLabel = replayReturn === 'GAME' ? 'Back to Result' : replayReturn === 'LIVE' ? 'Back to Live' : 'Back';

  if (split) {
    return (
      <div className="game-shell mahjong-felt-bg flex flex-col">
        <div className="flex items-center gap-2 px-3 py-1.5 border-b border-amber-400/20 bg-[#051a13]/80 flex-shrink-0">
          <button
            onClick={closeCompare}
            className="px-2.5 h-7 flex items-center gap-1 rounded-lg bg-rose-950/70 hover:bg-rose-900 border border-rose-400/30 text-xs text-rose-200 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" /> {backLabel}
          </button>
          <span className="text-xs text-emerald-200/70">对照看 · 左：本局 · 右：原局（同一副牌，同一座位拿同一手牌）</span>
          <LobbyReadyHint className="ml-auto" />
        </div>
        <div className="flex-1 min-h-0 flex">
          {[0, 1].map(side => (
            <div key={side} className={`relative flex-1 min-w-0 h-full ${side === 1 ? 'border-l-2 border-amber-400/30' : ''}`}>
              <ComparePane
                side={side as 0 | 1}
                replay={compare.replays[side]}
                error={compare.errors[side]}
                perspective={perspective}
              />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="game-shell mahjong-felt-bg flex flex-col">
      <div className="flex items-center gap-1.5 px-2 py-1.5 bg-[#051a13]/80 border-b border-amber-400/20 flex-shrink-0">
        <button
          onClick={closeCompare}
          aria-label={backLabel}
          className="px-2 h-7 flex items-center gap-1 rounded-lg bg-rose-950/70 border border-rose-400/30 text-xs text-rose-200 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
        {TITLES.map((title, side) => (
          <button
            key={title}
            onClick={() => setTab(side as 0 | 1)}
            className={`flex-1 h-7 rounded-lg text-xs font-semibold transition cursor-pointer ${
              tab === side ? 'bg-amber-500 text-[#062118]' : 'bg-[#0b3527] text-emerald-200/80 border border-amber-400/20'
            }`}
          >
            {title}
          </button>
        ))}
      </div>
      <LobbyReadyHint className="mx-2 mt-1" />
      <div className="flex-1 min-h-0 relative">
        {/* Both stay mounted so each keeps its position while you switch. */}
        {[0, 1].map(side => (
          <div key={side} className={`absolute inset-0 ${tab === side ? '' : 'hidden'}`}>
            <ComparePane
              side={side as 0 | 1}
              replay={compare.replays[side]}
              error={compare.errors[side]}
              perspective={perspective}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function ComparePane({
  side,
  replay,
  error,
  perspective,
}: {
  side: 0 | 1;
  replay: ReplayData | null;
  error: string | null;
  perspective: number;
}) {
  if (error) {
    return (
      <div className="h-full flex items-center justify-center p-4">
        <p className="text-xs text-rose-400 text-center">
          {TITLES[side]}：{error}
        </p>
      </div>
    );
  }
  if (!replay) {
    return (
      <div className="h-full flex items-center justify-center">
        <span className="inline-block animate-spin h-5 w-5 border-2 border-amber-300 border-t-transparent rounded-full" />
      </div>
    );
  }
  return <ComparePaneStage side={side} replay={replay} perspective={perspective} />;
}

function ComparePaneStage({ side, replay, perspective }: { side: 0 | 1; replay: ReplayData; perspective: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const box = useElementSize(ref);
  const metrics = useTableMetrics(box);
  const frames = replay.frames;
  const player = useReplayPlayer(frames.length, { keyboard: false });
  const frame = frames[Math.min(player.index, frames.length - 1)];
  const names = labelledNames(
    replay.meta.players.map(p => p.username),
    replay.meta.anon,
  );
  const [overlayHidden, setOverlayHidden] = useState(false);
  useEffect(() => {
    if (frame.state.phase !== 'GAME_OVER') setOverlayHidden(false);
  }, [frame.state.phase]);

  return (
    <div ref={ref} className="w-full h-full">
      {box.width > 0 && (
        <ReplayTable
          embedded
          frame={frame}
          names={names}
          perspective={perspective}
          metrics={metrics}
          header={
            <PlaybackBar
              player={player}
              caption={frameCaption(frame, names)}
              title={
                <span className="px-2 h-7 flex items-center rounded-lg bg-amber-500/15 border border-amber-400/40 text-xs font-bold text-amber-200 flex-shrink-0">
                  {TITLES[side]}
                </span>
              }
            />
          }
        >
          <AnimatePresence>
            {frame.state.phase === 'GAME_OVER' && frame.state.gameResult && !overlayHidden && (
              <EndOverlay contained onClose={() => setOverlayHidden(true)}>
                <ResultSummary state={frame.state} names={names} />
              </EndOverlay>
            )}
          </AnimatePresence>
        </ReplayTable>
      )}
    </div>
  );
}
