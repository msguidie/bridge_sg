import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import Avatar from '../components/Avatar';
import useGameStore from '../store/gameStore';
import TrendChart, { seriesColors } from './TrendChart';
import { useOverview, useSeason } from './seasonData';
import { percent, seasonRange, signed } from './seasonApi';
import type { SeasonInfo } from '../types';

// A player's page: this season's net-wins curve (3-day points), role win
// rates, and any past season to switch to.
export default function ProfileModal() {
  const profile = useGameStore(s => s.profile);
  const close = useGameStore(s => s.closeProfile);
  useEffect(() => {
    if (!profile) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [profile, close]);
  if (!profile) return null;
  return <Profile key={profile.username} username={profile.username} avatarSeed={profile.avatarSeed} onClose={close} />;
}

function Profile({ username, avatarSeed, onClose }: { username: string; avatarSeed?: number; onClose: () => void }) {
  const overview = useOverview();
  const seasons: SeasonInfo[] = useMemo(
    () => (overview.data?.seasons ?? []).filter(s => s.key === overview.data?.current || s.completed),
    [overview.data],
  );
  const [key, setKey] = useState<string | null>(null);
  const selected = key ?? overview.data?.current ?? null;
  const season = useSeason(selected);
  const data = season.data && season.data.season.key === selected ? season.data : null;
  const row = data?.rows.find(r => r.username === username) ?? null;
  const total = overview.data?.totals.find(t => t.username === username) ?? null;
  const seed = avatarSeed ?? row?.avatarSeed ?? total?.avatarSeed ?? 1;
  const colors = useMemo(() => seriesColors(Object.keys(data?.trend.series ?? {})), [data]);
  const values = data?.trend.series[username];
  const earned = data?.points?.points[username] ?? null;

  return (
    <div className="fixed inset-0 bg-black/65 z-[55] flex items-center justify-center p-3" onClick={onClose}>
      <div
        className="relative bg-[#07241b] border border-amber-400/35 rounded-2xl p-4 sm:p-5 w-[30rem] max-w-full max-h-[calc(100dvh-1.5rem)] overflow-y-auto shadow-2xl space-y-3"
        onClick={e => e.stopPropagation()}
      >
        <button onClick={onClose} aria-label="Close" className="absolute top-3 right-3 text-emerald-200/60 hover:text-amber-200 cursor-pointer">
          <X className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-3 pr-6">
          <Avatar seed={seed} size={52} highlight />
          <div className="min-w-0">
            <h2 className="text-lg font-display font-bold text-amber-100 truncate">{username}</h2>
            <p className="text-[11px] text-emerald-200/75 font-mono-num">
              Championship: <strong className="text-amber-200">{total?.points ?? 0} pts</strong>
              {total && total.titles > 0 && <span className="text-amber-200"> · 🏆 {total.titles}</span>}
            </p>
          </div>
        </div>

        {seasons.length > 1 && (
          <div className="flex flex-wrap gap-1">
            {seasons.map(s => (
              <button
                key={s.key}
                onClick={() => setKey(s.key)}
                className={`px-2.5 py-1 rounded-lg border text-[11px] transition cursor-pointer ${
                  s.key === selected
                    ? 'border-amber-400/60 bg-[#114835] text-amber-100'
                    : 'border-amber-400/15 text-emerald-200/70 hover:text-amber-100'
                }`}
              >
                {s.label}
                {total?.seasons[s.key]?.rank ? <span className="font-mono-num opacity-80"> #{total.seasons[s.key].rank}</span> : null}
              </button>
            ))}
          </div>
        )}

        {!data && !season.error && (
          <div className="py-8 flex justify-center">
            <span className="inline-block animate-spin h-5 w-5 border-2 border-amber-300 border-t-transparent rounded-full" />
          </div>
        )}
        {season.error && !data && <p className="text-xs text-rose-400 text-center py-4">{season.error}</p>}

        {data && (
          <>
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-sm font-display font-bold text-amber-100">{data.season.label}</h3>
              <span className="text-[11px] text-emerald-200/65 font-mono-num">{seasonRange(data.season)}</span>
            </div>
            {!row ? (
              <p className="text-xs text-emerald-200/55 text-center py-3">No games in {data.season.label}.</p>
            ) : (
              <>
                <div className="grid grid-cols-4 gap-1.5 text-center">
                  <Stat label="Rank" value={`#${row.rank}`} />
                  <Stat label="Net wins" value={signed(row.net)} strong />
                  <Stat label="W–L" value={`${row.wins}–${row.losses}`} />
                  <Stat label="Win rate" value={percent(row.wins, row.games)} />
                </div>
                {values && (
                  <div>
                    <div className="text-[10px] text-emerald-200/60 mb-0.5">Net wins · one point every 3 days</div>
                    <TrendChart
                      points={data.trend.points}
                      series={[{ name: username, values, color: colors.get(username) ?? '#338ced' }]}
                      lastLabel={data.season.completed ? 'End' : 'Now'}
                    />
                  </div>
                )}
                <div className="grid grid-cols-3 gap-1.5 text-center">
                  <RoleStat label="主公" cls="text-amber-300" rec={row.roles.LORD} />
                  <RoleStat label="忠臣" cls="text-emerald-300" rec={row.roles.LOYALIST} />
                  <RoleStat label="反贼" cls="text-rose-300" rec={row.roles.REBEL} />
                </div>
                <p className="text-[10px] text-emerald-200/55 font-mono-num">
                  {row.games} games{data.season.completed ? '' : ' so far'} · a historical deal counts as 2
                </p>
                {earned && (
                  <div className="rounded-xl bg-[#051a13]/60 border border-amber-400/15 px-3 py-2 text-[11px] text-emerald-100/85 font-mono-num">
                    Championship points: <strong className="text-amber-200">{earned.total}</strong>
                    <span className="text-emerald-200/65">
                      {' '}
                      (rank {earned.rankPoints}
                      {earned.streakBonus ? ` · title streak +${earned.streakBonus}` : ''}
                      {earned.awardPoints ? ` · awards +${earned.awardPoints}` : ''})
                    </span>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="rounded-xl bg-[#0a3124]/70 border border-amber-400/10 py-1.5">
      <div className={`text-sm font-bold ${strong ? 'text-amber-300' : 'text-amber-50'}`}>{value}</div>
      <div className="text-[10px] text-emerald-200/60">{label}</div>
    </div>
  );
}

function RoleStat({ label, cls, rec }: { label: string; cls: string; rec: { games: number; wins: number } }) {
  return (
    <div className="rounded-xl bg-[#0a3124]/50 border border-amber-400/10 py-1.5">
      <div className={`text-[11px] font-bold ${cls}`}>{label}</div>
      <div className="text-xs text-amber-50 font-mono-num">
        {rec.wins}/{rec.games} <span className="text-emerald-200/65">{percent(rec.wins, rec.games)}</span>
      </div>
    </div>
  );
}
