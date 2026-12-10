import React from 'react';
import useGameStore from '../store/gameStore';
import Avatar from './Avatar';

// A table switch: flipping it cancels everyone's Ready.
function Switch({
  label,
  hint,
  on,
  disabled = false,
  onChange,
}: {
  label: string;
  hint: string;
  on: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className="w-full flex items-center gap-3 px-3.5 py-2 rounded-xl bg-[#0a3124]/65 border border-amber-400/10 text-left transition enabled:hover:bg-[#0d3b2b] enabled:cursor-pointer disabled:opacity-50"
    >
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-medium text-amber-50">{label}</span>
        <span className="block text-[11px] text-emerald-200/60">{hint}</span>
      </span>
      <span
        className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full transition ${on ? 'bg-amber-500' : 'bg-[#062118] border border-amber-400/25'}`}
      >
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full shadow transition-all ${on ? 'left-[18px] bg-[#062118]' : 'left-0.5 bg-emerald-200/60'}`}
        />
      </span>
    </button>
  );
}

export default function WaitingRoom() {
  const {
    lobbyPlayers,
    lobbyOptions,
    lobbyStarting,
    rematchPool,
    myAccount,
    toggleReady,
    leaveLobby,
    setTableOption,
    toggleAnon,
    openProfile,
  } = useGameStore();

  const me = lobbyPlayers.find(p => p.username === myAccount?.username);
  const allReady = lobbyPlayers.length === 4 && lobbyPlayers.every(p => p.ready);
  const waitingCount = lobbyPlayers.filter(p => !p.ready).length;
  const anonymousMe = lobbyOptions.anonymous || !!me?.anon;

  return (
    <div className="game-shell mahjong-felt-bg mahjong-table-frame flex items-center justify-center p-2 sm:p-4">
      {/* Phones on their side: players on the left, switches and Ready on the right, so nothing hides below.
          Elsewhere the two column wrappers are display: contents and the card looks as before. */}
      <div className="bg-[#07241b]/92 rounded-2xl p-4 sm:p-6 short:p-3 w-96 short:w-[46rem] max-w-full short:flex short:gap-3 border border-amber-400/25 shadow-2xl max-h-[calc(100dvh-1rem)] overflow-y-auto">
        <div className="contents short:block short:flex-1 short:min-w-0 space-y-3 sm:space-y-4 short:space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-display font-bold text-amber-100">Lobby</h2>
            <span className="text-xs font-mono-num text-emerald-200/70">
              {lobbyPlayers.length} / 4 players
            </span>
          </div>

          {/* 4 Player slots */}
          <div className="space-y-1.5 mb-3 sm:mb-4 short:mb-0">
            {lobbyPlayers.map(p => (
              <div
                key={p.username}
                className={`flex items-center gap-3 px-3.5 py-2 rounded-xl transition border ${
                  p.username === myAccount?.username
                    ? 'bg-[#114835]/90 border-amber-400/35'
                    : 'bg-[#0a3124]/65 border-amber-400/10'
                }`}
              >
                <button
                  onClick={() => openProfile(p.username, p.avatarSeed)}
                  aria-label={`Open ${p.username}'s profile`}
                  className="cursor-pointer rounded-lg flex-shrink-0"
                >
                  <Avatar seed={p.avatarSeed} size={32} highlight={p.ready} />
                </button>
                <div className="flex-1 min-w-0">
                  <span className="font-medium text-sm text-amber-50 truncate block">
                    {p.username}
                  </span>
                  {(lobbyOptions.anonymous || p.anon) && (
                    <span className="text-[10px] text-emerald-200/60">plays anonymously</span>
                  )}
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  <span
                    className={`text-xs font-medium ${
                      p.ready ? 'text-emerald-300' : 'text-emerald-200/45'
                    }`}
                  >
                    {p.ready ? '✓ Ready' : 'Not Ready'}
                  </span>
                </div>
              </div>
            ))}
            {lobbyPlayers.length === 0 && (
              <p className="text-emerald-200/50 text-center py-3 text-xs">Waiting for players...</p>
            )}
          </div>
        </div>

        <div className="contents short:block short:flex-1 short:min-w-0 space-y-3 sm:space-y-4 short:space-y-1.5">
          <div className="space-y-1.5">
            <Switch
              label="Historical deal"
              hint={
                rematchPool > 0
                  ? 'Replay the cards of a random past game · wins and losses count ×2'
                  : 'Unlocks after more than 20 games'
              }
              on={lobbyOptions.rematch}
              disabled={lobbyStarting || (!lobbyOptions.rematch && rematchPool === 0)}
              onChange={value => setTableOption('rematch', value)}
            />
            <Switch
              label="Everyone anonymous"
              hint="All four play as P1–P4; names are shown when the game ends"
              on={lobbyOptions.anonymous}
              disabled={lobbyStarting}
              onChange={value => setTableOption('anonymous', value)}
            />
            <p className="text-[10px] text-emerald-200/50 text-center">Changing a switch cancels everyone's Ready.</p>
          </div>

          <div className="text-center min-h-[18px]">
            {lobbyStarting ? (
              <span className="text-amber-300 text-xs font-semibold animate-pulse">
                Dealing a historical game...
              </span>
            ) : allReady ? (
              <span className="text-amber-300 text-xs font-semibold animate-pulse">
                Starting game...
              </span>
            ) : lobbyPlayers.length < 4 ? (
              <span className="text-emerald-200/60 text-xs">
                Waiting for {4 - lobbyPlayers.length} more player{4 - lobbyPlayers.length > 1 ? 's' : ''} (strictly 4 players)
              </span>
            ) : waitingCount > 0 ? (
              <span className="text-emerald-200/60 text-xs">
                Waiting for {waitingCount} player{waitingCount > 1 ? 's' : ''} to ready up
              </span>
            ) : null}
          </div>

          {/* Stays in view when the card scrolls (phones on their side) */}
          <div className="sticky -bottom-4 sm:-bottom-6 short:-bottom-3 pt-2 short:pt-1 pb-4 sm:pb-6 short:pb-3 -mb-4 sm:-mb-6 short:-mb-3 bg-[#07241b] space-y-1.5">
            <div className="flex gap-2">
              <button
                onClick={leaveLobby}
                className="px-4 py-2.5 rounded-xl text-xs font-medium text-emerald-200/70 hover:text-amber-100 bg-[#0b3527]/70 border border-amber-400/15 transition cursor-pointer"
              >
                Leave Lobby
              </button>
              <button
                onClick={toggleReady}
                disabled={lobbyStarting}
                className={`flex-1 py-2.5 rounded-xl font-semibold transition text-sm shadow-md cursor-pointer disabled:opacity-60 ${
                  me?.ready
                    ? 'bg-emerald-800/80 hover:bg-emerald-700 text-amber-100 border border-amber-400/25'
                    : 'bg-amber-500 hover:bg-amber-400 text-[#062118]'
                }`}
              >
                {me?.ready ? 'Cancel Ready' : 'Ready'}
              </button>
            </div>
            {/* Anonymous me: only this player shows as P1, P2… (works even if nobody else turns it on) */}
            <button
              onClick={toggleAnon}
              disabled={lobbyOptions.anonymous}
              aria-pressed={anonymousMe}
              className={`w-full py-1.5 rounded-xl text-xs font-medium border transition cursor-pointer disabled:cursor-default ${
                anonymousMe
                  ? 'bg-[#114835] border-amber-400/50 text-amber-100'
                  : 'bg-[#0b3527]/60 border-amber-400/15 text-emerald-200/75 hover:text-amber-100'
              }`}
            >
              {lobbyOptions.anonymous
                ? 'Everyone plays anonymously'
                : anonymousMe
                  ? '✓ Anonymous me: you will play as P1, P2…'
                  : 'Anonymous me'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
