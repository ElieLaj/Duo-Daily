import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';

import { config } from '../src/config.js';
import {
  archiveFinishedGames,
  closeHistory,
  getArchivedDay,
  getDayTotals,
  getLpDeltas,
  initializeHistory,
  listArchivedDates,
} from '../src/history.js';

test('migre le JSON puis archive les parties sans doublon', async () => {
  const originalPath = config.historyPath;
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bot-elo-history-'));
  config.historyPath = path.join(directory, 'history.sqlite');

  try {
    const store = {
      players: { 'Joueur#EUW': { puuid: 'puuid-1' } },
      live: {
        'Joueur#EUW': {
          puuid: 'puuid-1',
          recentLp: [{ id: 'EUW1_ancien', delta: -18 }],
        },
      },
    };

    assert.equal((await initializeHistory(store)).imported, 1);
    assert.equal((await initializeHistory(store)).imported, 0);
    assert.equal((await getLpDeltas('Joueur#EUW', ['EUW1_ancien'])).get('EUW1_ancien'), -18);

    const player = { key: 'Joueur#EUW', label: 'Joueur #EUW' };
    const entry = { tier: 'GOLD', rank: 'II', leaguePoints: 42 };
    const records = [
      {
        player,
        puuid: 'puuid-1',
        entry,
        ladder: 1342,
        delta: 24,
        deltaGames: 0,
        match: {
          matchId: 'EUW1_lot_1', endedAt: 1000, championName: 'Lux',
          kills: 2, deaths: 3, assists: 8, cs: 140, durationSec: 1800,
          win: false, remake: false,
        },
      },
      {
        player,
        puuid: 'puuid-1',
        entry,
        ladder: 1342,
        delta: 24,
        deltaGames: 2,
        match: {
          matchId: 'EUW1_lot_2', endedAt: 2000, championName: 'Ahri',
          kills: 9, deaths: 2, assists: 7, cs: 201, durationSec: 1900,
          win: true, remake: false,
        },
      },
    ];

    const first = await archiveFinishedGames(records);
    assert.equal(first.size, 2);
    assert.equal((await archiveFinishedGames(records)).size, 0);
    assert.equal((await getLpDeltas('Joueur#EUW', ['EUW1_lot_2'])).size, 0);

    const exact = structuredClone(records[1]);
    exact.match.matchId = 'EUW1_exact';
    Object.assign(exact.match, {
      visionScore: 21, pings: 43, flashCasts: 7, soloKills: 3, controlWards: 6, pentaKills: 1, scuttles: 0, surrender: true,
    });
    exact.delta = 21;
    exact.deltaGames = 1;
    await archiveFinishedGames([exact]);
    assert.equal((await getLpDeltas('Joueur#EUW', ['EUW1_exact'])).get('EUW1_exact'), 21);

    closeHistory();
    const db = new DatabaseSync(config.historyPath, { readOnly: true });
    const row = db.prepare('SELECT * FROM matches WHERE match_id = ?').get('EUW1_lot_2');
    assert.equal(row.champion_name, 'Ahri');
    assert.equal(row.lp_delta, 24);
    assert.equal(row.lp_delta_games, 2);
    assert.equal(row.win, 1);
    assert.equal(row.queue_id, 420);
    // Compteurs : chacun dans sa colonne, et inconnus (pas zéro) sans relevé.
    const counters = db.prepare(`SELECT vision_score, pings, flash_casts, solo_kills, control_wards, penta_kills, scuttles, surrender
      FROM matches WHERE match_id = ?`);
    assert.deepEqual(Object.values(counters.get('EUW1_exact')), [21, 43, 7, 3, 6, 1, 0, 1]);
    assert.deepEqual(Object.values(counters.get('EUW1_lot_2')), Array(8).fill(null));
    assert.equal(db.prepare('SELECT count(*) AS count FROM matches').get().count, 4);
    db.close();

    const day = await getArchivedDay('Joueur#EUW', 0, 3000);
    assert.equal(day.matches.length, 3);
    assert.equal(day.delta, 45);
    assert.equal(day.measuredGames, 3);
    assert.equal(day.entry.tier, 'GOLD');
    assert.deepEqual(await listArchivedDates('Joueur#EUW'), ['01-01-1970']);
  } finally {
    closeHistory();
    config.historyPath = originalPath;
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('la pire partie ignore les parties sans la moindre participation', async () => {
  const originalPath = config.historyPath;
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bot-elo-pire-'));
  config.historyPath = path.join(directory, 'history.sqlite');

  const partie = (matchId, kills, deaths, assists, extra = {}) => ({
    player: { key: 'Joueur#EUW', label: 'Joueur #EUW' },
    puuid: 'puuid-1',
    entry: { tier: 'GOLD', rank: 'II', leaguePoints: 42 },
    ladder: 1342,
    delta: -18,
    deltaGames: 1,
    match: {
      matchId,
      endedAt: 1000,
      championName: 'Gnar',
      kills,
      deaths,
      assists,
      cs: 120,
      durationSec: 1800,
      win: false,
      remake: false,
      ...extra,
    },
  });

  try {
    await archiveFinishedGames([
      // Quinze minutes a 0/0/0 : deconnexion, et Riot ne l'a pas marquee remake.
      partie('EUW1_absent', 0, 0, 0),
      partie('EUW1_vraie', 2, 14, 3),
      partie('EUW1_remake', 0, 0, 0, { remake: true }),
    ]);

    const totals = await getDayTotals(0, 3000);
    assert.equal(totals.pirePartie.deaths, 14);
    assert.equal(totals.games, 2); // le remake ne compte pas, la deconnexion si
  } finally {
    closeHistory();
    config.historyPath = originalPath;
    await fs.rm(directory, { recursive: true, force: true });
  }
});
