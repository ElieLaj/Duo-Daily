<script setup>
import { computed, nextTick } from 'vue';
import { summarize } from '../../stats.js';
import { filteredGames } from '../model.js';
import { fr, pct, plural } from '../format.js';
import { useSite } from '../useSite.js';
import MatchList from '../components/MatchList.vue';

const { route, data, games, go, shown } = useSite();
const players = computed(() => [...data.value.players].sort((a,b) => a.label.localeCompare(b.label, 'fr')));
const champions = computed(() => Object.entries(data.value.champions).sort((a,b) => a[1].name.localeCompare(b[1].name, 'fr')));
const filtered = computed(() => filteredGames(games.value, route.value));
const summary = computed(() => summarize(filtered.value));
const visible = computed(() => filtered.value.slice(-shown.value).reverse());
const active = computed(() => route.value.fj || route.value.fc || route.value.fr);
async function more() {
  const first = shown.value;
  shown.value += 100;
  await nextTick();
  document.querySelectorAll('#feed .player')[first]?.focus();
}
</script>

<template>
  <div class="filters">
    <label>Joueur
      <select name="fj" :value="route.fj" @change="go({ fj: $event.target.value })">
        <option value="">Tous les joueurs</option>
        <option v-for="p in players" :key="p.key" :value="p.key">{{ p.label }}</option>
      </select>
    </label>
    <label>Champion
      <select name="fc" :value="route.fc" @change="go({ fc: $event.target.value })">
        <option value="">Tous les champions</option>
        <option v-for="[id, c] in champions" :key="id" :value="id">{{ c.name }}</option>
      </select>
    </label>
    <label>Résultat
      <select name="fr" :value="route.fr" @change="go({ fr: $event.target.value })">
        <option value="">Tous</option><option value="v">Victoires</option><option value="d">Défaites</option>
      </select>
    </label>
    <button v-if="active" class="reset" @click="go({ fj: '', fc: '', fr: '' })">Effacer les filtres</button>
  </div>
  <p id="feed-sum" role="status">
    <template v-if="summary.games">
      <b>{{ plural(summary.games, route.fj ? 'partie' : 'participation') }}</b>
      <span v-if="!route.fr">{{ summary.wins }} V · {{ summary.losses }} D &nbsp; {{ pct(summary.winrate) }}</span>
      <span>KDA {{ fr(summary.kda, 2) }}</span>
    </template>
    <template v-else>Aucune partie ne correspond à cette sélection.</template>
  </p>
  <MatchList v-if="visible.length" id="feed" :games="visible" />
  <button v-if="summary.games > shown" id="more" class="action" @click="more">
    Afficher {{ plural(Math.min(100, summary.games - shown), route.fj ? 'partie' : 'participation') }} de plus
  </button>
</template>
