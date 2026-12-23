<script setup>
import { computed, ref, watch } from 'vue';
import { useSite } from '../useSite.js';

const props = defineProps({ id: String, kind: { type: String, default: 'icon' }, named: Boolean });
const { data } = useSite();
const champ = computed(() => data.value.champions[props.id]);
const name = computed(() => champ.value?.name ?? props.id ?? 'Inconnu');
function artwork(kind) {
  const file = champ.value?.icon?.match(/(\w+)\.png$/)?.[1];
  return file && 'https://ddragon.leagueoflegends.com/cdn/img/champion/' + kind + '/' + file + '_0.jpg';
}
const src = computed(() => {
  if (props.kind === 'icon') return champ.value?.icon;
  return artwork(props.kind === 'banner' ? 'loading' : props.kind);
});
const failed = ref(false);
const wideFailed = ref(false);
watch(src, () => { failed.value = wideFailed.value = false; });
function bannerError(event) {
  if (event.target.currentSrc === artwork('splash')) wideFailed.value = true;
  else failed.value = true;
}
</script>

<template>
  <picture v-if="kind === 'banner' && src && !failed" class="art">
    <source v-if="!wideFailed" media="(min-width: 600px)" :srcset="artwork('splash')">
    <img :src="src" alt="" loading="lazy" @error="bannerError">
  </picture>
  <img v-else-if="src && !failed" :class="kind === 'icon' ? 'champ' : 'art'" :src="src" alt="" loading="lazy" @error="failed = true">
  <span v-else-if="kind === 'icon'" class="champ fallback" aria-hidden="true">{{ name.slice(0, 1) }}</span>
  <span v-if="named">{{ name }}</span>
</template>
