<script setup>
import { computed } from 'vue';
import { duos } from '../../stats.js';
import { minGames } from '../model.js';
import { useSite } from '../useSite.js';
import { coverage, fr, lpText, pct, plural } from '../format.js';
import Champion from '../components/Champion.vue';
import Rank from '../components/Rank.vue';
import RankCurve from '../components/RankCurve.vue';

const { data, games, rows, route, go, playerHref } = useSite();
const contenders = computed(() => {
  const ranked = [...rows.value].sort((a,b) => (b.ladder ?? -1) - (a.ladder ?? -1));
  const a = ranked.find(r => r.key === route.value.a) ?? ranked.find(r => r.key !== route.value.b);
  const b = ranked.find(r => r.key === route.value.b && r !== a) ?? ranked.find(r => r !== a);
  return a && b ? [a,b] : [];
});
const options = computed(() => [...data.value.players].sort((a,b) => a.label.localeCompare(b.label, 'fr')));
const pair = computed(() => {
  const [a,b] = contenders.value.map(r => r.key).sort();
  return duos(games.value).find(d => d.players[0] === a && d.players[1] === b);
});
function change(i, key) {
  const [a,b] = contenders.value.map(r => r.key);
  go(i ? { b:key, a:key === a ? b : a } : { a:key, b:key === b ? a : b });
}
const lines = computed(() => {
  const fair = contenders.value.every(r => r.games >= minGames);
  const records = [
    ['Rang', r => r.ladder, null, 1, 'current'],
    [data.value.seasonStart ? 'Pic de saison' : 'Pic historique', r => r.peak?.l, null, 1, 'peak'],
    ['± LP', r => r.games === r.measuredGames ? r.lp : null, lpText, 1],
    ['Parties', null, r => r.games + ' · ' + r.wins + 'V ' + r.losses + 'D'],
    ['Winrate', r => r.winrate, r => pct(r.winrate), fair],
    ['KDA', r => r.kda, r => fr(r.kda, 2), fair],
    ['Note moyenne', r => r.mvp, r => fr(r.mvp), fair],
    ['CS / min', r => r.csMin, r => fr(r.csMin), fair],
    ['Morts par partie', r => r.deaths / r.games, r => r.games ? fr(r.deaths / r.games) : '–', fair ? -1 : 0],
    ['Meilleure série', r => r.bestWin, r => r.bestWin ? r.bestWin + ' V' : '–', 1],
    ['Champion favori'],
  ];
  return records.map(([label, value, show, direction, rank]) => {
    const [x,y] = value ? contenders.value.map(value) : [];
    const diff = direction && x != null && y != null ? (x - y) * direction : 0;
    return { label, show, rank, winner: diff > 0 ? 0 : diff < 0 ? 1 : -1 };
  });
});
</script>

<template>
  <template v-if="contenders.length">
    <div class="filters">
      <label v-for="(r, i) in contenders" :key="i">{{ i ? 'Second joueur' : 'Premier joueur' }}
        <select :name="i ? 'b' : 'a'" :value="r.key" @change="change(i, $event.target.value)">
          <option v-for="p in options" :key="p.key" :value="p.key">{{ p.label }}</option>
        </select>
      </label>
    </div>
    <p class="hint" role="status">
      <template v-if="pair">Ensemble · {{ plural(pair.games, 'partie') }} · {{ pair.wins }} V · {{ pair.games - pair.wins }} D · {{ pct(pair.wins / pair.games) }}</template>
      <template v-else>Aucune partie en duo sur cette période.</template>
    </p>
    <div class="panel">
      <table id="duel-table">
        <thead><tr><th>Joueurs</th><th v-for="(r, i) in contenders" :key="r.key">
          <span v-if="i === 1" class="versus" aria-hidden="true">VS</span>
          <a class="player" :href="playerHref(r.key)">
            <Champion v-if="r.main" :id="r.main" kind="loading" />
            {{ r.key }}
          </a>
        </th></tr></thead>
        <tbody>
          <tr v-for="line in lines" :key="line.label">
            <th scope="row">{{ line.label }}</th>
            <td v-for="(r,i) in contenders" :key="r.key" :class="{ best: i === line.winner }">
              <Rank v-if="line.rank" :entry="r[line.rank]" />
              <template v-else-if="line.show">{{ line.show(r) }}<small v-if="line.label === '± LP'">{{ coverage(r) }}</small></template>
              <span v-else-if="r.champions[0]" class="champ-cell"><Champion :id="r.champions[0].id" named /></span>
              <template v-else>–</template>
              <span v-if="i === line.winner" class="sr"> (meilleur)</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <RankCurve :rows="contenders" />
  </template>
  <p v-else class="empty">Il faut deux joueurs pour comparer leurs rangs. <a href="#">Retour au classement</a></p>
</template>
