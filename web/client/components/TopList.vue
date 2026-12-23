<script setup>
import { nameOf, plural } from '../format.js';
import { useSite } from '../useSite.js';
import Champion from './Champion.vue';

defineProps({ rows: Array, value: Function, places: Map, wide: Boolean, empty: String });
const { playerHref } = useSite();
</script>

<template>
  <ol v-if="rows.length" class="top" :class="{ wide }">
    <li v-for="r in rows" :key="r.key">
      <a :href="playerHref(r.key)" :title="r.key">
        <span class="seat">
          <span v-if="r.avatar" class="shield"><img :src="r.avatar" alt=""></span>
          <Champion v-else-if="r.main" :id="r.main" />
          <span v-else class="champ fallback" aria-hidden="true">{{ r.key.slice(0, 1) }}</span>
          <b v-if="places.has(r.key)"><span class="sr">Classement actuel </span>{{ places.get(r.key) }}</b>
        </span>
        <span class="name">{{ nameOf(r.key) }}</span>
        <strong>{{ value(r) }}</strong>
        <small>{{ plural(r.games, 'partie') }}</small>
      </a>
    </li>
  </ol>
  <p v-else class="hint">{{ empty }}</p>
</template>
