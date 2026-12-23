<script setup>
import { nameOf } from '../format.js';
defineProps({ id: String });
</script>

<template>
  <span class="player-name">{{ nameOf(id) }}<small>{{ id.slice(nameOf(id).length) }}</small></span>
</template>
