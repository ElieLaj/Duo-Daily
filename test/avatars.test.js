import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { refreshAvatars } from '../src/avatars.js';
import { config } from '../src/config.js';
import { closeHistory, listPlayerAvatars, recordRankSample, setPlayerLink } from '../src/history.js';

const KEY = 'Joueur#EUW';
const MEMBER = '123456789012345678';
const photo = Buffer.from('fausse image webp');
const request = globalThis.fetch;

/** Client Discord réduit à ce que le bot utilise. */
const client = (avatar) => ({
  users: {
    fetch: async (id) => ({ avatar, avatarURL: () => avatar && `https://cdn.discordapp.com/avatars/${id}/${avatar}.webp` }),
  },
});
const reply = (body, type = 'image/webp', status = 200) => async () => new Response(body, { status, headers: { 'content-type': type } });

async function withDatabase(run) {
  const originalPath = config.historyPath;
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bot-elo-avatars-'));
  config.historyPath = path.join(directory, 'history.sqlite');
  try {
    await run();
  } finally {
    closeHistory();
    config.historyPath = originalPath;
    globalThis.fetch = request;
    await fs.rm(directory, { recursive: true, force: true });
  }
}
const hash = async () => (await listPlayerAvatars())[0]?.hash;

test('photo : téléchargée une fois, gardée en cas d’échec, retirée avec le membre', () => withDatabase(async () => {
  await setPlayerLink(KEY, MEMBER);
  globalThis.fetch = reply(photo);
  await refreshAvatars(client('v1'));
  assert.equal(await hash(), 'v1');

  globalThis.fetch = () => assert.fail('photo inchangée : rien à télécharger');
  await refreshAvatars(client('v1'));

  globalThis.fetch = reply('erreur', 'text/html', 500);
  await refreshAvatars(client('v2'));
  assert.equal(await hash(), 'v1');

  await setPlayerLink(KEY, MEMBER);
  assert.equal(await hash(), 'v1', 'même membre : la photo reste');
  await refreshAvatars(client(null));
  assert.equal(await hash(), null, 'photo supprimée sur Discord');

  globalThis.fetch = reply(photo);
  await refreshAvatars(client('v1'));
  await setPlayerLink(KEY, '999999999999999999');
  assert.equal(await hash(), null, 'autre membre : pas la photo du précédent');
}));

test('site : sert la photo sans exposer l’identifiant Discord', () => withDatabase(async () => {
  await recordRankSample({ playerKey: KEY, playerLabel: KEY, entry: { tier: 'GOLD', rank: 'II', leaguePoints: 42 }, ladder: 1342 });
  await setPlayerLink(KEY, MEMBER);
  globalThis.fetch = reply(photo);
  await refreshAvatars(client('empreinte-discord'));

  const probe = net.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  const server = spawn(process.execPath, [fileURLToPath(new URL('../web/server.js', import.meta.url))], {
    env: { ...process.env, PORT: String(port), WEB_HOST: '127.0.0.1', HISTORY_PATH: config.historyPath },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const stopped = once(server, 'exit');
  try {
    await once(server.stdout, 'data');
    const base = `http://127.0.0.1:${port}`;
    const text = await (await request(base + '/api/data')).text();
    assert.ok(!text.includes(MEMBER) && !text.includes('empreinte-discord'));
    const [player] = JSON.parse(text).players;
    const image = await request(base + player.avatar);
    assert.equal(image.headers.get('content-type'), 'image/webp');
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), photo);
    assert.equal((await request(base + '/api/avatar/inconnu')).status, 404);
  } finally {
    server.kill();
    await stopped;
  }
}));
