import assert from 'node:assert/strict';
import test from 'node:test';

import { entryAt, ladderPoints } from '../src/rank.js';
import { breakdown, dayOf, duos, smoothPath, summarize, tally, timeAtTop } from '../web/stats.js';

const game = (w, extra = {}) => ({ p: 'A#1', id: `m${Math.random()}`, c: 'Ahri', k: 4, d: 2, a: 6, cs: 180, dur: 1800, w, lp: w ? 20 : -18, mvp: null, duo: '', ...extra });

test('summarize : bilan, séries et moyennes', () => {
  const s = summarize([game(1), game(1), game(0, { mvp: 4 }), game(1, { c: 'Zed', mvp: 8 })]);
  assert.equal(s.games, 4);
  assert.equal(s.wins, 3);
  assert.equal(s.losses, 1);
  assert.equal(s.winrate, 0.75);
  assert.equal(s.lp, 42);
  assert.equal(s.streak, 1);
  assert.equal(s.bestWin, 2);
  assert.equal(s.bestLoss, 1);
  assert.equal(s.kda, 5);
  assert.equal(s.csMin, 6);
  assert.equal(s.mvp, 6); // les parties sans note ne tirent pas la moyenne vers zéro
  assert.deepEqual(s.champions.map((c) => [c.id, c.games]), [['Ahri', 3], ['Zed', 1]]);
});

test('summarize : aucun match ne donne ni ratio ni division par zéro', () => {
  const s = summarize([]);
  assert.equal(s.winrate, null);
  assert.equal(s.kda, null);
  assert.equal(s.streak, 0);
  assert.equal(s.lp, null);
});

test('LP : ne pas confondre absence de mesure, somme nulle et mesure incomplète', () => {
  const unknown = game(0, { lp: null });
  assert.equal(summarize([unknown]).lp, null);
  const zero = summarize([game(1), game(0, { lp: -20 })]);
  assert.equal(zero.lp, 0);
  assert.equal(zero.measuredGames, 2);
  const partial = summarize([unknown, game(1)]);
  assert.equal(partial.lp, 20);
  assert.equal(partial.measuredGames, 1);
});

test('LP : un lot n’est crédité que si les parties du joueur sont dans la période', () => {
  const end = game(1, { lp: 27, lpn: 2 });
  const complete = summarize([game(1, { lp: null }), end]);
  assert.equal(complete.lp, 27);
  assert.equal(complete.measuredGames, 2);
  const split = summarize([game(1, { p: 'B#2', lp: null }), end]);
  assert.equal(split.lp, null);
  assert.equal(split.splitBatch, true);
});

test('dayOf : la journée va de minuit à minuit à Paris, été comme hiver', () => {
  assert.equal(dayOf(Date.parse('2026-12-22T22:59:59Z')), '2026-12-22');
  assert.equal(dayOf(Date.parse('2026-12-22T23:00:00Z')), '2026-12-23');
  assert.equal(dayOf(Date.parse('2026-08-07T21:59:59Z')), '2026-08-07');
  assert.equal(dayOf(Date.parse('2026-08-07T22:00:00Z')), '2026-08-08');
});

test('breakdown : un bilan par clé, clés inconnues écartées', () => {
  const list = breakdown(
    [game(1, { role: 'TOP' }), game(0, { role: 'MIDDLE' }), game(1, { role: 'MIDDLE' }), game(1, { role: null })],
    (g) => g.role,
  );
  assert.deepEqual(list.map((s) => [s.key, s.games, s.winrate]), [['MIDDLE', 2, 0.5], ['TOP', 1, 1]]);
});

test('duos : une partie partagée ne compte qu\'une fois', () => {
  const pairs = duos([
    game(1, { p: 'A#1', id: 'm1', duo: 'B#2' }),
    game(1, { p: 'B#2', id: 'm1', duo: 'A#1' }),
    game(0, { p: 'A#1', id: 'm2', duo: 'B#2' }),
    game(1, { p: 'A#1', id: 'm3' }),
  ]);
  assert.deepEqual(pairs, [{ players: ['A#1', 'B#2'], games: 2, wins: 1 }]);
});

test('entryAt : inverse de ladderPoints sur toute l\'échelle', () => {
  for (let l = 0; l <= 3600; l += 25) assert.equal(ladderPoints(entryAt(l)), l);
  assert.deepEqual(entryAt(2480), { tier: 'DIAMOND', rank: 'IV', leaguePoints: 80 });
});

test('smoothPath : passe par les points sans les dépasser', () => {
  const points = [[0, 50], [10, 40], [12, 0], [40, 0], [41, 90], [80, 60], [100, 61]];
  const path = smoothPath([...points.slice(0, 2), [10, 40], ...points.slice(2)]); // un instant en double
  const numbers = path.match(/-?[\d.]+/g).map(Number);
  assert.deepEqual(numbers.slice(0, 2), points[0]);
  points.slice(1).forEach(([x, y], i) => {
    const [, y1, , y2, xEnd, yEnd] = numbers.slice(2 + i * 6, 8 + i * 6);
    assert.deepEqual([xEnd, yEnd], [x, y]);
    // Les points de contrôle entre les deux bouts : la courbe y reste aussi.
    for (const c of [y1, y2]) assert.ok(c >= Math.min(points[i][1], y) - 0.01 && c <= Math.max(points[i][1], y) + 0.01);
  });
});

test('timeAtTop : le relevé vaut jusqu’au suivant, borné à la période', () => {
  const samples = [
    { p: 'A#1', t: 100, l: 500 },
    { p: 'B#2', t: 200, l: 500 }, // égalité : A garde la tête
    { p: 'C#3', t: 250, l: 900, m: 1 }, // pic déclaré à la main, pas un relevé
    { p: 'B#2', t: 300, l: 520 },
    { p: 'B#2', t: 600, l: 480 }, // B redescend, A reprend la tête sans avoir bougé
    { p: 'A#1', t: 5000, l: 0 }, // après la période
  ];
  assert.deepEqual(timeAtTop(samples, 0, 1000), [{ key: 'A#1', ms: 600 }, { key: 'B#2', ms: 300 }]);
  assert.deepEqual(timeAtTop(samples, 500, 1000), [{ key: 'A#1', ms: 400 }, { key: 'B#2', ms: 100 }]);
  assert.deepEqual(timeAtTop(samples, 0, 50), []);
  assert.deepEqual(timeAtTop([], 0, 1000), []);
});

test('tally : les parties sans relevé ne comptent ni dans le total ni dans le nombre', () => {
  const games = [{ pings: 40 }, { pings: 0 }, { pings: null }, {}];
  assert.deepEqual(tally(games, (g) => g.pings), { games: 2, total: 40 });
  assert.deepEqual(tally([{}], (g) => g.pings), { games: 0, total: 0 });
});
