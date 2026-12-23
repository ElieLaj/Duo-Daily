<script setup>
import { computed } from 'vue';
import { duos } from '../../stats.js';
import { minGames } from '../model.js';
import { clock, dateOnly, fr, kda, lpText, pct, plural } from '../format.js';
import { useSite } from '../useSite.js';
import Champion from './Champion.vue';
import PlayerName from './PlayerName.vue';

const props = defineProps({ rows: Array, daily: Boolean });
const { data, games, playerHref } = useSite();
const best = (list, key) => list.reduce((a,b) => a && a[key] >= b[key] ? a : b, null);
const pairs = computed(() => {
  const all = duos(games.value);
  return props.daily ? all : all.filter(d => d.games >= 3).slice(0, 10);
});

const records = computed(() => {
  const played = props.rows.filter(r => r.games);
  const qualified = played.filter(r => r.games >= minGames);
  const complete = played.filter(r => r.measuredGames === r.games);
  const cards = [];
  function add(title, r, value, detail) {
    if (r) cards.push({ title, key: r.key, champion: r.main, value: value(r), detail: detail(r) });
  }
  const score = r => r.wins + ' V · ' + r.losses + ' D';
  const count = r => plural(r.games, 'partie');
  const streak = key => best(played.filter(r => r[key] >= (props.daily ? 2 : 1)), key);
  if (!props.daily) {
    add('Meilleur winrate', best(qualified, 'winrate'), r => pct(r.winrate), score);
    add('Meilleure note moyenne', best(qualified.filter(r => r.mvp != null), 'mvp'), r => fr(r.mvp) + ' / 10', count);
    add('Le plus de morts par partie', best(qualified.map(r => ({ ...r, avg: r.deaths / r.games })), 'avg'),
      r => fr(r.avg), r => r.deaths + ' morts au total');
  }
  add('Plus forte progression', best(complete.filter(r => r.lp > 0), 'lp'), lpText, score);
  if (props.daily) add('Plus grosse chute', complete.filter(r => r.lp < 0).sort((a,b) => a.lp - b.lp)[0], lpText, score);
  add('Meilleure série de victoires', streak('bestWin'), r => r.bestWin + ' de suite', score);
  add('Plus longue série de défaites', streak('bestLoss'), r => r.bestLoss + ' de suite', score);
  add('Le plus de parties', best(played, 'games'), count, r => fr(r.seconds / 3600) + ' h en jeu');
  add('Meilleur KDA', best(props.daily ? played : qualified, 'kda'), r => fr(r.kda, 2),
    r => [r.kills, r.deaths, r.assists].join('/') + ' en ' + count(r));
  return cards;
});

const single = computed(() => {
  const titles = { k: 'Le plus de kills', a: 'Le plus d’assists', d: 'Le plus de morts', mvp: 'Meilleure note', cs: 'Le plus de CS', dur: 'Partie la plus longue' };
  return Object.entries(titles).flatMap(([key, title]) => {
    const g = best(games.value.filter(g => g[key] != null), key);
    if (!g) return [];
    const value = key === 'mvp' ? fr(g.mvp) + ' / 10' : key === 'dur' ? clock(g.dur) : g[key];
    const detail = [data.value.champions[g.c]?.name ?? g.c, kda(g), g.w ? 'Victoire' : 'Défaite'];
    if (!props.daily) detail.push(dateOnly.format(g.t));
    return [{ title, key: g.p, champion: g.c, value, detail: detail.join(' · ') }];
  });
});
</script>

<template>
  <template v-for="[title, cards] in [[daily ? 'Records du jour' : 'Records des joueurs', records], ['Sur une seule partie', single]]" :key="title">
    <h2>{{ title }}</h2>
    <div v-if="cards.length" class="cards">
      <a v-for="c in cards" :key="c.title" :href="playerHref(c.key)" class="card">
        <Champion :id="c.champion" kind="loading" />
        <span>{{ c.title }}</span><strong>{{ c.value }}</strong>
        <PlayerName :id="c.key" /><small>{{ c.detail }}</small>
      </a>
    </div>
    <p v-else class="hint">Pas encore assez de données pour ces records.</p>
  </template>
  <template v-if="pairs.length || !daily">
    <h2>{{ daily ? 'Duos du jour' : 'Duos les plus joués' }}</h2>
    <div v-if="pairs.length" class="panel">
      <div v-for="pair in pairs" :key="JSON.stringify(pair.players)" class="pair">
        <div><a v-for="p in pair.players" :key="p" :href="playerHref(p)">{{ p }}</a></div>
        <span>{{ plural(pair.games, 'partie') }}</span>
        <span>{{ pair.wins }} V · {{ pair.games - pair.wins }} D</span>
        <b>{{ pct(pair.wins / pair.games) }}</b>
      </div>
    </div>
    <p v-else class="hint">Aucun duo avec au moins 3 parties sur cette période.</p>
  </template>
</template>
