import { useEffect, useState } from 'react';
import { fetchSeason, fetchSeasons } from './seasonApi';
import type { SeasonDetail, SeasonsOverview } from '../types';

// Small shared cache: the home screen, the profile and the season views ask
// for the same data; a fresh answer (< 15 s) is reused, an older one refetched.
const MAX_AGE_MS = 15000;

interface Entry<T> {
  at: number;
  promise: Promise<T>;
  value?: T;
}

let overview: Entry<SeasonsOverview> | null = null;
const details = new Map<string, Entry<SeasonDetail>>();

function cached<T>(entry: Entry<T> | null | undefined, load: () => Promise<T>, store: (e: Entry<T> | null) => void): Promise<T> {
  if (entry && Date.now() - entry.at < MAX_AGE_MS) return entry.promise;
  const next: Entry<T> = { at: Date.now(), promise: load(), value: entry?.value };
  next.promise.then(
    value => {
      next.value = value;
    },
    () => store(entry?.value !== undefined ? { ...entry, at: 0 } : null),
  );
  store(next);
  return next.promise;
}

export function loadOverview(): Promise<SeasonsOverview> {
  return cached(overview, fetchSeasons, e => (overview = e));
}

export function loadSeason(key: string): Promise<SeasonDetail> {
  return cached(details.get(key), () => fetchSeason(key), e => (e ? details.set(key, e) : details.delete(key)));
}

export function forgetSeasons() {
  overview = null;
  details.clear();
}

interface Loaded<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
}

function useLoaded<T>(key: string | null, load: (key: string) => Promise<T>, peek: (key: string) => T | undefined): Loaded<T> {
  const [state, setState] = useState<Loaded<T>>(() => ({
    data: key ? peek(key) ?? null : null,
    error: null,
    loading: !!key,
  }));
  useEffect(() => {
    if (!key) {
      setState({ data: null, error: null, loading: false });
      return;
    }
    let live = true;
    setState({ data: peek(key) ?? null, error: null, loading: true });
    load(key).then(
      data => live && setState({ data, error: null, loading: false }),
      err =>
        live &&
        setState(s => ({ data: s.data, error: err instanceof Error ? err.message : 'Failed to load', loading: false })),
    );
    return () => {
      live = false;
    };
  }, [key]);
  return state;
}

export function useOverview(refreshKey: unknown = 0): Loaded<SeasonsOverview> {
  return useLoaded(`overview:${String(refreshKey)}`, () => loadOverview(), () => overview?.value);
}

export function useSeason(key: string | null): Loaded<SeasonDetail> {
  return useLoaded(key, k => loadSeason(k), k => details.get(k)?.value);
}

// "ends in 3 days" / "ends in 5 h"
export function endsIn(end: number, now: number): string {
  const ms = end - now;
  if (ms <= 0) return 'ended';
  const hours = Math.ceil(ms / 3600000);
  if (hours < 48) return `ends in ${hours} h`;
  return `ends in ${Math.ceil(ms / 86400000)} days`;
}
