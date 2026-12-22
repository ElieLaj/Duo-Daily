/**
 * Agrégats du site, sans dépendance au navigateur pour rester testables.
 * Une partie : { p, id, t, c, k, d, a, cs, dur, w, lp, mvp, role, duo }.
 */

/**
 * Bilan d'un joueur.
 * @param games ses parties, de la plus ancienne à la plus récente, remakes exclus.
 */
export function summarize(games) {
  const s = {
    games: games.length, wins: 0, kills: 0, deaths: 0, assists: 0, cs: 0, seconds: 0, lp: 0,
    // Série en cours, signée : +3 = trois victoires, −2 = deux défaites.
    streak: 0, bestWin: 0, bestLoss: 0,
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
    s.lp += g.lp ?? 0;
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

  const kda = (x) => (x.kills + x.assists) / Math.max(1, x.deaths);
  s.losses = s.games - s.wins;
  s.winrate = s.games ? s.wins / s.games : null;
  s.kda = s.games ? kda(s) : null;
  s.csMin = s.seconds ? s.cs / (s.seconds / 60) : null;
  s.mvp = mvpGames ? mvpSum / mvpGames : null;
  s.form = games.slice(-5).map((g) => Boolean(g.w));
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
