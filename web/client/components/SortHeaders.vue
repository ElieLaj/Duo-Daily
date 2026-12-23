<script setup>
import { useSite } from '../useSite.js';

defineProps({ columns: Object, sort: String });
const { route, sortBy } = useSite();
</script>

<template>
  <th v-for="(label, key) in columns" :key="key" :class="'col-' + key"
      :aria-sort="key === sort ? (route.dir < 0 ? 'descending' : 'ascending') : undefined">
    <button :data-sort="key" @click="sortBy(key, sort)">
      {{ label }} <span aria-hidden="true">{{ key === sort ? (route.dir < 0 ? '↓' : '↑') : '↕' }}</span>
    </button>
  </th>
</template>
