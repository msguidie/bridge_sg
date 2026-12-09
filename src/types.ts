export type Suit = 0 | 1 | 2 | 3; // 0: ♣, 1: ♦, 2: ♥, 3: ♠
export type Strain = 0 | 1 | 2 | 3 | 4; // 0: ♣, 1: ♦, 2: ♥, 3: ♠, 4: NT
export type PlayerRole = 'LORD' | 'LOYALIST' | 'REBEL' | null;

export interface Card {
  id: number;
  suit: Suit;
  rank: number; // 2..14 (11=J, 12=Q, 13=K, 14=A)
}

export interface BidRecord {
  playerIndex: number;
  type: 'BID' | 'PASS';
  level?: number;
  strain?: Strain;
}

export interface HighestBid {
  level: number;
  strain: Strain;
  bidderIndex: number;
}

export interface Contract {
  level: number;
  strain: Strain;
  declarerIndex: number;
  lordTarget: number;
  rebelTarget: number;
}

export interface TrickCardEntry {
  playerIndex: number;
  card: Card;
}

export interface CurrentTrick {
  leaderIndex: number | null;
  leadSuit: Suit | null;
  cards: TrickCardEntry[];
}

export interface TrickPendingResolve {
  winnerIndex: number;
  winningCardId: number;
  resolveAt: number;
}

export interface PlayerView {
  username: string;
  avatarSeed: number;
  hand: Card[];
  handCount: number;
  tricksWon: number;
  role: PlayerRole;
  connected?: boolean;
  disconnectDeadline?: number | null; // server time at which a disconnected seat forfeits
}

export interface GameResult {
  winnerSide: 'LORD_WIN' | 'REBEL_WIN';
  reason: 'TRICKS' | 'FORFEIT' | 'TIMEOUT';
  forfeitingPlayerIndex?: number | null;
  lordTricks: number;
  rebelTricks: number;
  ratingChanges: number[];
}

export interface GameState {
  phase: 'BIDDING' | 'CALL_PARTNER' | 'PLAYING' | 'GAME_OVER';
  numPlayers: number;
  currentPlayerIndex: number;
  firstBidderIndex: number;
  highestBid: HighestBid | null;
  consecutivePasses: number;
  bidHistory: BidRecord[];
  declarerIndex: number | null;
  partnerIndex: number | null;
  contract: Contract | null;
  calledCard: Card | null;
  trumpBroken: boolean;
  trickNumber: number;
  currentTrick: CurrentTrick;
  trickPendingResolve: TrickPendingResolve | null;
  lastCompletedTrick: {
    trickNumber: number;
    cards: TrickCardEntry[];
    winnerIndex: number;
    winningCardId: number;
  } | null;
  turnNumber: number;
  resignedPlayers: number[];
  gameResult: GameResult | null;
  legalCardIds: number[];
  players: PlayerView[];
  serverNow?: number; // live games: server clock at send time
  mult?: number; // 2 in a historical rematch (wins and losses count double)
  rematch?: boolean; // dealt from a historical game
  anon?: AnonLabels | null; // "P1".. per anonymous seat, null elsewhere
  rematchInfo?: RematchInfo | null; // the original game, once the rematch is over
}

// Index = seat; "P2" for a seat that played anonymously.
export type AnonLabels = (string | null)[];

// The game a historical rematch was dealt from (seat by seat: the same seat
// held the same hand).
export interface RematchInfo {
  id: string;
  t: number;
  players: string[];
  anon: AnonLabels | null;
  roles: PlayerRole[] | null;
  contract: Contract | null;
  calledCard: Card | null;
  winnerSide: 'LORD_WIN' | 'REBEL_WIN' | null;
  reason: 'TRICKS' | 'FORFEIT' | 'TIMEOUT' | null;
  lordTricks: number;
  rebelTricks: number;
  deltas: number[] | null;
}

export interface SeasonSummary {
  net: number;
  games: number;
  wins: number;
  rank: number | null;
}

export interface Account {
  username: string;
  avatarSeed: number;
  createdAt?: number;
  season: SeasonSummary; // the current season
}

export type ConnectionStatus =
  | 'idle'
  | 'waking_server'
  | 'connecting'
  | 'connected'
  | 'entering_lobby'
  | 'in_lobby'
  | 'reconnecting'
  | 'disconnected'
  | 'error';

export type AppPhase =
  | 'LOGIN'
  | 'WAITING_ROOM'
  | 'GAME'
  | 'REPLAY_BROWSER'
  | 'REPLAY_VIEWER'
  | 'COMPARE'
  | 'LIVE';

