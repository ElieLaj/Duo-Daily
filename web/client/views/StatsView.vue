<script setup>
import { computed, ref } from 'vue';
import { breakdown, tally, timeAtTop } from '../../stats.js';
import { minGames, sortedRows, topRows } from '../model.js';
import { dateOnly, fr, nameOf, num, pct, plural, roles, timeSpan } from '../format.js';
import { useSite } from '../useSite.js';
import Champion from '../components/Champion.vue';
import RankCurve from '../components/RankCurve.vue';
import TopList from '../components/TopList.vue';
import '../stats.css';

const { data, games, rows, since, now, href, playerHref } = useSite();
const historyHref = (fc, fj = '') => href({ vue: 'historique', fc, fj, fr: '' });
const championName = id => data.value.champions[id]?.name ?? id;

const places = computed(() => new Map(
  sortedRows(rows.value.filter(r => r.current), 'ladder', -1).map((r, i) => [r.key, i + 1])
));
const played = computed(() => rows.value.filter(r => r.games));
const qualified = computed(() => played.value.filter(r => r.games >= minGames));
const threshold = 'Personne n’a encore ' + minGames + ' parties sur cette période.';
const tops = computed(() => [
  ['Kills', topRows(played.value, 'kills'), r => num(r.kills)],
  ['Morts', topRows(played.value, 'deaths'), r => num(r.deaths)],
  ['Assists', topRows(played.value, 'assists'), r => num(r.assists)],
  ['CS / min', topRows(qualified.value, 'csMin'), r => fr(r.csMin, 2)],
]);

const byRole = computed(() => breakdown(games.value, g => roles[g.role]).sort((a, b) => b.winrate - a.winrate));
const meta = computed(() => breakdown(games.value, g => g.c).slice(0, 10));
const pools = computed(() => played.value.map(r => ({ ...r, pool: r.champions.filter(c => c.id) })));
const widest = computed(() => pools.value.reduce((a, b) => (a && a.pool.length >= b.pool.length ? a : b), null));
const oneTrick = computed(() => pools.value
  .filter(r => r.pool.length)
  .map(r => ({ key: r.key, games: r.games, pick: r.pool[0] }))
  .reduce((a, b) => (a && a.pick.games >= b.pick.games ? a : b), null));

const throne = computed(() => {
  const byKey = new Map(rows.value.map(r => [r.key, r]));
  return timeAtTop(data.value.samples, since.value, data.value.past || now.value).slice(0, 5)
    .map(({ key, ms }) => ({ ...byKey.get(key), held: ms / 1000 }));
});

// Compteurs ajoutés au bot après coup : les parties plus anciennes n'en ont pas.
const counted = computed(() => games.value.filter(g => g.pings != null).length);
const counters = computed(() => {
  if (!counted.value) return {};
  const top = valueOf => topRows(played.value.map(r => ({ ...r, ...tally(r.list, valueOf) })), 'total');
  return {
    pings: top(g => g.pings),
    flash: top(g => g.flash),
    solo: top(g => g.solo),
    wards: top(g => g.wards),
    ff: top(g => g.ff == null ? null : Number(!g.w && g.ff)),
    crabs: tally(games.value, g => g.crabs),
    penta: games.value.findLast(g => g.penta > 0),
  };
});

// Une partie jouée à deux compte une fois. Le temps de jeu reste individuel.
const totals = computed(() => {
  const count = list => new Set(list.map(g => g.id)).size;
  return {
    games: count(games.value),
    wins: count(games.value.filter(g => g.w)),
    losses: count(games.value.filter(g => !g.w)),
    seconds: games.value.reduce((sum, g) => sum + (g.dur ?? 0), 0),
  };
});

// Huit teintes contrôlées pour le daltonisme sur le fond des panneaux. Au-delà,
// elles reviennent en pointillés. La couleur suit le joueur, pas la sélection.
const palette = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
const hues = computed(() => new Map(data.value.players.map(p => p.key).sort()
  .map((key, i) => [key, { color: palette[i % palette.length], dash: i >= palette.length }])));
