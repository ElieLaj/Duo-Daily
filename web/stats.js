/**
 * Agrégats du site, sans dépendance au navigateur pour rester testables.
 * Une partie : { p, id, t, c, k, d, a, cs, dur, w, lp, mvp, role, duo }, plus les
 * compteurs { pings, flash, solo, wards, penta, crabs, ff }, nuls avant leur suivi.
 */

const PARIS_DAY = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' });

/** Jour de Paris d'un instant, en AAAA-MM-JJ : il se compare et se trie comme du texte. */
export const dayOf = (t) => PARIS_DAY.format(t);

/**
 * Bilan d'un joueur.
 * @param games ses parties, de la plus ancienne à la plus récente, remakes exclus.
 */
export function summarize(games) {
  const s = {
    games: games.length, wins: 0, kills: 0, deaths: 0, assists: 0, cs: 0, seconds: 0, lp: 0,
    // Série en cours, signée : +3 = trois victoires, −2 = deux défaites.
    streak: 0, bestWin: 0, bestLoss: 0, measuredGames: 0, splitBatch: false,
  };
  const champions = new Map();
  let mvpSum = 0;
  let mvpGames = 0;

  for (const g of games) {
    const win = g.w ? 1 : 0;
    s.wins += win;
    s.kills += g.k ?? 0;
    s.deaths += g.d ?? 0;
    s.assists += g.a ?? 0;
    s.cs += g.cs ?? 0;
    s.seconds += g.dur ?? 0;
    s.streak = win ? Math.max(s.streak, 0) + 1 : Math.min(s.streak, 0) - 1;
    s.bestWin = Math.max(s.bestWin, s.streak);
    s.bestLoss = Math.max(s.bestLoss, -s.streak);
    // Une note absente n'est pas une mauvaise note : elle sort de la moyenne.
    if (g.mvp != null) {
      mvpSum += g.mvp;
      mvpGames++;
    }
    const c = champions.get(g.c) ?? { id: g.c, games: 0, wins: 0, kills: 0, deaths: 0, assists: 0 };
    c.games++;
    c.wins += win;
    c.kills += g.k ?? 0;
    c.deaths += g.d ?? 0;
    c.assists += g.a ?? 0;
    champions.set(g.c, c);
  }

  // Le bot dépose le delta d'un lot sur sa dernière partie. Une période qui
  // coupe le lot ne permet pas de répartir les LP entre ses deux moitiés.
  const available = new Map();
  for (const g of games) {
    const count = (available.get(g.p) ?? 0) + 1;
    const size = g.lpn ?? 1;
    if (Number.isFinite(g.lp) && size > 0) {
      if (size <= count) {
        s.lp += g.lp;
        s.measuredGames += size;
      } else s.splitBatch = true;
      available.set(g.p, 0);
    } else available.set(g.p, count);
  }
  if (!s.measuredGames) s.lp = null;
  const kda = (x) => (x.kills + x.assists) / Math.max(1, x.deaths);
  s.losses = s.games - s.wins;
  s.winrate = s.games ? s.wins / s.games : null;
  s.kda = s.games ? kda(s) : null;
  s.csMin = s.seconds ? s.cs / (s.seconds / 60) : null;
  s.mvp = mvpGames ? mvpSum / mvpGames : null;
  s.champions = [...champions.values()]
    .map((c) => ({ ...c, kda: kda(c) }))
    .sort((a, b) => b.games - a.games || b.wins - a.wins);
  return s;
}

export function groupBy(list, keyOf) {
  const map = new Map();
  for (const item of list) {
    const key = keyOf(item);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }
  return map;
}

/**
 * Un bilan par valeur de `keyOf` (champion, poste, moment…), du plus joué au
 * moins joué. Une clé nulle veut dire « inconnu » : la partie est laissée de côté.
 */
