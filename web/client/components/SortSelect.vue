<script setup>
import { useSite } from '../useSite.js';

defineProps({ columns: Object, sort: String });
const { route, sortBy } = useSite();
</script>

<template>
  <div class="mobile-sort">
    <label for="sort">Trier par</label>
    <select id="sort" :value="sort" @change="sortBy($event.target.value, sort)">
      <option v-for="(label, key) in columns" :key="key" :value="key">{{ label }}</option>
    </select>
    <button class="action" :aria-label="route.dir < 0 ? 'Trier par ordre croissant' : 'Trier par ordre décroissant'" @click="sortBy(sort, sort)">
      {{ route.dir < 0 ? '↓' : '↑' }}
    </button>
  </div>
</template>
