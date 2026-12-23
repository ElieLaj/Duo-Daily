<script setup>
import { computed, ref } from 'vue';
import { breakdown } from '../../stats.js';
import { lpToNextTier, rankLabel } from '../../../src/rank.js';
import { useSite } from '../useSite.js';
import { coverage, fr, lpText, nameOf, pct, roles } from '../format.js';
import Champion from '../components/Champion.vue';
import Rank from '../components/Rank.vue';
import MatchList from '../components/MatchList.vue';
import RankCurve from '../components/RankCurve.vue';

const props = defineProps({ row: Object });
const { data, href, rows } = useSite();
const next = computed(() => lpToNextTier(props.row.current));
const profile = computed(() => 'https://op.gg/fr/lol/summoners/euw/' + props.row.key.split('#').map(encodeURIComponent).join('-'));
const copied = ref(false);
async function copy() {
  try {
    await navigator.clipboard.writeText(location.href);
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 2500);
  } catch {
    window.prompt('Lien de la page', location.href);
  }
}
const tiles = computed(() => {
  const r = props.row;
  return [
    ['Parties', r.games, r.wins + ' V · ' + r.losses + ' D'],
    ['Winrate', pct(r.winrate)],
    ['KDA', fr(r.kda, 2), r.games ? [r.kills, r.deaths, r.assists].map(n => fr(n / r.games)).join(' / ') : ''],
    ['CS / min', fr(r.csMin)],
    ['Note moyenne', fr(r.mvp), 'sur 10'],
    ['± LP', lpText(r), coverage(r)],
    ['Meilleure série', r.bestWin ? r.bestWin + ' V' : '–', r.bestLoss ? 'Pire · ' + r.bestLoss + ' D' : ''],
    ['Temps de jeu', fr(r.seconds / 3600) + ' h'],
  ];
});
const hour = new Intl.DateTimeFormat('fr-FR', { timeZone:'Europe/Paris', hourCycle:'h23', hour:'2-digit' });
const slots = ['Nuit · 0–6 h', 'Matin · 6–12 h', 'Après-midi · 12–18 h', 'Soir · 18–0 h'];
const groups = computed(() => [
  ['Champion', g => g.c],
  ['Poste', g => roles[g.role]],
  ['Équipe', g => g.duo == null ? null : g.duo ? 'En duo' : 'Seul'],
  ['Moment', g => slots[Math.floor(parseInt(hour.format(g.t), 10) / 6)]],
].map(([label, key]) => [label, breakdown(props.row.list, key).slice(0,8)]).filter(([,list]) => list.length));
</script>

<template>
  <div class="profile panel">
    <Champion :id="row.main" kind="splash" />
    <span v-if="row.avatar" class="shield"><img :src="row.avatar" alt=""></span>
    <div>
      <b>{{ row.key }}</b> · <a :href="profile" target="_blank" rel="noopener noreferrer">Profil op.gg</a>
      <p><Rank :entry="row.current" /></p>
      <p v-if="row.peak">{{ data.seasonStart ? 'Pic de saison' : 'Pic historique' }} · {{ rankLabel(row.peak) }} {{ row.peak.leaguePoints }} LP</p>
      <p v-if="next && !data.past">Encore <b>{{ next.lp }} LP</b> avant {{ next.tier }}</p>
      <div class="actions">
        <a v-if="rows.length > 1" class="action" :href="href({ vue:'duel', joueur:'', a:row.key, b:'' })">Comparer</a>
        <a class="action" :href="href({ vue:'historique', joueur:'', fj:row.key, fc:'', fr:'' })">Toutes ses parties</a>
        <button class="action" aria-live="polite" @click="copy">{{ copied ? 'Lien copié' : 'Copier le lien' }}</button>
      </div>
    </div>
  </div>
  <div class="tiles">
    <div v-for="[label, value, detail] in tiles" :key="label"><small>{{ label }}</small><b>{{ value }}</b><small>{{ detail }}</small></div>
  </div>
  <RankCurve :rows="[row]" />
  <template v-if="row.games">
    <h2>Dernières parties</h2>
    <MatchList personal :games="row.list.slice(-15).reverse()" />
    <h2>Champions et habitudes de {{ nameOf(row.key) }}</h2>
    <div class="groups">
      <div v-for="[label, list] in groups" :key="label" class="panel">
        <table class="habits">
          <thead><tr><th class="left">{{ label }}</th><th>Parties</th><th>Winrate</th><th>KDA</th></tr></thead>
          <tbody>
            <tr v-for="s in list" :key="s.key">
              <td class="left"><span v-if="label === 'Champion'" class="champ-cell"><Champion :id="s.key" named /></span><template v-else>{{ s.key }}</template></td>
              <td>{{ s.games }}</td><td>{{ pct(s.winrate) }}</td><td>{{ fr(s.kda, 2) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </template>
  <p v-else class="empty">Aucune partie sur cette période.</p>
</template>
