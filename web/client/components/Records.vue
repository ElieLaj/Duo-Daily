<script setup>
import { computed } from 'vue';
import { groupBy } from '../../stats.js';
import { lpTracked, minGames, singleRecord } from '../model.js';
import { clock, coverage, dateOnly, fr, kda, lpText, pct, plural } from '../format.js';
import { useSite } from '../useSite.js';
import Champion from './Champion.vue';
import PlayerName from './PlayerName.vue';

const props = defineProps({ rows: Array, daily: Boolean });
const { data, games, playerHref } = useSite();
const best = (list, key) => list.reduce((a,b) => a && a[key] >= b[key] ? a : b, null);

const records = computed(() => {
  const played = props.rows.filter(r => r.games);
  const qualified = played.filter(r => r.games >= minGames);
  const tracked = played.filter(lpTracked);
  const cards = [];
  function add(title, r, value, detail) {
    if (r) cards.push({ title, key: r.key, champion: r.main, value: value(r), detail: detail(r) });
  }
  const score = r => r.wins + ' V · ' + r.losses + ' D';
  const lpScore = r => [score(r), coverage(r)].filter(Boolean).join(' · ');
  const count = r => plural(r.games, 'partie');
  const streak = key => best(played.filter(r => r[key] >= (props.daily ? 2 : 1)), key);
  if (!props.daily) {
    add('Meilleur winrate', best(qualified, 'winrate'), r => pct(r.winrate), score);
    add('Meilleure note moyenne', best(qualified.filter(r => r.mvp != null), 'mvp'), r => fr(r.mvp) + ' / 10', count);
    add('Le plus de morts par partie', best(qualified.map(r => ({ ...r, avg: r.deaths / r.games })), 'avg'),
      r => fr(r.avg), r => r.deaths + ' morts au total');
  }
  add('Plus forte progression', best(tracked.filter(r => r.lp > 0), 'lp'), lpText, lpScore);
  if (props.daily) add('Plus grosse chute', tracked.filter(r => r.lp < 0).sort((a,b) => a.lp - b.lp)[0], lpText, lpScore);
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
    const { game: g, ties } = singleRecord(games.value, key);
    if (!g) return [];
    const value = key === 'mvp' ? fr(g.mvp) + ' / 10' : key === 'dur' ? clock(g.dur) : g[key];
    const detail = [data.value.champions[g.c]?.name ?? g.c, kda(g), g.w ? 'Victoire' : 'Défaite', dateOnly.format(g.t)];
    if (ties > 1) detail.push(ties + ' parties à égalité');
    return [{ title, key: g.p, champion: g.c, value, detail: detail.join(' · ') }];
  });
});
// Sur une journée, deux ou trois joueurs se partagent tout : une carte chacun plutôt qu'une par record.
const players = computed(() => [...groupBy([...records.value, ...single.value], c => c.key)]);
</script>

<template>
  <template v-if="daily">
    <h2>Records du jour</h2>
    <div class="cards">
      <div v-for="[key, list] in players" :key="key" class="card tally">
        <Champion :id="list[0].champion" kind="loading" />
        <h3><a :href="playerHref(key)"><PlayerName :id="key" /></a></h3>
        <dl><div v-for="c in list" :key="c.title"><dt>{{ c.title }}</dt><dd>{{ c.value }}</dd></div></dl>
      </div>
    </div>
  </template>
  <template v-for="[title, cards] in [['Records des joueurs', records], ['Sur une seule partie', single]]" v-else :key="title">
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
</template>
