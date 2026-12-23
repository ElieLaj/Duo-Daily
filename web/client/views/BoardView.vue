<script setup>
import { computed } from 'vue';
import { useSite } from '../useSite.js';
import { pct } from '../format.js';
import Board from '../components/Board.vue';
import Rank from '../components/Rank.vue';
import Champion from '../components/Champion.vue';
import PlayerName from '../components/PlayerName.vue';

const { rows, route, playerHref } = useSite();
const players = computed(() => rows.value.filter(r => r.current || r.games));
const podium = computed(() => players.value.filter(r => r.current).sort((a,b) => b.ladder - a.ladder).slice(0, 3));
</script>

<template>
  <div v-if="podium.length && route.sort === 'ladder' && route.dir === -1" id="podium" role="group" aria-label="Podium au rang actuel">
    <a v-for="(r, i) in podium" :key="r.key" :href="playerHref(r.key)" class="step" :id="'podium-' + i">
      <Rank class="watermark" :entry="r.current" aria-hidden="true" />
      <Champion :id="r.main" kind="splash" />
      <div class="metal"><i></i> N° {{ i + 1 }}</div>
      <PlayerName :id="r.key" />
      <Rank :entry="r.current" />
      <span class="step-result">{{ r.games ? pct(r.winrate) + ' de victoires · ' + r.wins + 'V ' + r.losses + 'D' : 'Aucune partie sur la période' }}</span>
    </a>
  </div>
  <Board v-if="players.length" :rows="players" />
  <p v-else class="empty">Le classement apparaîtra dès les premiers relevés de rang ou de partie.</p>
</template>
