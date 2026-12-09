import React, { useMemo, useRef, useState } from 'react';
import { useElementWidth } from '../components/Table';
import { formatDay, formatDayTime, signed } from './seasonApi';

// Net wins over a season, one point every 3 days. Colors are the validated
// dark categorical palette (checked against the #07241b card); a player keeps
// one color for the whole season (order of first game), whatever the ranks do.
export const SERIES_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
const OVERFLOW_COLOR = '#6f8079'; // a 9th player is drawn in gray, never a made-up hue
const SURFACE = '#07241b';
const INK = '#fef3c7';
const INK_2 = 'rgba(167,243,208,0.72)';
const GRID = 'rgba(167,243,208,0.10)';
const BASELINE = 'rgba(167,243,208,0.38)';

export function seriesColors(names: string[]): Map<string, string> {
  return new Map(names.map((name, i) => [name, SERIES_COLORS[i] ?? OVERFLOW_COLOR]));
}

export interface TrendSeries {
  name: string;
  values: number[];
  color: string;
}

function niceStep(raw: number): number {
  const target = Math.max(raw, 1);
  const pow = 10 ** Math.floor(Math.log10(target));
  for (const m of [1, 2, 5, 10]) if (m * pow >= target) return m * pow;
  return 10 * pow;
}

export default function TrendChart({
  points,
  series,
  lastLabel,
  focus = null,
  height = 172,
}: {
  points: number[];
  series: TrendSeries[];
  lastLabel: string; // "Now" while the season runs, "End" after
  focus?: string | null; // one player stands out, the rest step back
  height?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const width = useElementWidth(ref);
  const [hover, setHover] = useState<number | null>(null);
  const single = series.length === 1;
  const last = points.length - 1;

  const padL = 30;
  const padR = single ? 34 : 14;
  const padT = 12;
  const padB = 24;
  const plotW = Math.max(40, width - padL - padR);
  const plotH = height - padT - padB;

  const scale = useMemo(() => {
    const values = series.flatMap(s => s.values);
    let lo = Math.min(0, ...values);
    let hi = Math.max(0, ...values);
    if (lo === hi) {
      lo -= 1;
      hi += 1;
    }
    const step = niceStep((hi - lo) / 4);
    lo = Math.floor(lo / step) * step;
    hi = Math.ceil(hi / step) * step;
    const ticks: number[] = [];
    for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(v);
    return { lo, hi, ticks };
  }, [series]);

  const t0 = points[0] ?? 0;
  const span = Math.max(1, (points[last] ?? 0) - t0);
  const x = (i: number) => (last <= 0 ? padL + plotW / 2 : padL + ((points[i] - t0) / span) * plotW);
  const y = (v: number) => padT + ((scale.hi - v) / (scale.hi - scale.lo)) * plotH;

  const labelFor = (i: number) => (i === last && i > 0 ? lastLabel : formatDay(points[i]));
  const longLabelFor = (i: number) =>
    i === last && i > 0 ? (lastLabel === 'Now' ? 'Now' : 'Season end') : `To ${formatDayTime(points[i])}`;
  // Skip a date label that would run into the next one (the last gap can be short).
  const showXLabel = (i: number) => i === last || i === 0 || x(last) - x(i) >= 46;

  const pick = (clientX: number) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box || points.length === 0) return;
    const px = clientX - box.left;
    let best = 0;
    for (let i = 1; i < points.length; i++) if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
    setHover(best);
  };

  const rows =
    hover === null
      ? []
      : series
          .map(s => ({ name: s.name, color: s.color, value: s.values[hover] ?? 0 }))
          .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  const tipLeft = hover === null ? 0 : Math.min(Math.max(x(hover) - 70, 0), Math.max(0, width - 150));

  return (
    <div className="space-y-1.5">
      <div ref={ref} className="relative w-full select-none" style={{ height }}>
        {width > 0 && (
          <svg width={width} height={height} className="block overflow-visible" role="img" aria-label="Net wins over the season">
            {scale.ticks.map(v => (
              <g key={v}>
                <line x1={padL} x2={padL + plotW} y1={y(v)} y2={y(v)} stroke={v === 0 ? BASELINE : GRID} strokeWidth={1} />
                <text
                  x={padL - 6}
                  y={y(v)}
                  dy="0.32em"
                  textAnchor="end"
                  fontSize={10}
                  fill={INK_2}
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {v > 0 ? `+${v}` : v}
                </text>
              </g>
            ))}
            {points.map((_, i) =>
              showXLabel(i) ? (
                <text
                  key={i}
                  x={x(i)}
                  y={height - 6}
                  textAnchor={i === 0 && last > 0 ? 'start' : i === last && last > 0 ? 'end' : 'middle'}
                  fontSize={10}
                  fill={INK_2}
                >
                  {labelFor(i)}
                </text>
              ) : null,
            )}
            {hover !== null && (
              <line x1={x(hover)} x2={x(hover)} y1={padT} y2={padT + plotH} stroke={BASELINE} strokeWidth={1} />
            )}
            {series.map(s => {
              const dim = focus !== null && focus !== s.name;
              const d = s.values.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
              return (
                <g key={s.name} opacity={dim ? 0.22 : 1}>
                  <path d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                  {(single ? s.values.map((_, i) => i) : [last]).map(i => (
                    <circle key={i} cx={x(i)} cy={y(s.values[i] ?? 0)} r={4} fill={s.color} stroke={SURFACE} strokeWidth={2} />
                  ))}
                </g>
              );
            })}
            {single && last >= 0 && (
              <text
                x={x(last) + 8}
                y={y(series[0].values[last] ?? 0)}
                dy="0.32em"
                fontSize={12}
                fontWeight={700}
                fill={INK}
              >
                {signed(series[0].values[last] ?? 0)}
              </text>
            )}
          </svg>
        )}
        <div
          className="absolute inset-0 cursor-crosshair outline-none focus-visible:ring-2 ring-amber-400/50 rounded"
          tabIndex={0}
          aria-label="Move through the points with the arrow keys"
          onPointerMove={e => pick(e.clientX)}
          onPointerDown={e => pick(e.clientX)}
          onPointerLeave={e => {
            if (e.pointerType === 'mouse') setHover(null);
          }}
          onBlur={() => setHover(null)}
          onKeyDown={e => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            const from = hover ?? (e.key === 'ArrowLeft' ? last + 1 : -1);
            setHover(Math.min(last, Math.max(0, from + (e.key === 'ArrowLeft' ? -1 : 1))));
          }}
        />
        {hover !== null && (
          <div
            className="absolute pointer-events-none z-10 rounded-lg border border-amber-400/25 bg-[#041510]/95 px-2.5 py-1.5 shadow-xl"
            style={{ left: tipLeft, top: 2, minWidth: 140 }}
          >
            <div className="text-[10px] text-emerald-200/70 mb-0.5">{longLabelFor(hover)}</div>
            {rows.map(r => (
              <div key={r.name} className="flex items-center gap-1.5 text-[11px] leading-snug">
                <span className="inline-block w-3 h-0.5 rounded-full flex-shrink-0" style={{ background: r.color }} />
                <strong className="font-mono-num text-amber-50 w-7">{signed(r.value)}</strong>
                <span className="text-emerald-100/80 truncate max-w-[110px]">{r.name}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <details className="text-[11px] text-emerald-200/70">
        <summary className="cursor-pointer select-none hover:text-amber-200 w-fit">Show as table</summary>
        <div className="overflow-x-auto mt-1">
          <table className="font-mono-num border-collapse">
            <thead>
              <tr>
                <th className="text-left font-normal pr-3 py-0.5 sticky left-0 bg-[#07241b]">Player</th>
                {points.map((_, i) => (
                  <th key={i} className="font-normal px-1.5 py-0.5 whitespace-nowrap text-right">
                    {labelFor(i)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {series.map(s => (
                <tr key={s.name} className="border-t border-amber-400/10">
                  <td className="pr-3 py-0.5 text-amber-50 whitespace-nowrap sticky left-0 bg-[#07241b]">{s.name}</td>
                  {s.values.map((v, i) => (
                    <td key={i} className="px-1.5 py-0.5 text-right text-amber-100/90">
                      {signed(v)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
