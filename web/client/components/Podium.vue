<script setup>
import { computed, ref } from 'vue';
import { useSite } from '../useSite.js';
import { nameOf, pct, plural } from '../format.js';
import { sortedRows } from '../model.js';
import Rank from './Rank.vue';
import Champion from './Champion.vue';
import Medal from './Medal.vue';
import '../podium.css';

const props = defineProps({ rows: Array });
const { route, playerHref } = useSite();
const folded = ref(false);
const leaders = computed(() => sortedRows(props.rows.filter(r => r.current), 'ladder', -1).slice(0, 3));
</script>

<template>
  <div v-if="leaders.length && route.sort === 'ladder' && route.dir === -1" class="stage">
    <div v-if="!folded" id="podium" role="group" aria-label="Podium au rang actuel">
      <a v-for="(r, i) in leaders" :id="'podium-' + i" :key="r.key + ':' + i"
         class="contender" :class="'place-' + (i + 1)" :href="playerHref(r.key)" :title="r.key">
        <span class="sr">{{ i + 1 }}{{ i ? 'e' : 'er' }} du classement · </span>
        <div class="rim">
          <div class="portrait">
            <Champion v-if="r.main" :id="r.main" kind="loading" />
            <span class="initial" aria-hidden="true">{{ Array.from(nameOf(r.key))[0] }}</span>
            <div class="identityplate">
              <strong class="nick" :class="{ long: nameOf(r.key).length > 10 }">{{ nameOf(r.key) }}</strong>
              <Rank :entry="r.current" />
              <span v-if="r.games" class="results"><b>{{ pct(r.winrate) }}</b> de victoires · {{ plural(r.games, 'partie') }}</span>
              <span v-else class="results">Aucune partie sur la période</span>
            </div>
          </div>
        </div>
        <Medal :place="i + 1" />
      </a>
    </div>
    <div class="separator">
      <button :aria-expanded="!folded" :aria-label="folded ? 'Afficher le podium' : 'Replier le podium'"
              :title="folded ? 'Afficher le podium' : 'Replier le podium'" @click="folded = !folded">
        <svg viewBox="0 0 48 32" width="46" height="32" fill="currentColor" aria-hidden="true">
          <path d="M1 22 24 6 47 22 24 13Z M12 25 24 18 36 25 24 22Z"/>
        </svg>
        <span v-if="folded">Podium</span>
      </button>
    </div>
  </div>
</template>
