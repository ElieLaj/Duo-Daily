<script setup>
import { computed, ref } from 'vue';
import { useSite } from '../useSite.js';
import { useHighlight } from '../useHighlight.js';
import { nameOf, pct, plural } from '../format.js';
import { sortedRows } from '../model.js';
import Rank from './Rank.vue';
import Champion from './Champion.vue';
import Medal from './Medal.vue';
import '../podium.css';

const props = defineProps({ rows: Array });
const { route, playerHref } = useSite();
const folded = ref(false);
const { origin: lights, box: target, events: playerEvents } = useHighlight();
const beamLength = 500;
function aim(source) {
  // Le faisceau part à la verticale et pivote autour de son extrémité haute.
  const { x, y, height, containerWidth } = target.value;
  const dx = x - source * containerWidth;
  const dy = y + height * 0.42;
  return `rotate(${-Math.atan2(dx, dy)}rad) scaleY(${Math.hypot(dx, dy) / beamLength})`;
}
const leaders = computed(() => sortedRows(props.rows.filter(r => r.current), 'ladder', -1).slice(0, 3));
</script>

<template>
  <div v-if="leaders.length && route.sort === 'ladder' && route.dir === -1" class="stage">
    <div v-if="!folded" ref="lights" class="spotlights" aria-hidden="true" :class="{ aimed: target }">
      <i v-for="source in [0.09, 0.91]" :key="source"
         :style="{ left: source * 100 + '%', height: beamLength + 'px', transform: target ? aim(source) : undefined }"></i>
    </div>
    <div v-if="!folded" id="podium" role="group" aria-label="Podium au rang actuel">
      <a v-for="(r, i) in leaders" :id="'podium-' + i" :key="r.key + ':' + i"
         class="contender" :class="'place-' + (i + 1)" :href="playerHref(r.key)" :title="r.key" v-on="playerEvents">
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
        <Medal :place="i + 1" :photo="r.avatar" />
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
