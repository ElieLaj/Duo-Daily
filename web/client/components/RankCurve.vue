<script setup>
import { computed, ref, watch } from 'vue';
import { entryAt, rankLabel, tierColor } from '../../../src/rank.js';
import { smoothPath } from '../../stats.js';
import { useSite } from '../useSite.js';
import { dateTime } from '../format.js';
import Rank from './Rank.vue';

// `hues` : une { color, dash } par joueur, quand la page leur attribue une couleur fixe.
const props = defineProps({ rows: Array, hues: Array });
const { since } = useSite();
const hover = ref(null);
const opened = ref(false);
const position = s => rankLabel(s) + ' ' + s.leaguePoints + ' LP';
const plot = computed(() => {
  const rows = props.rows;
  const series = rows
    .map((r, i) => ({ i, key: r.key, points: r.samples.filter((s) => s.t >= since.value) }))
    .filter((s) => s.points.length > 1);
  if (!series.length) return '';
  const W = 640;
  const H = 200;
  const duel = rows.length > 1;
  const t0 = Math.min(...series.map((s) => s.points[0].t));
  const t1 = Math.max(...series.map((s) => s.points.at(-1).t));
  for (const s of series) s.points = s.points.map((p, n, { length }) => ({ ...p, x: duel ? (p.t - t0) / (t1 - t0 || 1) : n / (length - 1) }));
  const all = series.flatMap((s) => s.points);
  const low = all.reduce((a, b) => (b.l < a.l ? b : a));
  const high = all.reduce((a, b) => (b.l > a.l ? b : a));

  const margin = Math.max(15, (high.l - low.l) * 0.08);
  let [lo, hi] = [low.l - margin, high.l + margin];
  // Moins de deux divisions à l'écran : on cadre sur des divisions entières.
  if (hi - lo < 200) [lo, hi] = [Math.floor(lo / 100) * 100, Math.ceil(hi / 100) * 100];
  // Une ligne par palier si l'écart le permet, sinon toutes les deux divisions, ou chacune.
  const step = [400, 200].find((s) => Math.floor(hi / s) - Math.ceil(lo / s) >= 2) ?? 100;
  const ticks = [];
  for (let l = Math.max(0, Math.ceil(lo / step) * step); l <= hi; l += step) ticks.push(l);

  // Hauteur de 0 à 1 dans le cadre, depuis le haut, comme `x` depuis la gauche.
  const y = (l) => (hi - l) / (hi - lo);

  const paths = series.map((s) => ({
    ...s,
    d: smoothPath(s.points.flatMap((p, n) => {
      const before = s.points[n - 1];
      const here = [p.x * W, y(p.l) * H];
      // Après une pause, le rang n'a pas glissé : il a tenu, puis changé d'un coup.
      return duel && before && p.x - before.x > 0.01 ? [[here[0] - 2, y(before.l) * H], here] : [here];
    })),
  }));

  const dateAt = (f) => (duel ? t0 + f * (t1 - t0) : all[Math.round(f * (all.length - 1))].t);
  const times = [0, 1 / 3, 2 / 3, 1].map((f) => [f, dateTime.format(dateAt(f))]);
  const short = t1 - t0 < 4 * 864e5;

  const colors = props.hues?.map((h) => h.color) ?? ['var(--blue)', 'var(--loss)'];
  const dashed = (i) => (props.hues ? props.hues[i].dash : i > 0);
  const edges = [hi, ...[2800,2400,2000,1600,1200,800,400].filter(l => l > lo && l < hi), lo];
  const stops = edges.slice(1).flatMap((bottom, i) => {
    const entry = entryAt((bottom + edges[i]) / 2);
    const color = entry.tier === 'PLATINUM' ? '#5cc3dc'
      : 'color-mix(in srgb, #' + tierColor(entry).toString(16).padStart(6,'0') + ' 78%, white)';
    return [edges[i], bottom].map(l => ({ offset: y(l), color }));
  });
  return { paths, times, ticks, duel, short, y, stops, colors, dashed, all, high, low };
});
watch(plot, () => { hover.value = null; });
function point(event) {
  const rect = event.currentTarget.getBoundingClientRect();
  const x = (event.clientX - rect.left) / rect.width;
  hover.value = plot.value.all.reduce((a,b) => Math.abs(a.x - x) < Math.abs(b.x - x) ? a : b);
}
const dots = computed(() => plot.value.paths.map(s => ({
  ...s, p: hover.value ? s.points.findLast(p => p.t <= hover.value.t) : s.points.at(-1),
})));
const readings = computed(() => [...plot.value.all].sort((a,b) => b.t - a.t));
</script>

