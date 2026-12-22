import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { config } from '../src/config.js';
import { closeHistory, getLpDeltas } from '../src/history.js';
import { pollFinishedGames } from '../src/live.js';
import { saveStore } from '../src/store.js';

test('attend que Riot ait mis le rang a jour avant de compter les LP', async (t) => {
  const original = { ...config };
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bot-elo-live-'));
  Object.assign(config, {
    players: [{ gameName: 'Joueur', tagLine: 'EUW', key: 'Joueur#EUW', label: 'Joueur #EUW' }],
    queue: 'RANKED_SOLO_5x5',
    queueId: 420,
    groupQueues: [],
    storePath: path.join(directory, 'store.json'),
    historyPath: path.join(directory, 'history.sqlite'),
  });

  const fin = Date.parse('2026-12-22T08:18:58Z');
  let maintenant = fin + 7_000;
  let lp = 53; // le rang d'avant la partie, encore servi par Riot
  t.mock.method(Date, 'now', () => maintenant);
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.includes('/ids?')) return Response.json(['EUW1_2', 'EUW1_1']);
    if (url.includes('/entries/')) return Response.json([{ queueType: config.queue, tier: 'DIAMOND', rank: 'II', leaguePoints: lp }]);
    return Response.json({
      metadata: { matchId: 'EUW1_2' },
      info: {
        queueId: 420, gameDuration: 1172, gameEndTimestamp: fin,
        participants: [{ puuid: 'p1', teamId: 100, teamPosition: 'MIDDLE', championName: 'Vex', kills: 4, deaths: 4, assists: 1, win: false }],
      },
    });
  });

  try {
    await saveStore({
      players: {},
      live: { 'Joueur#EUW': { puuid: 'p1', primed: true, lastMatchId: 'EUW1_1', ladder: 2653, tier: 'DIAMOND', rank: 'II', leaguePoints: 53 } },
    });

    assert.deepEqual(await pollFinishedGames(), []);

    maintenant += 180_000;
    lp = 32;
    const annonces = await pollFinishedGames();
    assert.equal(annonces.length, 1);
    assert.equal(annonces[0].delta, -21);
    assert.equal((await getLpDeltas('Joueur#EUW', ['EUW1_2'])).get('EUW1_2'), -21);

    // Annoncee une seule fois.
    assert.deepEqual(await pollFinishedGames(), []);
  } finally {
    closeHistory();
    Object.assign(config, original);
    await fs.rm(directory, { recursive: true, force: true });
  }
});
