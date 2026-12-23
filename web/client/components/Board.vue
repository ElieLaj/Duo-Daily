<script setup>
import { computed } from 'vue';
import { columns, ratios, minGames, sortedRows } from '../model.js';
import { coverage, fr, lpText, pct, tone } from '../format.js';
import { useSite } from '../useSite.js';
import Rank from './Rank.vue';
import Champion from './Champion.vue';
import PlayerName from './PlayerName.vue';

const props = defineProps({ rows: Array, daily: Boolean });
const { route, go, data, playerHref } = useSite();
const sort = computed(() => props.daily ? 'lp' : route.value.sort);
const dir = computed(() => props.daily ? -1 : route.value.dir);
const ordered = computed(() => props.daily ? props.rows : sortedRows(props.rows, sort.value, dir.value));
function order(key) {
  go({ tri: key, sens: key === sort.value && dir.value === -1 ? 'asc' : '' });
}
function openRow(event) {
  if (!event.target.closest('a') && !window.getSelection()?.toString()) event.currentTarget.querySelector('a').click();
}
</script>

<template>
  <div v-if="!daily" class="mobile-sort">
    <label for="sort">Trier par</label>
    <select id="sort" :value="sort" @change="order($event.target.value)">
      <option v-for="(label, key) in columns" :key="key" :value="key">{{ label }}</option>
    </select>
    <button class="action" :aria-label="dir < 0 ? 'Trier par ordre croissant' : 'Trier par ordre décroissant'" @click="order(sort)">
      {{ dir < 0 ? '↓' : '↑' }}
    </button>
  </div>
  <p v-if="ratios.has(sort)" class="hint">Les joueurs avec moins de {{ minGames }} parties apparaissent après les joueurs classés.</p>
  <div class="panel board-wrap">
    <table id="board" class="board" :aria-label="daily ? 'Bilan du jour par gain de LP' : 'Classement des joueurs'">
      <thead><tr>
        <th>#</th><th class="left">Joueur</th>
        <th v-for="(label, key) in columns" :key="key" :class="'col-' + key"
            :aria-sort="key === sort ? (dir < 0 ? 'descending' : 'ascending') : undefined">
          <template v-if="daily">{{ label }}</template>
          <button v-else :data-sort="key" @click="order(key)">
            {{ label }} <span aria-hidden="true">{{ key === sort ? (dir < 0 ? '↓' : '↑') : '↕' }}</span>
          </button>
        </th>
        <th class="recent">10 dernières parties</th>
      </tr></thead>
      <tbody>
        <tr v-for="(r, i) in ordered" :key="r.key" :data-p="r.key" @click="openRow">
          <td class="position">{{ i + 1 }}</td>
          <td class="identity">
            <a class="player" :id="'row-' + r.key" :href="playerHref(r.key)">
              <Champion v-if="r.main" :id="r.main" />
              <span v-else class="champ fallback" aria-hidden="true">{{ r.key.slice(0, 1) }}</span>
              <PlayerName :id="r.key" />
            </a>
            <small v-if="ratios.has(sort) && r.games < minGames" class="threshold">{{ r.games }}/{{ minGames }} parties · hors classement</small>
          </td>
          <td class="col-ladder"><Rank :entry="r.current" /></td>
          <td class="col-lp">
            <strong :class="tone(r.lp)">{{ lpText(r) }}</strong>
            <small v-if="coverage(r)">{{ coverage(r) }}</small>
          </td>
          <td class="col-games"><span class="sr">Parties </span>{{ r.games }} <small>{{ r.wins }}V {{ r.losses }}D</small></td>
          <td class="col-winrate"><span class="sr">Winrate </span>{{ pct(r.winrate) }}
            <span v-if="r.games" class="bar"><i :style="{ width: r.winrate * 100 + '%' }"></i></span>
          </td>
          <td class="col-kda" :class="{ selected: sort === 'kda' }"><span>KDA </span>{{ fr(r.kda, 2) }}</td>
          <td class="col-mvp" :class="{ selected: sort === 'mvp' }"><span>Note </span>{{ fr(r.mvp) }}</td>
          <td class="col-streak" :class="[tone(r.streak), { selected: sort === 'streak' }]">
            <span>Série </span>{{ r.streak ? Math.abs(r.streak) + (r.streak > 0 ? ' V' : ' D') : '–' }}
          </td>
          <td class="recent">
            <div class="last">
              <span v-for="g in r.list.slice(-10)" :key="g.id" :class="g.w ? 'win' : 'loss'"
                    :title="(data.champions[g.c]?.name ?? g.c) + (g.w ? ' · Victoire' : ' · Défaite')">
                <Champion :id="g.c" /><span class="sr">{{ g.c }} {{ g.w ? 'victoire' : 'défaite' }}</span>
              </span>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
  <p v-if="rows.some(r => r.splitBatch)" class="hint">
    Certains relevés regroupent plusieurs parties. Leur variation de LP est exclue si une partie du groupe manque dans la période.
  </p>
</template>
