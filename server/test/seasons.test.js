const test = require('node:test');
const assert = require('node:assert/strict');
const seasons = require('../seasons');

const SGT = (y, mo, d, h = 0, mi = 0, s = 0) => Date.UTC(y, mo - 1, d, h - 8, mi, s);

let seq = 0;
// players by seat, winners by seat, optional roles / rematch
function game(players, winnerSeats, opts = {}) {
  const mult = opts.rematch ? 2 : 1;
  const t = opts.t ?? SGT(2026, 12, 14, 12) + seq++ * 1000;
  return {
    id: `game-${t}-x${seq}`,
    t,
    e: opts.e ?? t + 600000,
    players,
    roles: opts.roles ?? null,
    winners: winnerSeats,
    deltas: players.map((_, i) => (winnerSeats.includes(i) ? mult : -mult)),
    mult,
    ...(opts.rematch ? { rematchOf: 'game-1-src' } : {}),
  };
}

test('season calendar: preseason until 12/12 23:59 SGT, then 14-day seasons from midnight', () => {
  assert.equal(seasons.seasonForTime(SGT(2026, 12, 9, 15)).key, 'preseason');
  assert.equal(seasons.seasonForTime(SGT(2026, 12, 12, 23, 59, 59)).key, 'preseason');
  assert.equal(seasons.seasonForTime(SGT(2026, 12, 13, 0, 0, 0)).key, 's1');
  assert.equal(seasons.seasonForTime(SGT(2026, 12, 26, 23, 59, 59)).key, 's1');
  assert.equal(seasons.seasonForTime(SGT(2026, 12, 27, 0, 0, 0)).key, 's2');
  assert.equal(seasons.seasonForTime(SGT(2027, 1, 9, 23, 59, 59)).key, 's2');
  assert.equal(seasons.seasonForTime(SGT(2027, 1, 10)).key, 's3');
  const s1 = seasons.seasonInfo(1);
  assert.equal(s1.start, SGT(2026, 12, 13));
  assert.equal(s1.end, SGT(2026, 12, 27));
  assert.equal(seasons.parseSeasonKey('s12'), 12);
  assert.equal(seasons.parseSeasonKey('preseason'), 0);
  assert.equal(seasons.parseSeasonKey('s0'), null);
  assert.equal(seasons.parseSeasonKey('../x'), null);
});

test('standings: net wins, a rematch counts as two games everywhere, ties by win rate', () => {
  const roles = ['LORD', 'LOYALIST', 'REBEL', 'REBEL'];
  const rows = seasons.computeStandings([
    game(['A', 'B', 'C', 'D'], [0, 1], { roles }),
    game(['A', 'B', 'C', 'D'], [2, 3], { roles, rematch: true }),
    game(['A', 'C', 'B', 'E'], [0, 1], { roles }),
  ]);
  const byName = Object.fromEntries(rows.map(r => [r.username, r]));
  assert.deepEqual(
    { net: byName.A.net, games: byName.A.games, wins: byName.A.wins, losses: byName.A.losses },
    { net: 0, games: 4, wins: 2, losses: 2 },
  );
  assert.deepEqual(byName.A.roles.LORD, { games: 4, wins: 2 });
  assert.equal(byName.C.net, 2); // -1, +2 (rematch), +1
  assert.equal(byName.C.games, 4);
  assert.equal(byName.D.net, 1); // -1 +2
  assert.equal(rows[0].username, 'C');
  assert.equal(rows[0].rank, 1);
});

test('equal net wins: better win rate ranks higher; fully level players share a rank', () => {
  const rows = seasons.computeStandings([
    // X: 2 games 1-1 => net 0, 50%
    game(['X', 'P', 'Q', 'R'], [0, 1]),
    game(['X', 'P', 'Q', 'R'], [2, 3]),
    // Y: 4 games 2-2 => net 0, 50% (level with X)
    game(['Y', 'S', 'T', 'U'], [0, 1]),
    game(['Y', 'S', 'T', 'U'], [0, 1]),
    game(['Y', 'S', 'T', 'U'], [2, 3]),
    game(['Y', 'S', 'T', 'U'], [2, 3]),
  ]);
  const x = rows.find(r => r.username === 'X');
  const y = rows.find(r => r.username === 'Y');
  assert.equal(x.rank, y.rank, 'same net, same win rate: shared rank');
  const rows2 = seasons.computeStandings([
    game(['X', 'P', 'Q', 'R'], [0, 1]), // X 1-0 => +1, 100%
    game(['Y', 'S', 'T', 'U'], [0, 1]), // Y 2-1 => +1, 67%
    game(['Y', 'S', 'T', 'U'], [0, 1]),
    game(['Y', 'S', 'T', 'U'], [2, 3]),
  ]);
  const order = rows2.filter(r => ['X', 'Y'].includes(r.username)).map(r => r.username);
  assert.deepEqual(order, ['X', 'Y']);
});

