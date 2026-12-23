<script setup>
import { computed, watchEffect } from 'vue';
import { tabs } from './model.js';
import { dateOnly, dateTime, nameOf, plural } from './format.js';
import { provideSite } from './useSite.js';
import HistoryView from './views/HistoryView.vue';
import BoardView from './views/BoardView.vue';
import DailyView from './views/DailyView.vue';
import ChampionsView from './views/ChampionsView.vue';
import DuelView from './views/DuelView.vue';
import PlayerView from './views/PlayerView.vue';
import Records from './components/Records.vue';

const { data, games, rows, route, player, href, follow, go, load, loading, error } = provideSite();
const tab = computed(() => route.value?.tab);
const title = computed(() => tab.value === 'joueur' ? nameOf(player.value.key) : tabs[tab.value]);
const totals = computed(() => {
  const list = games.value;
  const players = new Set(list.map(g => g.p)).size;
  const matches = new Set(list.map(g => g.id)).size;
  const hours = Math.round(list.reduce((sum,g) => sum + (g.dur ?? 0), 0) / 3600);
  return [plural(players, 'joueur') + (players > 1 ? ' actifs' : ' actif'), plural(matches, 'partie'), hours + ' h cumulées'];
});
watchEffect(() => { if (title.value) document.title = title.value + ' – Duo Daily'; });
</script>

<template>
  <div @click="follow">
    <header class="mast">
      <div class="wrap top">
        <a class="brand" href="#" aria-label="Duo Daily, classement"><img src="/logo.png" width="60" height="45" alt="">DUO <em>DAILY</em></a>
        <nav v-if="data" aria-label="Vues">
          <a v-for="(label, key) in tabs" :key="key" :data-tab="key" :aria-current="key === tab ? 'page' : undefined"
             :href="href({ vue: key === 'classement' ? '' : key, joueur: '' })">{{ label }}</a>
        </nav>
        <span v-if="data" class="updated" :class="{ stale: error }">Mis à jour à {{ dateTime.format(data.generatedAt).slice(-5) }}</span>
      </div>
    </header>
    <main class="wrap" tabindex="-1">
      <div v-if="error" class="notice" role="alert">
        {{ data ? 'Mise à jour retardée. Derniers résultats connus.' : 'Données indisponibles. Nouvelle tentative automatique dans deux minutes.' }}
        <button class="action" :disabled="loading" @click="load">{{ loading ? 'Chargement…' : 'Réessayer' }}</button>
      </div>
      <p v-if="!data && !error" class="empty" role="status">Chargement des statistiques…</p>
      <template v-if="data">
        <div class="title-row">
          <div>
            <div class="eyebrow">SoloQ <template v-if="data.seasonStart && tab !== 'daily'"> · Saison du {{ dateOnly.format(data.seasonStart) }}</template></div>
            <h1>{{ title }}</h1>
          </div>
          <div v-if="tab !== 'daily'" class="periods" role="group" aria-label="Période">
            <button v-for="p in [0,30,7]" :key="p" :data-period="p" :aria-pressed="route.period === p" @click="go({ periode: p })">
              {{ p ? p + ' jours' : data.seasonStart ? 'Saison' : 'Tout' }}
            </button>
          </div>
        </div>
        <div v-if="!['joueur','historique','duel'].includes(tab)" id="chips">
          <span v-for="item in totals" :key="item">{{ item }}</span>
        </div>
        <section :id="tab" :key="tab" :aria-label="title">
          <HistoryView v-if="tab === 'historique'" />
          <BoardView v-else-if="tab === 'classement'" />
          <DailyView v-else-if="tab === 'daily'" />
          <ChampionsView v-else-if="tab === 'champions'" />
          <DuelView v-else-if="tab === 'duel'" />
          <Records v-else-if="tab === 'records'" :rows="rows" />
          <PlayerView v-else :key="player.key" :row="player" />
        </section>
      </template>
    </main>
    <footer class="wrap">
      Les ratios du classement et du duel départagent les joueurs à partir de 10 parties. Les records de LP exigent un suivi complet.
      Les totaux du groupe comptent chaque match une fois et cumulent le temps individuel des joueurs suivis.
      L’historique présente une ligne par joueur et par partie.
      <br>Duo Daily n’est pas approuvé par Riot Games et ne reflète ni les opinions ni les avis de Riot Games ou de toute personne impliquée officiellement dans la production ou la gestion de League of Legends.
    </footer>
  </div>
</template>
