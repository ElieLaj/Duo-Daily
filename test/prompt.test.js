import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { promptFor } from '../src/ai.js';
import { config } from '../src/config.js';
import { closeHistory } from '../src/history.js';

test('une comparaison garde les pseudos mentionnés et dit qui n a pas de stats', async () => {
  config.historyPath = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'bot-elo-prompt-')), 'h.sqlite');
  const members = new Map([['2', { displayName: 'Ezel' }], ['3', { displayName: 'Sinnet' }]]);
  const message = {
    id: '9',
    content: "<@1> c'est qui le meilleur joueur entre <@2> et <@3>",
    author: { id: '4', username: 'pote' },
    member: { displayName: 'Pote' },
    mentions: { users: new Map([['1', {}], ['2', {}], ['3', {}]]), members },
    channel: { messages: { fetch: async () => new Map() } },
  };
  const { question, context } = await promptFor(message, '1');
  closeHistory();
  assert.equal(question, "c'est qui le meilleur joueur entre @Ezel et @Sinnet");
  assert.ok(context.some((l) => l.startsWith('Ezel : aucun compte LoL lié')));
  assert.ok(context.some((l) => l.startsWith('Sinnet : aucun compte LoL lié')));
});
