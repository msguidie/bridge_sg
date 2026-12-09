import React, { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import Avatar from '../components/Avatar';
import useGameStore from '../store/gameStore';
import TrendChart, { seriesColors } from './TrendChart';
import { endsIn, useOverview, useSeason } from './seasonData';
import { percent, seasonRange, signed } from './seasonApi';
import type { SeasonAwards, SeasonDetail, SeasonInfo, StandingRow } from '../types';

// Home screen: this season's standings (or everyone's trend), the
// championship points table and the finished seasons.

type Tab = 'season' | 'totals' | 'past';

const tabClass = (active: boolean) =>
  `flex-1 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
    active ? 'bg-amber-500 text-[#062118]' : 'text-emerald-200/75 hover:text-amber-100 hover:bg-[#0b3527]'
  }`;

export default function Standings() {
  const [tab, setTab] = useState<Tab>('season');
  const overview = useOverview();
  const current = overview.data?.seasons.find(s => s.key === overview.data?.current) ?? null;

  return (
    <div className="bg-[#07241b]/92 rounded-2xl p-3 sm:p-4 w-[30rem] max-w-full border border-amber-400/25 shadow-2xl space-y-2.5">
      <div className="flex gap-1 bg-[#051a13]/70 p-1 rounded-xl">
        <button className={tabClass(tab === 'season')} onClick={() => setTab('season')}>
          This Season
        </button>
        <button className={tabClass(tab === 'totals')} onClick={() => setTab('totals')}>
          Championship
        </button>
        <button className={tabClass(tab === 'past')} onClick={() => setTab('past')}>
          Past Seasons
        </button>
      </div>

      {overview.error && !overview.data && <p className="text-xs text-rose-400 text-center py-4">{overview.error}</p>}
      {!overview.data && !overview.error && <Spinner />}

      {overview.data && tab === 'season' && current && <SeasonPanel info={current} />}
      {overview.data && tab === 'totals' && <TotalsPanel />}
      {overview.data && tab === 'past' && <PastPanel seasons={overview.data.seasons.filter(s => s.completed)} />}
    </div>
  );
}

function Spinner() {
  return (
    <div className="py-6 flex justify-center">
      <span className="inline-block animate-spin h-5 w-5 border-2 border-amber-300 border-t-transparent rounded-full" />
    </div>
  );
}

function SeasonHeader({ info, now }: { info: SeasonInfo; now: number }) {
  return (
    <div className="space-y-0.5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-base font-display font-bold text-amber-100">{info.label}</h3>
        <span className="text-[11px] text-emerald-200/70 font-mono-num">
          {seasonRange(info)} · {info.completed ? 'final' : endsIn(info.end, now)}
        </span>
      </div>
      {info.preseason && (
        <p className="text-[11px] text-amber-200/80">Rehearsal: ranked, but no championship points. S1 starts 13 Dec.</p>
      )}
    </div>
  );
}

// Standings + everyone's trend for one season (the running one or a finished one).
export function SeasonPanel({ info }: { info: SeasonInfo }) {
  const season = useSeason(info.key);
  const [view, setView] = useState<'table' | 'trend'>('table');
  const data = season.data;

  return (
    <div className="space-y-2">
      <SeasonHeader info={data?.season ?? info} now={data?.now ?? Date.now()} />
      <div className="flex gap-1 text-[11px]">
        {(['table', 'trend'] as const).map(v => (
          <button
            key={v}
            onClick={() => setView(v)}
            className={`px-2.5 py-1 rounded-lg border transition cursor-pointer ${
              view === v
                ? 'border-amber-400/60 bg-[#114835] text-amber-100'
                : 'border-amber-400/15 text-emerald-200/70 hover:text-amber-100'
            }`}
          >
            {v === 'table' ? 'Standings' : 'Everyone’s trend'}
          </button>
        ))}
      </div>
      {!data && !season.error && <Spinner />}
      {season.error && !data && <p className="text-xs text-rose-400 text-center py-3">{season.error}</p>}
      {data && view === 'table' && (
        <>
          <StandingsTable rows={data.rows} points={data.points?.points ?? null} />
          <AwardsList awards={data.awards} final={data.season.completed} />
        </>
      )}
      {data && view === 'trend' && <EveryoneTrend data={data} />}
    </div>
  );
}

export function StandingsTable({
  rows,
  points,
}: {
  rows: StandingRow[];
  points: Record<string, { total: number }> | null; // championship points, once a real season is over
}) {
  const openProfile = useGameStore(s => s.openProfile);
  const me = useGameStore(s => s.myAccount?.username);
  if (rows.length === 0) {
    return <p className="text-xs text-emerald-200/55 text-center py-4">No games this season yet</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs font-mono-num border-separate border-spacing-y-0.5">
        <thead>
          <tr className="text-[10px] text-emerald-200/60">
            <th className="text-left font-normal pl-1 w-6">#</th>
            <th className="text-left font-normal">Player</th>
            <th className="text-right font-normal px-1.5">Net</th>
            <th className="text-right font-normal px-1.5">W–L</th>
            <th className="text-right font-normal px-1.5">Win%</th>
            <th className="text-right font-normal px-1.5">Games</th>
            {points && <th className="text-right font-normal pl-1.5 pr-1">Pts</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr
              key={r.username}
              onClick={() => openProfile(r.username)}
              className={`cursor-pointer transition ${
                r.username === me ? 'bg-[#114835]/90' : 'bg-[#0a3124]/60 hover:bg-[#114835]/70'
              }`}
            >
              <td className="pl-1.5 py-1 rounded-l-lg text-amber-300 font-bold">{r.rank}</td>
              <td className="py-1">
                <span className="flex items-center gap-1.5 min-w-0">
                  <Avatar seed={r.avatarSeed} size={20} />
                  <span className="text-amber-50 font-sans font-medium truncate max-w-[120px]">{r.username}</span>
                </span>
              </td>
              <td className={`text-right px-1.5 font-bold ${r.net > 0 ? 'text-amber-300' : r.net < 0 ? 'text-rose-300' : 'text-emerald-100/70'}`}>
                {signed(r.net)}
              </td>
              <td className="text-right px-1.5 text-emerald-100/80">
                {r.wins}–{r.losses}
              </td>
              <td className="text-right px-1.5 text-emerald-100/80">{percent(r.wins, r.games)}</td>
              <td className={`text-right px-1.5 text-emerald-100/80 ${points ? '' : 'rounded-r-lg'}`}>{r.games}</td>
              {points && (
                <td className="text-right pl-1.5 pr-2 rounded-r-lg text-amber-200 font-bold">{points[r.username]?.total ?? 0}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function names(list: string[]) {
  return list.join(', ');
}

export function AwardsList({ awards, final }: { awards: SeasonAwards; final: boolean }) {
  const role = (a: SeasonAwards['bestLord']) =>
    a ? (
      <>
        <strong className="text-amber-100">{names(a.players)}</strong>{' '}
        <span className="font-mono-num text-emerald-200/70">
          {a.wins}/{a.games} ({percent(a.wins, a.games)})
        </span>
      </>
    ) : (
      <span className="text-emerald-200/50">nobody with 10+ games yet</span>
    );
  return (
    <div className="rounded-xl bg-[#051a13]/60 border border-amber-400/10 px-3 py-2 space-y-0.5 text-[11px]">
      <div className="text-[10px] text-emerald-200/60 uppercase tracking-wide">{final ? 'Awards' : 'Awards so far'}</div>
      <div>
        <span className="text-amber-300 font-bold">最佳主公</span> {role(awards.bestLord)}
      </div>
      <div>
        <span className="text-emerald-300 font-bold">最佳忠臣</span> {role(awards.bestLoyalist)}
      </div>
      <div>
        <span className="text-amber-200 font-bold">局数最多</span>{' '}
        {awards.mostGames ? (
          <>
            <strong className="text-amber-100">{names(awards.mostGames.players)}</strong>{' '}
            <span className="font-mono-num text-emerald-200/70">{awards.mostGames.games} games</span>
          </>
        ) : (
          <span className="text-emerald-200/50">–</span>
        )}
      </div>
    </div>
  );
}

function trendLastLabel(data: SeasonDetail) {
  return data.season.completed ? 'End' : 'Now';
}

// 全员走势榜: everyone's net wins on one chart; tap a name to pick a line out.
export function EveryoneTrend({ data }: { data: SeasonDetail }) {
  const [focus, setFocus] = useState<string | null>(null);
  const names = Object.keys(data.trend.series);
  const colors = useMemo(() => seriesColors(names), [data]);
  if (names.length === 0) {
    return <p className="text-xs text-emerald-200/55 text-center py-4">No games this season yet</p>;
  }
  const finalNet = (n: string) => data.trend.series[n][data.trend.series[n].length - 1] ?? 0;
  const ordered = [...names].sort((a, b) => finalNet(b) - finalNet(a) || a.localeCompare(b));
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-[11px]">
        {ordered.map(n => (
          <button
            key={n}
            onClick={() => setFocus(f => (f === n ? null : n))}
            className={`flex items-center gap-1 cursor-pointer transition ${
              focus && focus !== n ? 'opacity-40' : ''
            }`}
          >
            <span className="inline-block w-3 h-0.5 rounded-full" style={{ background: colors.get(n) }} />
            <span className="text-amber-50">{n}</span>
            <span className="font-mono-num text-emerald-200/70">{signed(finalNet(n))}</span>
          </button>
        ))}
      </div>
      <TrendChart
        points={data.trend.points}
        series={names.map(n => ({ name: n, values: data.trend.series[n], color: colors.get(n)! }))}
        lastLabel={trendLastLabel(data)}
        focus={focus}
        height={190}
      />
      <p className="text-[10px] text-emerald-200/50">Net wins, one point every 3 days (Singapore time).</p>
    </div>
  );
}

function TotalsPanel() {
  const overview = useOverview();
  const openProfile = useGameStore(s => s.openProfile);
  const rows = overview.data?.totals ?? [];
  return (
    <div className="space-y-2">
      <p className="text-[11px] text-emerald-200/75 leading-relaxed">
        Points are given when a season ends: <span className="font-mono-num text-amber-200">25 18 15 12 10 8 6 4 2 1</span>{' '}
        by rank · back-to-back champion <span className="font-mono-num text-amber-200">+5</span>, third title in a row{' '}
        <span className="font-mono-num text-amber-200">+10</span>, then <span className="font-mono-num text-amber-200">+15</span> ·{' '}
        最佳主公 <span className="font-mono-num text-amber-200">+2</span> · 最佳忠臣{' '}
        <span className="font-mono-num text-amber-200">+2</span> · 局数最多 <span className="font-mono-num text-amber-200">+1</span>
      </p>
      {rows.length === 0 ? (
        <p className="text-xs text-emerald-200/55 text-center py-4">The first points are given when S1 ends (26 Dec).</p>
      ) : (
        <table className="w-full text-xs font-mono-num border-separate border-spacing-y-0.5">
          <thead>
            <tr className="text-[10px] text-emerald-200/60">
              <th className="text-left font-normal pl-1 w-6">#</th>
              <th className="text-left font-normal">Player</th>
              <th className="text-right font-normal px-1.5">Titles</th>
              <th className="text-right font-normal pl-1.5 pr-1">Points</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.username} onClick={() => openProfile(r.username)} className="cursor-pointer bg-[#0a3124]/60 hover:bg-[#114835]/70">
                <td className="pl-1.5 py-1 rounded-l-lg text-amber-300 font-bold">{r.rank}</td>
                <td className="py-1">
                  <span className="flex items-center gap-1.5">
                    <Avatar seed={r.avatarSeed} size={20} />
                    <span className="text-amber-50 font-sans font-medium truncate max-w-[140px]">{r.username}</span>
                  </span>
                </td>
                <td className="text-right px-1.5 text-amber-200">{r.titles > 0 ? `🏆 ${r.titles}` : '–'}</td>
                <td className="text-right pl-1.5 pr-2 rounded-r-lg text-amber-100 font-bold">{r.points}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function PastPanel({ seasons }: { seasons: SeasonInfo[] }) {
  const [open, setOpen] = useState<SeasonInfo | null>(null);
  if (seasons.length === 0) {
    return <p className="text-xs text-emerald-200/55 text-center py-4">No season has finished yet.</p>;
  }
  return (
    <div className="space-y-1.5">
      {seasons.map(s => (
        <button
          key={s.key}
          onClick={() => setOpen(s)}
          className="w-full text-left px-3 py-2 bg-[#0a3124]/70 hover:bg-[#114835] rounded-xl border border-amber-400/15 transition cursor-pointer"
        >
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-display font-bold text-amber-100">{s.label}</span>
            <span className="text-[11px] text-emerald-200/65 font-mono-num">
              {seasonRange(s)} · {s.games ?? 0} games
            </span>
          </div>
          <div className="text-[11px] text-emerald-200/80 mt-0.5">
            {s.champions && s.champions.length > 0 ? (
              <>
                {s.preseason ? 'Top' : '🏆 Champion'}: <strong className="text-amber-200">{s.champions.join(', ')}</strong>
              </>
            ) : (
              'No games'
            )}
          </div>
        </button>
      ))}
      {open && <SeasonModal info={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

export function SeasonModal({ info, onClose }: { info: SeasonInfo; onClose: () => void }) {
  return (
    <div className="fixed inset-0 bg-black/65 z-50 flex items-center justify-center p-3" onClick={onClose}>
      <div
        className="relative bg-[#07241b] border border-amber-400/35 rounded-2xl p-4 sm:p-5 w-[32rem] max-w-full max-h-[calc(100dvh-1.5rem)] overflow-y-auto shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          aria-label="Close"
          className="absolute top-3 right-3 text-emerald-200/60 hover:text-amber-200 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
        <SeasonPanel info={info} />
      </div>
    </div>
  );
}
