<script setup>
import { ref } from 'vue';
import { clock, dateTime, fr, kda, signed, tone } from '../format.js';
import { useSite } from '../useSite.js';
import Champion from './Champion.vue';
import PlayerName from './PlayerName.vue';

defineProps({ games: Array, personal: Boolean });
const { playerHref } = useSite();
const expanded = ref(new Set());
const id = g => g.id + ':' + g.p;
function toggle(key) {
  if (expanded.value.has(key)) expanded.value.delete(key);
  else expanded.value.add(key);
}
</script>

<template>
  <div class="matches panel" :class="{ personal }">
    <div class="match-head" aria-hidden="true">
      <span>Date</span><span v-if="!personal">Joueur</span><span>Champion</span><span>Résultat</span>
      <span>K / D / A</span><span>LP</span><span>CS</span><span>Durée</span><span>Note</span>
    </div>
    <ul class="match-list">
      <li v-for="g in games" :key="id(g)" class="match" :class="{ lost: !g.w }">
        <time :datetime="new Date(g.t).toISOString()">{{ dateTime.format(g.t) }}</time>
        <a v-if="!personal" :id="'match-' + id(g)" class="player" :href="playerHref(g.p)"><PlayerName :id="g.p" /></a>
        <span class="champ-cell"><Champion :id="g.c" named /></span>
        <b class="result" :class="g.w ? 'win' : 'loss'">{{ g.w ? 'Victoire' : 'Défaite' }}</b>
        <span class="score"><span class="sr">K/D/A </span>{{ kda(g) }}
          <small v-if="personal && g.k != null && g.a != null && g.d != null">{{ fr((g.k + g.a) / Math.max(g.d, 1), 2) }} KDA</small>
        </span>
        <strong class="delta" :class="g.lpn === 1 && tone(g.lp)">
          <template v-if="g.lpn === 1 && g.lp != null">{{ signed(g.lp) }} LP</template>
          <template v-else>– LP<span class="sr"> non mesurés individuellement</span></template>
        </strong>
        <button class="expand" :aria-expanded="expanded.has(id(g))" @click="toggle(id(g))">
          {{ expanded.has(id(g)) ? 'Réduire' : 'Détails' }} <span aria-hidden="true">{{ expanded.has(id(g)) ? '−' : '+' }}</span>
        </button>
        <div class="details" :class="{ open: expanded.has(id(g)) }">
          <span><span class="label">CS </span>{{ g.cs ?? '–' }} <small v-if="g.cs != null && g.dur">{{ fr(g.cs * 60 / g.dur) }}/min</small></span>
          <span><span class="label">Durée </span>{{ clock(g.dur) }}</span>
          <span><span class="label">Note </span>{{ fr(g.mvp) }}</span>
        </div>
      </li>
    </ul>
  </div>
</template>
