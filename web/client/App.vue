<script setup>
import { computed, watchEffect } from 'vue';
import { sortedRows, tabs } from './model.js';
import { dateOnly, dateTime, nameOf, plural } from './format.js';
import { provideSite } from './useSite.js';
import { useHighlight } from './useHighlight.js';
import HistoryView from './views/HistoryView.vue';
import Board from './components/Board.vue';
import Champion from './components/Champion.vue';
import Podium from './components/Podium.vue';
import DailyView from './views/DailyView.vue';
import ChampionsView from './views/ChampionsView.vue';
import StatsView from './views/StatsView.vue';
import DuelView from './views/DuelView.vue';
import PlayerView from './views/PlayerView.vue';
import Records from './components/Records.vue';
import Duos from './components/Duos.vue';

const { data, games, rows, route, player, href, follow, go, load, loading, error } = provideSite();
const tab = computed(() => route.value?.tab);
const { origin: nav, box: marker, events: tabEvents } = useHighlight(
  root => root.querySelector(`[data-tab="${tab.value}"]`)
);
const markerStyle = computed(() => {
  if (!marker.value) return;
  const { x, y, width, height } = marker.value;
  return { width: width * 0.8 + 'px', transform: `translate(${x}px, ${y + height}px) translateX(-50%)` };
});
const ranking = computed(() => tab.value === 'classement');
// En début de saison, ces vues n'ont rien à montrer : un seul message remplace filtres et tableaux vides.
const waiting = computed(() => !data.value?.matches.length && ['daily','historique','champions','records','stats'].includes(tab.value));
const boardRows = computed(() => rows.value.filter(r => r.current || r.games));
const leader = computed(() => data.value && sortedRows(rows.value.filter(r => r.current), 'ladder', -1)[0]);
const title = computed(() => tab.value === 'joueur' ? nameOf(player.value.key) : tabs[tab.value]);
const totals = computed(() => {
  const list = games.value;
  const players = new Set(list.map(g => g.p)).size;
  const matches = new Set(list.map(g => g.id)).size;
  const hours = Math.round(list.reduce((sum,g) => sum + (g.dur ?? 0), 0) / 3600);
  return [plural(players, 'joueur') + (players > 1 ? ' actifs' : ' actif'), plural(matches, 'partie'), hours + (hours > 1 ? ' h cumulées' : ' h cumulée')];
});
watchEffect(() => { if (title.value) document.title = title.value + ' – Duo Daily'; });
</script>

<template>
  <div @click="follow">
    <div class="backdrop" aria-hidden="true">
      <Champion v-if="leader?.main" :id="leader.main" kind="splash" />
    </div>
    <header class="mast">
      <nav ref="nav" aria-label="Vues">
        <a class="brand" href="#" aria-label="Duo Daily, classement">
          <img src="/logo.webp" width="156" height="100" alt="">
          <b>DUO <i>DAILY</i></b>
        </a>
        <template v-if="data">
          <a v-for="(label, key) in tabs" :key="key" :data-tab="key" :aria-current="key === tab ? 'page' : undefined"
             :href="href({ vue: key === 'classement' ? '' : key, joueur: '' })" v-on="tabEvents">
            <span>{{ label }}</span>
          </a>
          <span v-if="marker" :key="marker.containerWidth" aria-hidden="true" class="nav-marker" :style="markerStyle"></span>
        </template>
      </nav>
    </header>
    <main class="wrap" tabindex="-1">
      <div v-if="error" class="notice" role="alert">
        {{ data ? 'Mise à jour retardée. Derniers résultats connus.' : 'Données indisponibles. Nouvelle tentative automatique dans deux minutes.' }}
        <button class="action" :disabled="loading" @click="load">{{ loading ? 'Chargement…' : 'Réessayer' }}</button>
      </div>
      <p v-if="!data && !error" class="empty" role="status">Chargement des statistiques…</p>
      <template v-if="data">
        <KeepAlive>
          <Podium v-if="ranking" :rows="boardRows" />
        </KeepAlive>
        <div class="title-row" :class="{ ranking }">
          <div>
            <div v-if="!ranking" class="eyebrow">SoloQ <template v-if="data.seasonStart && tab !== 'daily'"> · Saison du {{ dateOnly.format(data.seasonStart) }}</template></div>
            <h1>{{ title }} <span v-if="ranking">SoloQ</span></h1>
            <div v-if="ranking" class="counts">
              <span v-if="data.seasonStart">Saison du {{ dateOnly.format(data.seasonStart) }}</span>
              <span v-for="item in totals" :key="item">{{ item }}</span>
            </div>
          </div>
          <div v-if="tab !== 'daily' && !waiting" class="periods" role="group" aria-label="Période">
            <button v-for="p in [0,30,7]" :key="p" :data-period="p" :aria-pressed="route.period === p" @click="go({ periode: p })">
              {{ p ? p + ' jours' : data.seasonStart ? 'Saison' : 'Tout' }}
            </button>
          </div>
        </div>
        <div v-if="!waiting && ['daily','champions','records'].includes(tab)" id="chips">
          <span v-for="item in totals" :key="item">{{ item }}</span>
        </div>
        <section :id="tab" :key="tab" :aria-label="title">
          <p v-if="waiting" class="empty">
            {{ data.seasonStart ? 'La saison vient de commencer.' : 'Aucune partie enregistrée pour l’instant.' }}
            Les parties apparaîtront ici quelques minutes après leur fin.
          </p>
          <HistoryView v-else-if="tab === 'historique'" />
          <template v-else-if="ranking">
            <Board v-if="boardRows.length" :rows="boardRows" />
            <p v-else class="empty">Le classement apparaîtra dès les premiers relevés de rang ou de partie.</p>
            <Duos v-if="boardRows.length" />
          </template>
          <DailyView v-else-if="tab === 'daily'" />
          <ChampionsView v-else-if="tab === 'champions'" />
          <DuelView v-else-if="tab === 'duel'" />
          <Records v-else-if="tab === 'records'" :rows="rows" />
          <StatsView v-else-if="tab === 'stats'" />
          <PlayerView v-else :key="player.key" :row="player" />
        </section>
      </template>
    </main>
    <!-- Affiché avant les données, il occuperait le haut de la page puis sauterait en bas. -->
    <footer v-if="data || error" class="wrap">
      <p v-if="data" class="updated" :class="{ stale: error }">Mis à jour à {{ dateTime.format(data.generatedAt).slice(-5) }}</p>
      Les ratios du classement, du duel et des statistiques départagent les joueurs à partir de 10 parties. Les records de LP exigent au moins 95 % de parties mesurées.
      Les totaux du groupe comptent chaque match une fois et cumulent le temps individuel des joueurs suivis.
      L’historique présente une ligne par joueur et par partie.
      <br>Duo Daily n’est pas approuvé par Riot Games et ne reflète ni les opinions ni les avis de Riot Games ou de toute personne impliquée officiellement dans la production ou la gestion de League of Legends.
    </footer>
  </div>
</template>