const traceable = computed(() => sortedRows(
  rows.value.filter(r => r.samples.filter(s => s.t >= since.value).length > 1), 'ladder', -1
));
const picked = ref(null);
const chosen = computed(() => new Set(picked.value ?? traceable.value.slice(0, 3).map(r => r.key)));
const traced = computed(() => traceable.value.filter(r => chosen.value.has(r.key)));
function toggle(key) {
  const next = new Set(chosen.value);
  if (!next.delete(key)) next.add(key);
  picked.value = [...next];
}
</script>

<template>
  <template v-if="played.length">
    <p class="hint">
      La pastille indique la place {{ data.past ? 'finale' : 'actuelle' }} au classement. KDA et CS / min à partir de {{ minGames }} parties.
      <template v-if="counted && counted < games.length">Pings, Flash, solo kills, wards, FF, pentakills et carapateurs ne sont relevés que depuis peu : chaque total indique le nombre de parties comptées.</template>
    </p>
    <div class="stats">
      <div class="panel stat">
        <h2>KDA</h2>
        <TopList wide :rows="topRows(qualified, 'kda')" :value="r => fr(r.kda, 2)" :places="places" :empty="threshold" />
      </div>

      <div class="panel stat">
        <h2>Le top</h2>
        <div class="tops">
          <div v-for="[label, list, value] in tops" :key="label">
            <h3>{{ label }}</h3>
            <TopList :rows="list" :value="value" :places="places" :empty="label === 'CS / min' ? threshold : 'Rien à classer.'" />
          </div>
        </div>
      </div>

      <div v-if="byRole.length" class="panel stat">
        <h2>Winrate par poste</h2>
        <ul class="roles">
          <li v-for="r in byRole" :key="r.key">
            <h3>{{ r.key }}</h3>
            <strong class="figure">{{ pct(r.winrate) }}</strong>
            <span><b class="win">{{ r.wins }} V</b> · <b class="loss">{{ r.losses }} D</b></span>
          </li>
        </ul>
      </div>

      <div v-if="widest?.pool.length" class="panel stat pool" :class="{ full: counters.penta }">
        <h2>La plus grande champion pool</h2>
        <p><a :href="playerHref(widest.key)">{{ nameOf(widest.key) }}</a> avec {{ plural(widest.pool.length, 'champion') }}</p>
        <ul>
          <li v-for="c in widest.pool" :key="c.id">
            <a :href="historyHref(c.id, widest.key)" :title="championName(c.id) + ' · ' + plural(c.games, 'partie')">
              <Champion :id="c.id" /><span class="sr">{{ championName(c.id) }}, {{ plural(c.games, 'partie') }}</span>
            </a>
          </li>
        </ul>
      </div>
      <a v-if="counters.penta" class="card stat trick" :href="playerHref(counters.penta.p)">
        <Champion :id="counters.penta.c" kind="loading" />
        <h2>Dernier pentakill</h2>
        <strong>{{ nameOf(counters.penta.p) }}</strong>
        <b>Le {{ dateOnly.format(counters.penta.t) }}<template v-if="counters.penta.c"> avec {{ championName(counters.penta.c) }}</template></b>
      </a>
      <a v-if="oneTrick" class="card stat trick" :href="historyHref(oneTrick.pick.id, oneTrick.key)">
        <Champion :id="oneTrick.pick.id" kind="loading" />
        <h2>Le one trick pony</h2>
        <strong>{{ nameOf(oneTrick.key) }}</strong>
        <b>{{ championName(oneTrick.pick.id) }}, {{ num(oneTrick.pick.games) }} fois</b>
        <small>{{ pct(oneTrick.pick.games / oneTrick.games) }} de ses parties · {{ pct(oneTrick.pick.wins / oneTrick.pick.games) }} de victoires</small>
      </a>

      <div v-if="meta.length" class="panel stat">
        <h2>La méta du groupe</h2>
        <ol class="meta">
          <li v-for="c in meta" :key="c.key">
            <a :href="historyHref(c.key)"><Champion :id="c.key" /><b>{{ championName(c.key) }}</b><small>{{ plural(c.games, 'partie') }}</small></a>
          </li>
        </ol>
      </div>

      <template v-if="counted">
        <div class="panel stat half">
          <h2>Accro aux pings</h2>
          <TopList :rows="counters.pings" :value="r => num(r.total)" :places="places" empty="Aucun ping, un miracle." />
        </div>
        <div class="panel stat half">
          <h2>Flash</h2>
          <TopList :rows="counters.flash" :value="r => num(r.total)" :places="places" empty="Aucun Flash lancé." />
        </div>
        <div class="panel stat half">
          <h2>Solo kills</h2>
          <TopList :rows="counters.solo" :value="r => num(r.total)" :places="places" empty="Aucun solo kill." />
        </div>
      </template>
      <div class="panel stat half">
        <h2>Le plus de temps dans la Faille</h2>
        <TopList :rows="topRows(played, 'seconds')" :value="r => timeSpan(r.seconds)" :places="places" empty="Durées inconnues." />
      </div>
      <template v-if="counted">
        <div class="panel stat half">
          <h2>Le plus de control wards placées</h2>
          <TopList :rows="counters.wards" :value="r => num(r.total)" :places="places" empty="Aucune control ward placée." />
        </div>
        <div class="panel stat half">
          <h2>Le plus de parties perdues par FF</h2>
          <TopList :rows="counters.ff" :value="r => num(r.total)" :places="places" empty="Aucune défaite par FF." />
        </div>
      </template>
      <div class="panel stat half">
        <h2>La plus longue winstreak</h2>
        <TopList :rows="topRows(played, 'bestWin')" :value="r => r.bestWin + ' V'" :places="places" empty="Aucune victoire sur cette période." />
      </div>

      <div class="panel stat half">
        <h2>Le temps passé en n° 1</h2>
        <TopList :rows="throne" :value="r => timeSpan(r.held)" :places="places" empty="Aucun relevé de rang sur cette période." />
      </div>
      <div class="panel stat half">
        <h2>Stats globales</h2>
        <dl class="totals">
          <div><dt>{{ totals.games > 1 ? 'Parties' : 'Partie' }}</dt><dd class="figure">{{ num(totals.games) }}</dd></div>
          <div><dt>{{ totals.wins > 1 ? 'Victoires' : 'Victoire' }}</dt><dd class="figure">{{ num(totals.wins) }}</dd></div>
          <div><dt>{{ totals.losses > 1 ? 'Défaites' : 'Défaite' }}</dt><dd class="figure">{{ num(totals.losses) }}</dd></div>
          <div><dt>De jeu</dt><dd class="figure">{{ timeSpan(totals.seconds) }}</dd></div>
        </dl>
      </div>
      <div v-if="counted" class="panel stat half crabs">
        <h2>Adieu Jean-Michel</h2>
        <p><b class="figure">{{ num(counters.crabs.total) }}</b> {{ counters.crabs.total > 1 ? 'carapateurs tués' : 'carapateur tué' }} en {{ plural(counters.crabs.games, 'partie') }}</p>
      </div>
    </div>

    <template v-if="traceable.length">
      <h2>Historique des LP</h2>
      <div class="picks" role="group" aria-label="Joueurs affichés sur la courbe">
        <button v-for="r in traceable" :key="r.key" class="action pick" :aria-pressed="chosen.has(r.key)" :title="r.key" @click="toggle(r.key)">
          <i aria-hidden="true" :style="{ borderTop: '3px ' + (hues.get(r.key).dash ? 'dashed ' : 'solid ') + hues.get(r.key).color }"></i>{{ nameOf(r.key) }}
        </button>
        <button class="reset" :disabled="!traced.length" @click="picked = []">Effacer le graphique</button>
      </div>
      <RankCurve v-if="traced.length" :rows="traced" :hues="traced.map(r => hues.get(r.key))" />
      <p v-else class="empty">Sélectionne un ou plusieurs joueurs pour tracer leur courbe.</p>
    </template>
  </template>
  <p v-else class="empty">Aucune partie sur cette période.</p>
</template>
