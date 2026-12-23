<script setup>
import { computed } from 'vue';
import { breakdown, groupBy } from '../../stats.js';
import { useSite } from '../useSite.js';
import { fr, pct, plural } from '../format.js';
import Champion from '../components/Champion.vue';

const { games, href, playerHref } = useSite();
const champions = computed(() => {
  const groups = groupBy(games.value, g => g.c);
  return breakdown(games.value, g => g.c).map(c => ({
    ...c, main: breakdown(groups.get(c.key), g => g.p)[0],
  }));
});
</script>

<template>
  <div v-if="champions.length" class="panel">
    <table id="champs">
      <thead><tr><th class="left">Champion</th><th>Parties</th><th>Winrate</th><th>KDA</th><th>Note</th><th class="left">Joué surtout par</th></tr></thead>
      <tbody>
        <tr v-for="c in champions" :key="c.key">
          <td class="left"><a class="champ-cell" :href="href({ vue:'historique', fc:c.key, fj:'', fr:'' })"><Champion :id="c.key" named /></a></td>
          <td><span class="sr">Parties </span>{{ c.games }} <small>{{ c.wins }}V {{ c.losses }}D</small></td>
          <td><span class="sr">Winrate </span>{{ pct(c.winrate) }}</td>
          <td><span class="label">KDA </span>{{ fr(c.kda, 2) }}</td>
          <td><span class="label">Note </span>{{ fr(c.mvp) }}</td>
          <td class="left"><a :href="playerHref(c.main.key)">{{ c.main.key }}</a>
            <small>{{ plural(c.main.games, 'partie') }} · {{ pct(c.main.winrate) }}</small>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
  <p v-else class="empty">Aucune partie sur cette période.</p>
</template>
