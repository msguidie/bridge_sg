// ═══════════════════════════════════════════════════════════
// Seasons, standings and championship points. Pure functions over the
// season indexes: nothing here is stored, so the numbers can never drift
// from the games that were actually recorded.
//
//   Preseason: everything before S1 (a rehearsal: ranked, no points).
//   S1 starts 2026-12-13 00:00 Singapore time; every season lasts 14 days
//   and the next one starts at midnight. A game belongs to the season it
//   started in.
//   In-season score = net wins (win +1, loss -1; a historical rematch counts
//   as two games: +2 / -2 and twice in every statistic). Ties on net wins
//   are broken by win rate; still level means a shared rank.
//   When a season ends: rank points 25/18/15/12/10/8/6/4/2/1, a champion who
//   also won the season before gets +5 (2nd title in a row), +10 (3rd),
//   +15 (4th and later), plus Best Lord +2 / Best Loyalist +2 (highest win
//   rate in that role, at least 10 games in it) and Most Games +1.
// ═══════════════════════════════════════════════════════════

const DAY_MS = 24 * 60 * 60 * 1000;
const SEASON_DAYS = 14;
const SEASON_MS = SEASON_DAYS * DAY_MS;
const TREND_STEP_DAYS = 3;
const SGT_OFFSET_MS = 8 * 60 * 60 * 1000; // Singapore: UTC+8 all year
const S1_START = Date.UTC(2026, 11, 12, 16, 0, 0); // 2026-12-13 00:00 SGT

const RANK_POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
const AWARD_MIN_ROLE_GAMES = 10;
const AWARD_POINTS = { bestLord: 2, bestLoyalist: 2, mostGames: 1 };
const ROLES = ['LORD', 'LOYALIST', 'REBEL'];

function streakBonus(streak) {
  if (streak >= 4) return 15;
  if (streak === 3) return 10;
  if (streak === 2) return 5;
  return 0;
}

// ── Calendar ──

function seasonNumberAt(t) {
  if (!Number.isFinite(t) || t < S1_START) return 0;
  return Math.floor((t - S1_START) / SEASON_MS) + 1;
}

function seasonKey(n) {
  return n === 0 ? 'preseason' : `s${n}`;
}

function parseSeasonKey(key) {
  if (key === 'preseason') return 0;
  const match = /^s([1-9]\d{0,3})$/.exec(String(key || ''));
  return match ? Number(match[1]) : null;
}

function seasonInfo(n) {
  if (n === 0) {
    return { key: 'preseason', n: 0, label: 'Preseason', preseason: true, start: null, end: S1_START };
  }
  const start = S1_START + (n - 1) * SEASON_MS;
  return { key: seasonKey(n), n, label: `S${n}`, preseason: false, start, end: start + SEASON_MS };
}

function seasonForTime(t) {
  return seasonInfo(seasonNumberAt(t));
}

function sgtMidnight(t) {
  return Math.floor((t + SGT_OFFSET_MS) / DAY_MS) * DAY_MS - SGT_OFFSET_MS;
}

// ── Per-game helpers (index entries) ──

function entryMult(entry) {
  return entry && entry.mult === 2 ? 2 : 1;
}

function seatDelta(entry, seat) {
  if (Array.isArray(entry.deltas) && Number.isFinite(entry.deltas[seat])) return entry.deltas[seat];
  const mult = entryMult(entry);
  return (entry.winners || []).includes(seat) ? mult : -mult;
}

function entryTime(entry) {
  return Number(entry.e) || Number(entry.t) || 0;
}

// ── Standings ──

function emptyRow(username) {
  return {
    username,
    games: 0,
    wins: 0,
    losses: 0,
    net: 0,
    roles: { LORD: { games: 0, wins: 0 }, LOYALIST: { games: 0, wins: 0 }, REBEL: { games: 0, wins: 0 } },
  };
}

// Positive when a has the better win rate (exact, no floating point).
function rateDiff(a, b) {
  return a.wins * b.games - b.wins * a.games;
}

function computeStandings(entries) {
  const rows = new Map();
  for (const entry of entries || []) {
    if (!entry || !Array.isArray(entry.players)) continue;
    const mult = entryMult(entry);
    entry.players.forEach((username, seat) => {
      if (typeof username !== 'string' || !username) return;
      let row = rows.get(username);
      if (!row) {
        row = emptyRow(username);
        rows.set(username, row);
      }
      const delta = seatDelta(entry, seat);
      row.games += mult;
      row.net += delta;
      if (delta > 0) row.wins += mult;
      else if (delta < 0) row.losses += mult;
      const role = entry.roles ? entry.roles[seat] : null;
      if (role && row.roles[role]) {
        row.roles[role].games += mult;
        if (delta > 0) row.roles[role].wins += mult;
      }
    });
  }

  const list = [...rows.values()].filter(row => row.games > 0);
  list.sort(
    (a, b) => b.net - a.net || rateDiff(b, a) || b.games - a.games || a.username.localeCompare(b.username),
  );
  list.forEach((row, i) => {
    const prev = list[i - 1];
    row.rank = prev && prev.net === row.net && rateDiff(prev, row) === 0 ? prev.rank : i + 1;
    row.winRate = row.games ? row.wins / row.games : 0;
  });
  return list;
}

