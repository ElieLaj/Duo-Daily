import { dayOf, groupBy, summarize } from '../stats.js';

export const tabs = { classement: 'Classement', daily: 'Daily', historique: 'Historique', champions: 'Champions', duel: 'Duel', records: 'Records', stats: 'Statistiques' };
export const columns = { ladder: 'Rang', lp: '± LP', games: 'Parties', winrate: 'Winrate', kda: 'KDA', mvp: 'Note', streak: 'Série' };
export const championColumns = { games: 'Parties', winrate: 'Winrate', kda: 'KDA', mvp: 'Note' };
export const ratios = new Set(['winrate', 'kda', 'mvp']);
export const minGames = 10;

/**
 * Le serveur envoie tout l'historique. Une fois la saison commencée, la page n'en
 * montre qu'un côté : la saison en cours, ou l'année 2026 qui la précède.
 * `past` porte alors la date du reset, où s'arrête l'année.
 * Les pics déclarés à la main (m) datent d'avant le suivi : ils restent en 2026.
 * ponytail: une seule archive, passer à une liste de saisons au reset de 2028.
 */
export function seasonData(all, past) {
  const start = all.seasonStart;
  if (!start) return all;
  const matches = all.matches.filter(g => past === g.t < start);
  const samples = all.samples.filter(s => past === (s.t < start || Boolean(s.m)));
  const seen = new Set([...matches, ...samples].map(x => x.p));
  return { ...all, past: past && start, seasonStart: past ? null : start, matches, samples, players: all.players.filter(p => seen.has(p.key)) };
}

export function parseRoute(hash, data) {
  const q = new URLSearchParams(hash.slice(1));
  const player = key => data.players.some(p => p.key === q.get(key)) ? q.get(key) : '';
  const tab = Object.hasOwn(tabs, q.get('vue')) ? q.get('vue') : 'classement';
  const date = q.get('jour');
  return {
    tab: player('joueur') ? 'joueur' : tab,
    player: player('joueur'),
    period: data.past ? 2026 : ['7', '30'].includes(q.get('periode')) ? Number(q.get('periode')) : 0,
    day: date && new Date(date).toJSON()?.slice(0, 10) === date ? date : '',
    sort: Object.hasOwn(columns, q.get('tri')) ? q.get('tri') : 'ladder',
    dir: q.get('sens') === 'asc' ? 1 : -1,
    fj: player('fj'),
    fc: Object.hasOwn(data.champions, q.get('fc') ?? '') ? q.get('fc') : '',
    fr: ['v', 'd'].includes(q.get('fr')) ? q.get('fr') : '',
    a: player('a'), b: player('b'),
  };
}

export function link(changes, hash = location.hash) {
  const q = new URLSearchParams(hash.slice(1));
  for (const [k, v] of Object.entries(changes)) v ? q.set(k, v) : q.delete(k);
  return '#' + q;
}

export function playerRows(data, games, day) {
  const samples = groupBy(data.samples, s => s.p);
  const recent = groupBy(games, g => g.p);
  const ever = groupBy(data.matches, g => g.p);
  return data.players.map(p => {
    const all = samples.get(p.key) ?? [];
    const auto = all.filter(s => !s.m && (!day || dayOf(s.t) <= day));
    const list = recent.get(p.key) ?? [];
    const current = auto.at(-1);
    const main = summarize(ever.get(p.key) ?? []).champions.find(c => c.id)?.id;
    const peak = all.reduce((best, s) => (!best || s.l > best.l ? s : best), null);
    return { ...p, ...summarize(list), list, main, current, ladder: current?.l ?? null, samples: auto, peak };
  });
}

export function sortedRows(rows, sort, dir) {
  const bucket = r => r[sort] == null ? 2 : ratios.has(sort) && r.games < minGames ? 1 : 0;
  return [...rows].sort((a, b) => bucket(a) - bucket(b) || dir * (a[sort] - b[sort])
    || (b.ladder ?? -1) - (a.ladder ?? -1));
}

/** Les premiers sur une mesure. Une valeur nulle ou absente ne fait pas un podium. */
export function topRows(rows, key, count = 5) {
  return rows.filter(r => r[key] > 0).sort((a, b) => b[key] - a[key] || b.games - a.games).slice(0, count);
}

export function dailyRows(rows) {
  return rows.filter(r => r.games).sort((a, b) => Number(a.lp == null) - Number(b.lp == null)
    || b.lp - a.lp || b.wins - a.wins);
}

// Quelques relevés manquants sur des dizaines de parties ne doivent pas écarter
// un joueur des records de LP, alors que le classement affiche son total.
export const lpTracked = r => r.measuredGames >= r.games * 0.95;

/** Record sur une seule partie : la plus récente des meilleures, et le nombre de parties à égalité. */
export function singleRecord(games, key) {
  const top = games.reduce((max, g) => Math.max(max, g[key] ?? -Infinity), -Infinity);
  const tied = games.filter(g => g[key] === top);
  // Une partie jouée en duo figure sous chaque joueur, mais ne compte qu'une fois.
  return { game: tied.at(-1), ties: new Set(tied.map(g => g.id)).size };
}

export function filteredGames(games, { fj, fc, fr }) {
  return games.filter(g => (!fj || g.p === fj) && (!fc || g.c === fc) && (!fr || Boolean(g.w) === (fr === 'v')));
}
