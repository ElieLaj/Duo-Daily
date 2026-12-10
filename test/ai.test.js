import assert from 'node:assert/strict';
import { test } from 'node:test';

import { messageText } from '../src/ai.js';
import { lpToNextTier } from '../src/rank.js';

test("messageText garde les stats d'une annonce et retire emojis et Markdown", () => {
  const annonce = {
    cleanContent: '',
    embeds: [
      {
        author: { name: 'Sinnet #917zz a terminé une partie' },
        title: null,
        description:
          '## <:ch_Vex:1> Vex — Victoire (+20 LP)\n' +
          '<:ch_Renekton:2> <:ch_Rengar:3>  ⚔️  <:ch_Garen:4> <:ch_Sona:5>\n' +
          'K/D/A : **17/9/11** (3.1)',
        fields: [{ name: 'Variation de LP', value: '🟢 **+20 LP** · <:diamant:6> Diamant II 64 LP' }],
      },
    ],
  };
  assert.equal(
    messageText(annonce),
    'Sinnet #917zz a terminé une partie\n' +
      'Vex — Victoire (+20 LP)\n' +
      'K/D/A : 17/9/11 (3.1)\n' +
      'Variation de LP : 🟢 +20 LP · Diamant II 64 LP',
  );
});

test('lpToNextTier compte les LP à travers les divisions', () => {
  assert.deepEqual(lpToNextTier({ tier: 'EMERALD', rank: 'III', leaguePoints: 30 }), { lp: 270, tier: 'Diamant' });
  assert.deepEqual(lpToNextTier({ tier: 'DIAMOND', rank: 'II', leaguePoints: 44 }), { lp: 156, tier: 'Maître' });
  assert.equal(lpToNextTier({ tier: 'MASTER', leaguePoints: 642 }), null);
});
