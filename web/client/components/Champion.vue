<script setup>
import { computed, ref, watch } from 'vue';
import { useSite } from '../useSite.js';

const props = defineProps({ id: String, kind: { type: String, default: 'icon' }, named: Boolean });
const { data } = useSite();
const champ = computed(() => data.value.champions[props.id]);
const name = computed(() => champ.value?.name ?? props.id ?? 'Inconnu');
const src = computed(() => {
  const url = champ.value?.icon;
  if (props.kind === 'icon') return url;
  const file = url?.match(/(\w+)\.png$/)?.[1];
  return file && 'https://ddragon.leagueoflegends.com/cdn/img/champion/' + props.kind + '/' + file + '_0.jpg';
});
const failed = ref(false);
watch(src, () => { failed.value = false; });
</script>

<template>
  <img v-if="src && !failed" :class="kind === 'icon' ? 'champ' : 'art'" :src="src" alt="" loading="lazy" @error="failed = true">
  <span v-else-if="kind === 'icon'" class="champ fallback" aria-hidden="true">{{ name.slice(0, 1) }}</span>
  <span v-if="named">{{ name }}</span>
</template>
