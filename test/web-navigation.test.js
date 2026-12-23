import assert from 'node:assert/strict';
import test from 'node:test';
import { dailyRows, filteredGames, link, lpTracked, parseRoute, playerRows, singleRecord, sortedRows } from '../web/client/model.js';

const key = 'Nom composé#EUW';
const data = {
  players: [{ key }, { key: 'B#2' }],
  champions: { Ahri: {}, Garen: {} },
  matches: [
    { p: key, c: 'Ahri', w: 1, lp: 24 },
    { p: key, c: 'Ahri', w: 0, lp: -17 },
    { p: 'B#2', c: 'Garen', w: 1, lp: null },
  ],
  samples: [
    { p: key, l: 900, t: Date.parse('2026-12-22T22:59:00Z') },
    { p: key, l: 980, t: Date.parse('2026-12-22T23:01:00Z') },
    { p: key, l: 1020, m: 1, t: Date.parse('2026-12-23T09:00:00Z') },
  ],
};

test('historique : conserve les paramètres partagés et filtre les trois dimensions', () => {
  const hash = link({ fj: key, fc: 'Ahri' }, '#vue=historique&periode=7&fr=v');
  const route = parseRoute(hash, data);
  assert.equal(route.period, 7);
  assert.equal(route.tab, 'historique');
  assert.equal(route.fj, key);
  assert.deepEqual(filteredGames(data.matches, route), [data.matches[0]]);
  assert.deepEqual(filteredGames(data.matches, { ...route, fr: 'd' }), [data.matches[1]]);
  assert.deepEqual(filteredGames(data.matches, { ...route, fc: 'Garen' }), []);
  assert.equal(parseRoute(link({ joueur: key }, hash), data).tab, 'joueur');
});

test('liens inconnus : ignore date impossible, vue, tri, joueur ou période non proposés', () => {
  const route = parseRoute('#vue=constructor&tri=__proto__&jour=2026-02-31&joueur=z&periode=99', data);
  assert.equal(route.tab, 'classement');
  assert.equal(route.sort, 'ladder');
  assert.equal(route.period, 0);
  assert.equal(route.day, '');
  assert.equal(route.player, '');
});

test('classement : ratios sous le seuil et valeurs inconnues toujours en dernier', () => {
  const low = { games: 9, winrate: 1 };
  const good = { games: 10, winrate: .7 };
  const other = { games: 40, winrate: .6 };
  const unknown = { games: 0, winrate: null };
  const rows = [low, unknown, good, other];
  assert.deepEqual(sortedRows(rows, 'winrate', -1), [good, other, low, unknown]);
  assert.deepEqual(sortedRows(rows, 'winrate', 1), [other, good, low, unknown]);
  assert.equal(rows[0], low);
});

test('champions : même tri que les joueurs, sans rang, à égalité le plus joué d’abord', () => {
  const [most, tied, best, rare] = [[90, .5], [40, .5], [12, .7], [2, 1]].map(([games, winrate]) => ({ games, winrate }));
  assert.deepEqual(sortedRows([most, tied, best, rare], 'winrate', -1), [best, most, tied, rare]);
  assert.deepEqual(sortedRows([most, tied, best, rare], 'games', 1), [rare, best, tied, most]);
});

test('Daily : rang de fin de journée à Paris, pic manuel exclu du rang et pertes devant LP inconnus', () => {
  const rows = playerRows(data, data.matches.slice(1), '2026-12-22');
  assert.equal(rows[0].ladder, 900);
  assert.equal(rows[0].lp, -17);
  assert.equal(rows[1].lp, null);
  assert.equal(dailyRows(rows)[0].key, key);
  assert.equal(playerRows(data, data.matches, '')[0].ladder, 980);
});

test('records de LP : tolère 5 % de parties non mesurées, pas davantage', () => {
  assert.equal(lpTracked({ games: 78, measuredGames: 76 }), true);
  assert.equal(lpTracked({ games: 10, measuredGames: 9 }), false);
  assert.equal(lpTracked({ games: 1, measuredGames: 0 }), false);
});

test('record sur une partie : la plus récente l’emporte, une partie en duo ne compte qu’une fois', () => {
  const old = { id: 'm1', mvp: 10 };
  const duo = [{ id: 'm2', p: key, mvp: 10 }, { id: 'm2', p: 'B#2', mvp: 10 }];
  assert.deepEqual(singleRecord([old, ...duo, { id: 'm3', mvp: 4 }, { id: 'm4', mvp: null }], 'mvp'), { game: duo[1], ties: 2 });
  assert.equal(singleRecord([{ id: 'm1', mvp: null }], 'mvp').game, undefined);
});
