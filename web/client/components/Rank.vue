<script setup>
import { APEX_TIERS, TIERS, rankLabel } from '../../../src/rank.js';
defineProps({ entry: Object });
const tiers = [...TIERS, ...APEX_TIERS];
</script>

<template>
  <span class="rank">
    <i v-if="entry" class="crest" aria-hidden="true" :style="{ backgroundPositionX: tiers.indexOf(entry.tier) / 9 * 100 + '%' }"></i>
    <span>{{ rankLabel(entry) }} <small v-if="entry">{{ entry.leaguePoints }} LP</small></span>
  </span>
</template>