export function breakdown(games, keyOf) {
  return [...groupBy(games, keyOf)]
    .filter(([key]) => key != null)
    .map(([key, list]) => ({ key, ...summarize(list) }))
    .sort((a, b) => b.games - a.games || b.wins - a.wins);
}

/**
 * Paires de joueurs suivis ayant joué ensemble. La même partie figure sous
 * chacun des deux joueurs : elle n'est comptée qu'une fois par paire.
 */
export function duos(matches) {
  const seen = new Set();
  const pairs = new Map();
  for (const g of matches) {
    for (const mate of (g.duo ?? '').split(',').filter(Boolean)) {
      const players = [g.p, mate].sort();
      const key = players.join('\u0000');
      if (seen.has(`${g.id}\u0000${key}`)) continue;
      seen.add(`${g.id}\u0000${key}`);
      const pair = pairs.get(key) ?? { players, games: 0, wins: 0 };
      pair.games++;
      pair.wins += g.w ? 1 : 0;
      pairs.set(key, pair);
    }
  }
  return [...pairs.values()].sort((a, b) => b.games - a.games || b.wins - a.wins);
}

/**
 * Total d'un compteur sur les seules parties où il a été relevé, avec leur
 * nombre : rapporter les pings de 5 parties à 300 jouées tromperait le lecteur.
 */
export function tally(games, valueOf) {
  const values = games.map(valueOf).filter((v) => v != null);
  return { games: values.length, total: values.reduce((sum, v) => sum + v, 0) };
}

/**
 * Temps passé en tête du classement entre `from` et `to`, du plus long au plus
 * court. Un relevé vaut jusqu'au suivant, et à égalité le premier arrivé garde
 * sa place. Les pics déclarés à la main ne sont pas des relevés : ils sont ignorés.
 */
export function timeAtTop(samples, from, to) {
  const ladder = new Map();
  const held = new Map();
  let leader = null;
  let last = from;
  const hold = (until) => {
    if (leader !== null && until > last) held.set(leader, (held.get(leader) ?? 0) + until - last);
    last = Math.max(last, until);
  };
  for (const s of samples.filter((x) => !x.m && x.t <= to).sort((a, b) => a.t - b.t)) {
    hold(s.t);
    ladder.set(s.p, s.l);
    leader ??= s.p;
    for (const [key, points] of ladder) if (points > ladder.get(leader)) leader = key;
  }
  hold(to);
  return [...held].map(([key, ms]) => ({ key, ms })).sort((a, b) => b.ms - a.ms);
}

/**
 * Tracé SVG lissé passant par tous les points, triés par x. L'interpolation est
 * monotone : la courbe ne dépasse jamais un point, donc n'invente aucun pic.
 */
export function smoothPath(points) {
  const p = [];
  for (const point of points) {
    if (p.length && point[0] <= p.at(-1)[0]) p.pop();
    p.push(point);
  }
  const h = p.slice(1).map((b, i) => b[0] - p[i][0]);
  const s = p.slice(1).map((b, i) => (b[1] - p[i][1]) / h[i]);
  const slope = p.map((_, i) => {
    if (i === 0 || i === p.length - 1) return s[Math.max(0, i - 1)] ?? 0;
    const [a, b] = [s[i - 1], s[i]];
    if (a * b <= 0) return 0;
    const mean = Math.abs(a * h[i] + b * h[i - 1]) / (h[i - 1] + h[i]);
    return Math.sign(a) * Math.min(Math.abs(a), Math.abs(b), mean / 2) * 2;
  });
  const n = (v) => +v.toFixed(2);
  return p.map(([x, y], i) => {
    if (!i) return `M${n(x)},${n(y)}`;
    const d = h[i - 1] / 3;
    const [x0, y0] = p[i - 1];
    return `C${n(x0 + d)},${n(y0 + slope[i - 1] * d)} ${n(x - d)},${n(y - slope[i] * d)} ${n(x)},${n(y)}`;
  }).join('');
}
