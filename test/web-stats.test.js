import assert from 'node:assert/strict';
import test from 'node:test';

import { breakdown, duos, summarize } from '../web/public/stats.js';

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
  assert.deepEqual(s.form, [true, true, false, true]);
  assert.deepEqual(s.champions.map((c) => [c.id, c.games]), [['Ahri', 3], ['Zed', 1]]);
});

test('summarize : aucun match ne donne ni ratio ni division par zéro', () => {
  const s = summarize([]);
  assert.equal(s.winrate, null);
  assert.equal(s.kda, null);
  assert.equal(s.streak, 0);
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
