<script setup>
import { computed } from 'vue';
import { dayOf } from '../../stats.js';
import { dailyRows } from '../model.js';
import { dayLong } from '../format.js';
import { useSite } from '../useSite.js';
import Board from '../components/Board.vue';
import Records from '../components/Records.vue';
import Duos from '../components/Duos.vue';
import MatchList from '../components/MatchList.vue';

const { data, day, now, rows, games, go } = useSite();
const days = computed(() => [...new Set(data.value.matches.map(g => g.day))]);
const prev = computed(() => days.value.findLast(d => d < day.value));
const next = computed(() => days.value.find(d => d > day.value));
const today = computed(() => dayOf(now.value));
const played = computed(() => dailyRows(rows.value));
const latest = computed(() => [...games.value].reverse());
function change(input) {
  if (input.validity.valid && input.value) go({ jour: input.value });
  else input.value = day.value;
}
</script>

<template>
  <div class="day-row">
    <h2 id="day-title" aria-live="polite">{{ day === today ? 'Aujourd’hui, ' : '' }}{{ dayLong.format(new Date(day)) }}</h2>
    <div class="day-pick" role="group" aria-label="Jour affiché">
      <button id="day-prev" class="action" :disabled="!prev" aria-label="Jour joué précédent" @click="go({ jour: prev })">‹</button>
      <input type="date" name="jour" aria-label="Choisir le jour" :value="day" :min="days[0] || today" :max="today" @change="change($event.target)">
      <button id="day-next" class="action" :disabled="!next" aria-label="Jour joué suivant" @click="go({ jour: next })">›</button>
    </div>
  </div>
  <template v-if="played.length">
    <p class="hint">Par gain de LP · Rang en fin de journée · Heure de Paris</p>
    <Board :rows="played" daily />
    <Records :rows="played" daily />
    <Duos daily />
    <h2>Toutes les parties</h2>
    <MatchList :games="latest" />
  </template>
  <p v-else-if="data.seasonStart && day < dayOf(data.seasonStart)" class="empty">
    Cette journée précède la saison affichée. <button class="action" @click="go({ jour: '' })">Dernière journée</button>
  </p>
  <p v-else class="empty">Aucune partie ce jour-là. Les flèches permettent de rejoindre les journées jouées.</p>
</template>