function bestInRole(rows, role) {
  const eligible = rows.filter(row => row.roles[role].games >= AWARD_MIN_ROLE_GAMES);
  if (eligible.length === 0) return null;
  const rate = r => r.roles[role];
  let best = eligible[0];
  for (const row of eligible) if (rateDiff(rate(row), rate(best)) > 0) best = row;
  const winners = eligible.filter(row => rateDiff(rate(row), rate(best)) === 0);
  return {
    players: winners.map(row => row.username),
    wins: rate(best).wins,
    games: rate(best).games,
    detail: winners.map(row => ({ username: row.username, ...rate(row) })),
  };
}

function computeAwards(rows) {
  const mostGamesCount = rows.reduce((max, row) => Math.max(max, row.games), 0);
  return {
    bestLord: bestInRole(rows, 'LORD'),
    bestLoyalist: bestInRole(rows, 'LOYALIST'),
    mostGames:
      mostGamesCount > 0
        ? { players: rows.filter(row => row.games === mostGamesCount).map(row => row.username), games: mostGamesCount }
        : null,
  };
}

// ── Championship points (completed real seasons only) ──
// seasons: [{ info, rows, awards }] in calendar order, S1 first.
function computeTotals(seasons) {
  const totals = new Map();
  let lastChampions = new Map(); // username -> titles in a row
  const perSeason = [];

  const add = (username, key, part, value) => {
    if (!value) return;
    let row = totals.get(username);
    if (!row) {
      row = { username, points: 0, titles: 0, seasons: {} };
      totals.set(username, row);
    }
    const season = row.seasons[key] || (row.seasons[key] = { rank: null, rankPoints: 0, streakBonus: 0, awardPoints: 0, total: 0 });
    season[part] += value;
    season.total += value;
    row.points += value;
  };

  for (const { info, rows, awards } of seasons) {
    const champions = rows.filter(row => row.rank === 1).map(row => row.username);
    const streaks = new Map();
    for (const name of champions) streaks.set(name, (lastChampions.get(name) || 0) + 1);

    const breakdown = new Map();
    const note = (username, part, value) => {
      add(username, info.key, part, value);
      if (!value) return;
      const b = breakdown.get(username) || { rankPoints: 0, streakBonus: 0, awardPoints: 0, total: 0, streak: 0 };
      b[part] += value;
      b.total += value;
      breakdown.set(username, b);
    };

    for (const row of rows) {
      note(row.username, 'rankPoints', RANK_POINTS[row.rank - 1] || 0);
      const totalRow = totals.get(row.username);
      if (totalRow && totalRow.seasons[info.key]) totalRow.seasons[info.key].rank = row.rank;
    }
    for (const name of champions) {
      const streak = streaks.get(name);
      note(name, 'streakBonus', streakBonus(streak));
      const b = breakdown.get(name);
      if (b) b.streak = streak;
      const totalRow = totals.get(name);
      if (totalRow) totalRow.titles += 1;
    }
    for (const [award, points] of Object.entries(AWARD_POINTS)) {
      for (const name of (awards[award] && awards[award].players) || []) note(name, 'awardPoints', points);
    }

    perSeason.push({ key: info.key, champions, streaks: Object.fromEntries(streaks), points: Object.fromEntries(breakdown) });
    lastChampions = streaks;
  }

  const rows = [...totals.values()].sort(
    (a, b) => b.points - a.points || b.titles - a.titles || a.username.localeCompare(b.username),
  );
  rows.forEach((row, i) => {
    const prev = rows[i - 1];
    row.rank = prev && prev.points === row.points && prev.titles === row.titles ? prev.rank : i + 1;
  });
  return { rows, perSeason };
}

// ── Trend: cumulative net wins, one point every 3 days ──
// Points: season start, every 3 days after it, and the season end (or "now"
// while the season is running). The preseason starts on the day of its first
// game.
function trendPoints(info, entries, now) {
  let start = info.start;
  if (start === null) {
    const first = (entries || []).reduce((min, e) => Math.min(min, Number(e.t) || Infinity), Infinity);
    start = Number.isFinite(first) ? sgtMidnight(first) : sgtMidnight(Math.min(now, info.end));
  }
  const last = Math.max(start, Math.min(info.end, now));
  const points = [];
  for (let t = start; t < last; t += TREND_STEP_DAYS * DAY_MS) points.push(t);
  if (points.length === 0 || points[points.length - 1] !== last) points.push(last);
  return points;
}

function computeTrend(info, entries, now) {
  const points = trendPoints(info, entries, now);
  const finalPoint = points[points.length - 1];
  const series = {};
  const sorted = [...(entries || [])].sort((a, b) => entryTime(a) - entryTime(b));
  for (const entry of sorted) {
    (entry.players || []).forEach(username => {
      if (typeof username === 'string' && !series[username]) series[username] = points.map(() => 0);
    });
  }
  for (const entry of sorted) {
    const when = entryTime(entry);
    (entry.players || []).forEach((username, seat) => {
      if (typeof username !== 'string') return;
      const delta = seatDelta(entry, seat);
      points.forEach((p, i) => {
        // The last point holds the whole season, even a game that ended past midnight.
        if (p === finalPoint || when <= p) series[username][i] += delta;
      });
    });
  }
  return { points, series };
}

module.exports = {
  DAY_MS,
  SEASON_MS,
  SGT_OFFSET_MS,
  S1_START,
  RANK_POINTS,
  AWARD_POINTS,
  AWARD_MIN_ROLE_GAMES,
  ROLES,
  streakBonus,
  seasonNumberAt,
  seasonKey,
  parseSeasonKey,
  seasonInfo,
  seasonForTime,
  sgtMidnight,
  entryMult,
  seatDelta,
  computeStandings,
  computeAwards,
  computeTotals,
  trendPoints,
  computeTrend,
};