<template>
  <figure v-if="plot" class="curve panel">
    <figcaption>Évolution du rang</figcaption>
    <p class="hint">{{ plot.duel ? 'Échelle de temps commune' : 'Relevés espacés uniformément' }} · Heure de Paris</p>
    <div v-for="s in plot.paths" :key="s.key" class="legend">
      <b v-if="plot.duel || hues" :style="{ color:plot.colors[s.i] }"><span aria-hidden="true">{{ !plot.duel ? '●' : plot.dashed(s.i) ? '┄' : '━' }}</span> {{ s.key }}</b>
      {{ dateTime.format(s.points[0].t) }} · {{ position(s.points[0]) }} → {{ dateTime.format(s.points.at(-1).t) }} · {{ position(s.points.at(-1)) }}
    </div>
    <div class="chart">
      <div class="ticks" aria-hidden="true">
        <span v-for="l in plot.ticks" :key="l" :style="{ top: plot.y(l)*100 + '%' }">
          {{ l > 2800 ? (l - 2800) + ' LP' : rankLabel(entryAt(l)) }}
        </span>
      </div>
      <div class="plot" @pointermove="point" @pointerdown="point" @pointerleave="hover = null">
        <svg viewBox="0 0 640 200" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="tier-line" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2="200">
              <stop v-for="(stop,i) in plot.stops" :key="i" :offset="stop.offset" :stop-color="stop.color"/>
            </linearGradient>
          </defs>
          <path v-for="l in plot.ticks" :key="l" :d="'M0,' + plot.y(l)*200 + 'H640'" stroke="#354464" stroke-dasharray="4 4"/>
          <!-- Toutes les zones d'abord : aucune ne voile la courbe d'un autre joueur. -->
          <path v-for="s in plot.paths" :key="'zone ' + s.key" :d="s.d + 'V200H' + s.points[0].x*640 + 'Z'" :fill="plot.duel ? plot.colors[s.i] : 'url(#tier-line)'" opacity=".12" />
          <path v-for="s in plot.paths" :key="s.key" :d="s.d" fill="none" :stroke="plot.duel ? plot.colors[s.i] : 'url(#tier-line)'" :stroke-dasharray="plot.duel && plot.dashed(s.i) ? '7 4' : undefined" stroke-width="2.5" />
        </svg>
        <template v-for="s in dots" :key="s.key">
          <i v-if="s.p" class="dot" :style="{ left:s.p.x*100+'%', top:plot.y(s.p.l)*100+'%', background:plot.colors[s.i] }"></i>
        </template>
        <div v-if="hover" class="tip" :style="{ left:hover.x*100+'%', transform:'translateX(' + (-hover.x*100) + '%)' }">
          {{ dateTime.format(hover.t) }}
          <div v-for="s in dots" :key="s.key"><i v-if="hues" class="key" :style="{ background:plot.colors[s.i] }"></i>{{ s.key }} · {{ s.p ? position(s.p) : '–' }}</div>
        </div>
      </div>
      <div class="times"><span v-for="[f,text] in plot.times" :key="f">{{ plot.short ? text : text.slice(0,5) }}</span></div>
    </div>
    <div v-if="!plot.duel" class="extremes">
      <span>Pic <Rank :entry="plot.high"/></span>
      <span>Plus bas <Rank :entry="plot.low"/></span>
    </div>
    <details @toggle="opened = $event.target.open">
      <summary>Voir les relevés ({{ plot.all.length }})</summary>
      <div v-if="opened" class="readings" tabindex="0">
        <table>
          <thead><tr><th>Date</th><th>Joueur</th><th>Rang</th></tr></thead>
          <tbody><tr v-for="p in readings" :key="p.p + ':' + p.t">
            <td>{{ dateTime.format(p.t) }}</td><td>{{ p.p }}</td><td>{{ position(p) }}</td>
          </tr></tbody>
        </table>
      </div>
    </details>
  </figure>
</template>