export interface LobbyPlayer {
  username: string;
  avatarSeed: number;
  ready: boolean;
  anon: boolean; // chose "anonymous me"
}

export interface TableOptions {
  rematch: boolean; // deal a historical game
  anonymous: boolean; // everyone plays as P1..P4
}

export interface LobbyState {
  players: LobbyPlayer[];
  options: TableOptions;
  starting: boolean; // a historical deal is being loaded
  rematchPool: number; // deals that can be drawn
}

export interface ActionResult {
  type: string;
  actingPlayer: number;
  payload: Record<string, unknown>;
}

// ── Replays ──

export interface ReplayIndexEntry {
  id: string;
  t: number;
  e: number;
  players: string[];
  roles: PlayerRole[] | null;
  contract: Contract | null;
  calledCard: Card | null;
  winnerSide: 'LORD_WIN' | 'REBEL_WIN' | null;
  winners: number[];
  deltas?: number[];
  reason?: 'TRICKS' | 'FORFEIT' | 'TIMEOUT' | null;
  lordTricks: number;
  rebelTricks: number;
  turns: number;
  mult?: number;
  rematchOf?: string;
  anon?: AnonLabels;
}

export interface ReplayFrame {
  i: number;
  actor: number | null;
  action: Array<number | string> | null;
  result: ActionResult | null;
  state: GameState;
}

export interface ReplayData {
  id: string;
  meta: {
    t: number;
    e: number;
    first: number;
    players: { username: string; avatarSeed: number }[];
    result: {
      winnerSide: 'LORD_WIN' | 'REBEL_WIN' | null;
      reason: 'TRICKS' | 'FORFEIT' | 'TIMEOUT' | null;
      lordTricks: number;
      rebelTricks: number;
      tricks: number[];
      roles: PlayerRole[];
      winners: number[];
      ratingChanges: number[];
      contract: Contract | null;
      calledCard: Card | null;
    } | null;
    mult?: number;
    rematchOf?: string | null;
    anon?: AnonLabels | null;
  };
  frames: ReplayFrame[];
}

// ── Seasons ──

export interface SeasonInfo {
  key: string; // 'preseason', 's1', 's2', ...
  n: number;
  label: string;
  preseason: boolean;
  start: number | null; // null: the preseason has no fixed start
  end: number;
  completed: boolean;
  games?: number;
  champions?: string[];
}

export interface RoleRecord {
  games: number;
  wins: number;
}

export interface StandingRow {
  username: string;
  avatarSeed: number;
  games: number;
  wins: number;
  losses: number;
  net: number;
  rank: number;
  winRate: number;
  roles: { LORD: RoleRecord; LOYALIST: RoleRecord; REBEL: RoleRecord };
}

export interface RoleAward {
  players: string[];
  wins: number;
  games: number;
}

export interface SeasonAwards {
  bestLord: RoleAward | null;
  bestLoyalist: RoleAward | null;
  mostGames: { players: string[]; games: number } | null;
}

export interface SeasonPointsBreakdown {
  rankPoints: number;
  streakBonus: number;
  awardPoints: number;
  total: number;
  streak: number;
}

export interface SeasonDetail {
  season: SeasonInfo;
  now: number;
  games: number;
  rows: StandingRow[];
  awards: SeasonAwards;
  // Championship points, once a real season is over.
  points: {
    key: string;
    champions: string[];
    streaks: Record<string, number>;
    points: Record<string, SeasonPointsBreakdown>;
  } | null;
  trend: { points: number[]; series: Record<string, number[]> };
}

export interface TotalsRow {
  username: string;
  avatarSeed: number;
  points: number;
  titles: number;
  rank: number;
  seasons: Record<
    string,
    { rank: number | null; rankPoints: number; streakBonus: number; awardPoints: number; total: number }
  >;
}

export interface SeasonsOverview {
  now: number;
  current: string;
  seasons: SeasonInfo[]; // newest first
  totals: TotalsRow[];
}

// ── Live tables & spectating ──

export interface LiveTable {
  roomId: string;
  startedAt: number;
  phase: GameState['phase'];
  rematch: boolean;
  anonymous: boolean;
  players: { username: string; avatarSeed: number }[];
}

export interface SpectatePayload {
  roomId: string;
  from: number; // index of frames[0]
  frames: ReplayFrame[];
  total: number;
  over: boolean;
  mult: number;
  rematch: boolean;
  anon: AnonLabels | null;
  reveal: ({ label: string; username: string; avatarSeed: number } | null)[] | null;
  rematchInfo: RematchInfo | null;
}
