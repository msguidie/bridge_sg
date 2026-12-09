import React, { useState, useEffect, useRef } from 'react';
import useGameStore, { savedUsername } from '../store/gameStore';
import { SERVER_URL, CONNECTION_CONFIG } from '../constants';
import Avatar from './Avatar';
import Standings from '../seasons/Standings';
import { useOverview } from '../seasons/seasonData';
import { signed } from '../seasons/seasonApi';
import type { Account, LiveTable } from '../types';

function seasonLine(acc: Account, label: string | undefined) {
  const s = acc.season;
  if (!s || s.games === 0) return `${label ?? 'This season'}: no games yet`;
  return `${label ?? 'Season'} · #${s.rank} · ${signed(s.net)} · ${s.wins}–${s.games - s.wins}`;
}

export default function LoginScreen() {
  const {
    connectionStatus,
    myAccount,
    connectToServer,
    login,
    resumeSession,
    switchAccount,
    enterLobby,
    openReplayBrowser,
    openProfile,
    liveTables,
    openLive,
  } = useGameStore();
  const overview = useOverview();
  const seasonLabel = overview.data?.seasons.find(s => s.key === overview.data?.current)?.label;
  const [serverUp, setServerUp] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [view, setView] = useState<'main' | 'create' | 'login'>('main');
  const [newName, setNewName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [wakeStatus, setWakeStatus] = useState('');
  const wakeAttempted = useRef(false);

  const connected = connectionStatus === 'connected' || connectionStatus === 'in_lobby';

  useEffect(() => {
    if (wakeAttempted.current) return;
    wakeAttempted.current = true;
    void wakeAndConnect();
  }, []);

  async function wakeAndConnect() {
    setLoading(true);
    setError('');
    setWakeStatus('Waking server...');

    let healthy = false;
    for (let i = 0; i < CONNECTION_CONFIG.MAX_HEALTH_CHECKS; i++) {
      try {
        const res = await fetch(`${SERVER_URL}/health`, { signal: AbortSignal.timeout(5000) });
        if (res.ok) {
          healthy = true;
          break;
        }
      } catch {
        // retry
      }
      setWakeStatus(`Waking server... (${i + 1}/${CONNECTION_CONFIG.MAX_HEALTH_CHECKS})`);
      await new Promise(r => setTimeout(r, CONNECTION_CONFIG.HEALTH_CHECK_RETRY));
    }

    if (!healthy) {
      setError('Server unreachable. Try again in a minute.');
      setWakeStatus('');
      setLoading(false);
      return;
    }
    setServerUp(true);

    setWakeStatus('Connecting...');
    try {
      await connectToServer();
      // Back from a reload: sign in as before and rejoin a running game.
      if (savedUsername()) {
        setWakeStatus('Signing in...');
        await resumeSession();
      }
      setWakeStatus('');
      await fetchAccounts();
    } catch {
      setError('Failed to connect. Try again.');
      setWakeStatus('');
    }
    setLoading(false);
  }

  async function fetchAccounts() {
    try {
      const res = await fetch(`${SERVER_URL}/api/accounts`);
      if (res.ok) {
        const data = await res.json();
        setAccounts(data);
      }
    } catch {
      // ignore
    }
  }

  async function createAccount() {
    if (!newName.trim()) return;
    setError('');
    try {
      const res = await fetch(`${SERVER_URL}/api/accounts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: newName.trim() }),
      });
      const data = await res.json();
      if (res.ok) {
        const ok = await login(data.username);
        if (ok) {
          setView('main');
          setNewName('');
        } else {
          setError('Login failed after account creation');
        }
      } else {
        setError(data.error || 'Failed to create account');
      }
    } catch {
      setError('Network error');
    }
  }

  async function handleLogin(username: string) {
    setError('');
    const ok = await login(username);
    if (!ok) setError('Login failed');
  }

  useEffect(() => {
    if (connected && view === 'login') void fetchAccounts();
  }, [connected, view]);

  const shell = (card: React.ReactNode) => (
    <div className="game-shell mahjong-felt-bg mahjong-table-frame overflow-y-auto">
      <div className="min-h-full flex flex-wrap items-center justify-center content-center gap-3 p-3 py-5">
        <div className="flex flex-col items-center gap-3 w-84 max-w-full">
          {liveTables.length > 0 && <LiveBanner tables={liveTables} onWatch={id => void openLive(id)} />}
          {card}
        </div>
        {serverUp && <Standings />}
      </div>
    </div>
  );

  if (myAccount) {
    return shell(
      <div className="bg-[#07241b]/90 rounded-2xl p-5 sm:p-7 w-full text-center space-y-3.5 border border-amber-400/25 shadow-2xl">
        <div className="flex justify-center">
          <button
            onClick={() => openProfile(myAccount.username, myAccount.avatarSeed)}
            aria-label="Open my profile"
            className="cursor-pointer rounded-lg hover:scale-105 transition"
          >
            <Avatar seed={myAccount.avatarSeed} size={56} highlight />
          </button>
        </div>
        <div>
          <h2 className="text-xl font-display font-bold text-amber-100">{myAccount.username}</h2>
          <p className="text-xs text-emerald-200/70 mt-1 font-mono-num">{seasonLine(myAccount, seasonLabel)}</p>
        </div>
        <button
          onClick={enterLobby}
          className="w-full py-2.5 bg-amber-500 hover:bg-amber-400 text-[#062118] rounded-xl font-semibold transition shadow-md text-sm cursor-pointer"
        >
          Enter Lobby
        </button>
        <button
          onClick={openReplayBrowser}
          className="w-full py-2.5 bg-emerald-800/70 hover:bg-emerald-700/80 text-amber-100 border border-amber-400/20 rounded-xl font-semibold transition text-sm cursor-pointer"
        >
          Replays
        </button>
        <button
          onClick={() => {
            switchAccount();
            setView('main');
          }}
          className="w-full py-1.5 text-emerald-200/60 hover:text-amber-200 text-xs cursor-pointer"
        >
          Switch account
        </button>
      </div>,
    );
  }

  return shell(
      <div className="bg-[#07241b]/90 rounded-2xl p-5 sm:p-7 w-full space-y-4 border border-amber-400/25 shadow-2xl">
        <div className="text-center space-y-1">
          <div className="flex justify-center gap-2 text-lg leading-none">
            <span className="text-amber-200">♠</span>
            <span className="text-rose-400">♥</span>
            <span className="text-amber-200">♣</span>
            <span className="text-rose-400">♦</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-tight text-amber-100">
            Singaporean Bridge
          </h1>
        </div>

        {!connected ? (
          <div className="space-y-3">
            {loading ? (
              <div className="text-center space-y-2 py-4">
                <span className="flex items-center justify-center gap-2">
                  <span className="animate-spin h-4 w-4 border-2 border-amber-300 border-t-transparent rounded-full" />
                  <span className="text-emerald-200/80 text-xs">{wakeStatus || 'Connecting...'}</span>
                </span>
              </div>
            ) : (
              <button
                onClick={() => void wakeAndConnect()}
                className="w-full py-2.5 bg-amber-500 hover:bg-amber-400 text-[#062118] rounded-xl font-semibold transition shadow-md text-sm cursor-pointer"
              >
                Connect to Server
              </button>
            )}
            {error && <p className="text-rose-400 text-xs text-center">{error}</p>}
          </div>
        ) : view === 'main' ? (
          <div className="space-y-2.5">
            <button
              onClick={() => setView('create')}
              className="w-full py-2.5 bg-amber-500 hover:bg-amber-400 text-[#062118] rounded-xl font-semibold transition shadow-md text-sm cursor-pointer"
            >
              Create Account
            </button>
            <button
              onClick={() => {
                setView('login');
                void fetchAccounts();
              }}
              className="w-full py-2.5 bg-emerald-800/70 hover:bg-emerald-700/80 text-amber-100 border border-amber-400/20 rounded-xl font-semibold transition text-sm cursor-pointer"
            >
              Login
            </button>
            <button
              onClick={openReplayBrowser}
              className="w-full py-2.5 bg-[#0b3527]/85 hover:bg-[#124936] text-amber-100 border border-amber-400/20 rounded-xl font-semibold transition text-sm cursor-pointer"
            >
              Replays
            </button>
          </div>
        ) : view === 'create' ? (
          <div className="space-y-2.5">
            <input
              type="text"
              placeholder="Enter username"
              value={newName}
              maxLength={16}
              onChange={e => setNewName(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && void createAccount()}
              className="w-full px-3.5 py-2 bg-[#051a13] border border-emerald-700/60 rounded-xl outline-none focus:ring-2 ring-amber-400/50 placeholder-emerald-200/40 text-amber-50 text-sm"
              autoFocus
            />
            <button
              onClick={() => void createAccount()}
              className="w-full py-2.5 bg-amber-500 hover:bg-amber-400 text-[#062118] rounded-xl font-semibold transition shadow-md text-sm cursor-pointer"
            >
              Create
            </button>
            <button
              onClick={() => {
                setError('');
                setView('main');
              }}
              className="w-full py-1.5 text-emerald-200/60 hover:text-amber-200 text-xs cursor-pointer"
            >
              Back
            </button>
            {error && <p className="text-rose-400 text-xs text-center">{error}</p>}
          </div>
        ) : (
          <div className="space-y-2.5">
            <p className="text-xs text-emerald-200/70 text-center">Select account:</p>
            <div className="max-h-48 overflow-y-auto space-y-1.5 pr-0.5">
              {accounts.map(acc => {
                return (
                  <button
                    key={acc.username}
                    onClick={() => void handleLogin(acc.username)}
                    className="w-full flex items-center gap-3 px-3 py-2 bg-[#0a3124]/80 hover:bg-[#114835] rounded-xl transition border border-amber-400/15 cursor-pointer"
                  >
                    <Avatar seed={acc.avatarSeed} size={30} />
                    <div className="text-left flex-1 min-w-0">
                      <div className="font-medium text-sm text-amber-100 truncate">{acc.username}</div>
                      <div className="text-[11px] text-emerald-200/60 font-mono-num">
                        {seasonLine(acc, seasonLabel)}
                      </div>
                    </div>
                  </button>
                );
              })}
              {accounts.length === 0 && (
                <p className="text-emerald-200/50 text-center text-xs py-4">No accounts yet</p>
              )}
            </div>
            <button
              onClick={() => {
                setError('');
                setView('main');
              }}
              className="w-full py-1.5 text-emerald-200/60 hover:text-amber-200 text-xs cursor-pointer"
            >
              Back
            </button>
            {error && <p className="text-rose-400 text-xs text-center">{error}</p>}
          </div>
        )}
      </div>,
  );
}

// Shown on the home screen while a table is playing; anyone can watch.
function LiveBanner({ tables, onWatch }: { tables: LiveTable[]; onWatch: (roomId: string) => void }) {
  return (
    <div className="w-full space-y-1.5">
      {tables.map(t => (
        <button
          key={t.roomId}
          onClick={() => onWatch(t.roomId)}
          className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-rose-950/80 hover:bg-rose-900/90 border border-rose-400/40 shadow-xl transition cursor-pointer text-left"
        >
          <span className="relative flex h-2.5 w-2.5 flex-shrink-0">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-500" />
          </span>
          <span className="flex-1 min-w-0">
            <span className="block text-xs font-bold text-rose-100">
              正在直播{t.rematch ? ' · 历史牌局' : ''}
            </span>
            <span className="block text-[11px] text-rose-100/75 truncate">{t.players.map(p => p.username).join(' · ')}</span>
          </span>
          <span className="text-xs font-semibold text-rose-50 bg-rose-500/80 rounded-lg px-2.5 py-1 flex-shrink-0">Watch</span>
        </button>
      ))}
    </div>
  );
}
