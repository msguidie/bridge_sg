import { useEffect } from 'react';
import useGameStore from '../store/gameStore';

// A page that stays open (a background tab, or the game saved to a phone's home
// screen) keeps running the code it first loaded, so after a deploy it still
// shows the old screens. When the page comes back to the foreground, and every
// 10 minutes, look at the live index.html: if it now loads a different bundle,
// reload, but only on screens where that interrupts nothing.

const BUNDLE_RE = /assets\/(index-[\w-]+\.js)/;
const CHECK_EVERY_MS = 10 * 60 * 1000;
const TRIED_KEY = 'sgb.reloadedFor';

function runningBundle(): string | null {
  const script = document.querySelector<HTMLScriptElement>('script[type="module"][src*="assets/index-"]');
  return BUNDLE_RE.exec(script?.src ?? '')?.[1] ?? null;
}

async function liveBundle(): Promise<string | null> {
  try {
    const res = await fetch(`/?v=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return null;
    return BUNDLE_RE.exec(await res.text())?.[1] ?? null;
  } catch {
    return null;
  }
}

function safeToReload(): boolean {
  const { appPhase, lobbyStarting, lobbyPlayers, myAccount } = useGameStore.getState();
  if (appPhase === 'LOGIN' || appPhase === 'REPLAY_BROWSER') return true;
  if (appPhase !== 'WAITING_ROOM' || lobbyStarting) return false;
  // Not while you are Ready: reloading drops you from the table and clears your Ready.
  return !lobbyPlayers.find(p => p.username === myAccount?.username)?.ready;
}

function readTried(): string | null {
  try {
    return sessionStorage.getItem(TRIED_KEY);
  } catch {
    return null;
  }
}

function writeTried(bundle: string) {
  try {
    sessionStorage.setItem(TRIED_KEY, bundle);
  } catch {
    // Private mode: the check below still runs at most once per new bundle per page
  }
}

export function useAutoUpdate() {
  useEffect(() => {
    if (import.meta.env.DEV) return;
    const running = runningBundle();
    if (!running) return;
    let pending: string | null = null;

    const reloadIfSafe = () => {
      if (!pending || !safeToReload()) return;
      // Reloaded once for this version and still on the old one (an app or proxy
      // serving a stale copy): stop instead of reloading in a loop.
      if (readTried() === pending) return;
      writeTried(pending);
      window.location.reload();
    };
    const check = async () => {
      const live = await liveBundle();
      if (live && live !== running && live !== pending) {
        pending = live;
        reloadIfSafe();
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check();
    };

    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(() => void check(), CHECK_EVERY_MS);
    // A version found mid-game loads once you are back in the lobby or on the login screen.
    const unsubscribe = useGameStore.subscribe(reloadIfSafe);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
      unsubscribe();
    };
  }, []);
}