test('awards: best Lord / Loyalist need 10 games in the role, ties all win', () => {
  const games = [];
  const lordFirst = ['LORD', 'LOYALIST', 'REBEL', 'REBEL'];
  for (let i = 0; i < 10; i++) games.push(game(['A', 'B', 'C', 'D'], i < 7 ? [0, 1] : [2, 3], { roles: lordFirst }));
  for (let i = 0; i < 9; i++) games.push(game(['C', 'D', 'A', 'B'], [0, 1], { roles: lordFirst })); // C: 9/9 as Lord, not eligible
  const awards = seasons.computeAwards(seasons.computeStandings(games));
  assert.deepEqual(awards.bestLord.players, ['A']);
  assert.equal(awards.bestLord.wins, 7);
  assert.deepEqual(awards.bestLoyalist.players, ['B']);
  assert.deepEqual(awards.mostGames.players.sort(), ['A', 'B', 'C', 'D']);
  assert.equal(seasons.computeAwards(seasons.computeStandings(games.slice(0, 3))).bestLord, null);
});

test('championship points: F1 table, title streak bonus, awards; preseason never counts', () => {
  const mk = (n, winner, others) => {
    const info = seasons.seasonInfo(n);
    const t = info.start + 3600000;
    const rows = seasons.computeStandings([
      game([winner, ...others], [0, 1], { t }),
      game([winner, ...others], [0, 2], { t: t + 1 }),
    ]);
    return { info, rows, awards: seasons.computeAwards(rows) };
  };
  // A wins S1, S2, S3, S4; B wins S5
  const list = [
    mk(1, 'A', ['B', 'C', 'D']),
    mk(2, 'A', ['B', 'C', 'D']),
    mk(3, 'A', ['B', 'C', 'D']),
    mk(4, 'A', ['B', 'C', 'D']),
    mk(5, 'B', ['A', 'C', 'D']),
  ];
  const { rows, perSeason } = seasons.computeTotals(list);
  const a = rows.find(r => r.username === 'A');
  // A: 25 x4 as champion + streak 0 + 5 + 10 + 15, most games +1 each season (all tied) = 4*25+30+5*1, S5: rank of A?
  assert.equal(perSeason[0].points.A.streakBonus, 0);
  assert.equal(perSeason[1].points.A.streakBonus, 5);
  assert.equal(perSeason[2].points.A.streakBonus, 10);
  assert.equal(perSeason[3].points.A.streakBonus, 15);
  assert.equal(perSeason[4].points.B.streakBonus, 0, 'B starts a new streak');
  assert.equal(a.titles, 4);
  assert.equal(perSeason[0].points.A.rankPoints, 25);
  assert.equal(perSeason[0].points.A.awardPoints, 1, 'most games, shared by all four');
  assert.equal(rows[0].username, 'A');
  assert.equal(seasons.streakBonus(7), 15);
});

test('trend: a point every 3 days from the season start, last point = end or now', () => {
  const s1 = seasons.seasonInfo(1);
  const day = seasons.DAY_MS;
  const done = seasons.trendPoints(s1, [], s1.end + 5 * day);
  assert.deepEqual(
    done.map(t => (t - s1.start) / day),
    [0, 3, 6, 9, 12, 14],
  );
  const running = seasons.trendPoints(s1, [], s1.start + 4.5 * day);
  assert.deepEqual(running.map(t => (t - s1.start) / day), [0, 3, 4.5]);

  const games = [
    game(['A', 'B', 'C', 'D'], [0, 1], { t: s1.start + 1 * day, e: s1.start + 1 * day + 1000 }),
    game(['A', 'B', 'C', 'D'], [0, 2], { t: s1.start + 4 * day, e: s1.start + 4 * day + 1000, rematch: true }),
    // started on the last evening, ended after midnight: still counted at the season end
    game(['A', 'B', 'C', 'D'], [3, 1], { t: s1.end - 1000, e: s1.end + 60000 }),
  ];
  const { points, series } = seasons.computeTrend(s1, games, s1.end + day);
  assert.equal(points.length, 6);
  assert.deepEqual(series.A, [0, 1, 3, 3, 3, 2]);
  assert.deepEqual(series.D, [0, -1, -3, -3, -3, -2]);
});
