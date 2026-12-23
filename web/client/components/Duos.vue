<script setup>
import { computed } from 'vue';
import { duos, summarize } from '../../stats.js';
import { pct, plural } from '../format.js';
import { useSite } from '../useSite.js';
import Champion from './Champion.vue';
import PlayerName from './PlayerName.vue';

const props = defineProps({ daily: Boolean });
const { games, playerHref } = useSite();
// Le champion le plus joué dans ce duo, pas le favori du joueur en général.
function champion(player, mate) {
  const together = games.value.filter(g => g.p === player && g.duo?.split(',').includes(mate));
  return summarize(together).champions.find(c => c.id)?.id;
}
const pairs = computed(() => {
  const all = duos(games.value);
  return (props.daily ? all : all.filter(d => d.games >= 3).slice(0, 10)).map(d => ({
    ...d,
    winrate: d.wins / d.games,
    members: d.players.map((key, i) => ({ key, champion: champion(key, d.players[1 - i]) })),
  }));
});
</script>

<template>
  <template v-if="pairs.length || !daily">
    <h2>{{ daily ? 'Duos du jour' : 'Duos les plus joués' }}</h2>
    <ul v-if="pairs.length" class="duos">
      <li v-for="(pair, i) in pairs" :key="JSON.stringify(pair.players)" class="duo">
        <div class="duo-art">
          <a v-for="m in pair.members" :key="m.key" :href="playerHref(m.key)">
            <Champion v-if="m.champion" :id="m.champion" :kind="i ? 'loading' : 'centered'" />
            <PlayerName :id="m.key" />
          </a>
          <strong class="duo-rate"><span class="sr">Winrate </span>{{ pct(pair.winrate) }}</strong>
        </div>
        <div class="duo-score">
          <span>{{ plural(pair.games, 'partie') }}</span>
          <span><b class="win">{{ pair.wins }} V</b> · <b class="loss">{{ pair.games - pair.wins }} D</b></span>
          <span class="bar" aria-hidden="true"><i :style="{ width: pair.winrate * 100 + '%' }"></i></span>
        </div>
      </li>
    </ul>
    <p v-else class="hint">Aucun duo avec au moins 3 parties sur cette période.</p>
  </template>
</template>
