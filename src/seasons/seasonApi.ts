import { getJson } from '../replay/replayApi';
import type { SeasonDetail, SeasonsOverview } from '../types';

export function fetchSeasons(): Promise<SeasonsOverview> {
  return getJson<SeasonsOverview>('/api/seasons', { notFound: 'Seasons are not available.' });
}

export function fetchSeason(key: string): Promise<SeasonDetail> {
  return getJson<SeasonDetail>(`/api/seasons/${encodeURIComponent(key)}`, { notFound: 'Season not found.' });
}

// Singapore time (UTC+8), which is when seasons start and end.
const SGT = 'Asia/Singapore';

export function formatDay(ms: number): string {
  return new Date(ms).toLocaleDateString('en-GB', { timeZone: SGT, day: 'numeric', month: 'short' });
}

export function formatDayTime(ms: number): string {
  return new Date(ms).toLocaleString('en-GB', {
    timeZone: SGT,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

// "13 Dec – 26 Dec"; the preseason only has an end. `end` is exclusive.
export function seasonRange(info: { start: number | null; end: number }): string {
  const last = formatDay(info.end - 1);
  return info.start === null ? `until ${last}` : `${formatDay(info.start)} – ${last}`;
}

export function signed(n: number): string {
  return n > 0 ? `+${n}` : `${n}`;
}

export function percent(wins: number, games: number): string {
  return games > 0 ? `${Math.round((wins / games) * 100)}%` : '–';
}
