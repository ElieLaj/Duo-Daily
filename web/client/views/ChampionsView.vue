<script setup>
import { computed } from 'vue';
import { breakdown, groupBy } from '../../stats.js';
import { useSite } from '../useSite.js';
import { championColumns, minGames, ratios, sortedRows } from '../model.js';
import { fr, pct, plural } from '../format.js';
import Champion from '../components/Champion.vue';
import PlayerName from '../components/PlayerName.vue';
import SortHeaders from '../components/SortHeaders.vue';
import SortSelect from '../components/SortSelect.vue';

const { data, games, route, href, playerHref } = useSite();
const historyHref = fc => href({ vue:'historique', fc, fj:'', fr:'' });
const champions = computed(() => {
  const groups = groupBy(games.value, g => g.c);
  return breakdown(games.value, g => g.c).map(c => ({
    ...c, main: breakdown(groups.get(c.key), g => g.p)[0],
  }));
});
const sort = computed(() => Object.hasOwn(championColumns, route.value.sort) ? route.value.sort : 'games');
const ordered = computed(() => sortedRows(champions.value, sort.value, route.value.dir));
</script>

<template>
  <div v-if="champions.length">
    <div class="gallery" role="group" aria-label="Champions les plus joués">
      <a v-for="c in champions.slice(0, 3)" :key="c.key" :href="historyHref(c.key)">
        <Champion :id="c.key" kind="banner" />
        <strong>{{ data.champions[c.key]?.name ?? c.key }}</strong>
        <span>{{ plural(c.games, 'partie') }}</span>
      </a>
    </div>
    <SortSelect :columns="championColumns" :sort="sort" />
    <p v-if="ratios.has(sort)" class="hint">Les champions avec moins de {{ minGames }} parties apparaissent après les autres.</p>
    <div class="panel">
      <table id="champs">
        <thead><tr><th class="left">Champion</th><SortHeaders :columns="championColumns" :sort="sort" /><th class="left">Joué surtout par</th></tr></thead>
        <tbody>
          <tr v-for="c in ordered" :key="c.key">
            <td class="left"><a class="champ-cell" :href="historyHref(c.key)"><Champion :id="c.key" named /></a></td>
            <td><span class="sr">Parties </span>{{ c.games }} <small>{{ c.wins }}V {{ c.losses }}D</small></td>
            <td><span class="sr">Winrate </span>{{ pct(c.winrate) }}</td>
            <td><span class="label">KDA </span>{{ fr(c.kda, 2) }}</td>
            <td><span class="label">Note </span>{{ fr(c.mvp) }}</td>
            <td class="left"><a class="player by" :href="playerHref(c.main.key)">
              <PlayerName :id="c.main.key" /><small>{{ plural(c.main.games, 'partie') }} · {{ pct(c.main.winrate) }}</small>
            </a></td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
  <p v-else class="empty">Aucune partie sur cette période.</p>
</template>
