import { config } from './config.js';
import { mvpFor } from './mvp.js';
import { RateLimiter, sleep } from './ratelimit.js';

const limiter = RateLimiter.parse(config.rateLimits, config.rateSafety);

const MAX_ATTEMPTS = 4;

export class RiotError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'RiotError';
    this.status = status;
  }
}

async function request(host, path, { allow404 = false } = {}) {
  const url = `https://${host}${path}`;

  for (let attempt = 1; ; attempt++) {
    await limiter.acquire();

    let res;
    try {
      res = await fetch(url, {
        headers: { 'X-Riot-Token': config.riotKey },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      if (attempt >= MAX_ATTEMPTS) {
        throw new RiotError(`Riot injoignable apres ${attempt} essais (${path}) : ${err.message}`, 0);
      }
      await sleep(1000 * 2 ** attempt);
      continue;
    }

    if (res.ok) return res.json();
    if (res.status === 404 && allow404) return null;

    if (res.status === 429) {
      // Riot indique combien de temps patienter ; on bloque *toute* la file,
      // pas seulement cette requete, sinon les suivantes reprennent un 429.
      const retryAfter = Number(res.headers.get('retry-after')) || 10;
      const type = res.headers.get('x-rate-limit-type') ?? 'inconnu';
      limiter.penalize(retryAfter);
      if (attempt >= MAX_ATTEMPTS) {
        throw new RiotError(`429 persistant (limite "${type}") sur ${path}`, 429);
      }
      console.warn(`[riot] 429 (${type}), pause de ${retryAfter}s puis reprise`);
      continue;
    }

    if (res.status === 401 || res.status === 403) {
      throw new RiotError(
        'Cle Riot refusee (401/403). Une cle Development expire au bout de 24h : ' +
          'regenere-la sur https://developer.riotgames.com et mets a jour RIOT_API_KEY dans .env',
        res.status,
      );
    }

    if (res.status >= 500 && attempt < MAX_ATTEMPTS) {
      await sleep(1000 * 2 ** attempt);
      continue;
    }

    const body = await res.text().catch(() => '');
    throw new RiotError(`Riot API ${res.status} sur ${path} ${body.slice(0, 200)}`.trim(), res.status);
  }
}

/** Resout un Riot ID en compte (puuid). null si le compte n'existe pas. */
export function getAccount(gameName, tagLine) {
  const p = `/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName)}/${encodeURIComponent(tagLine)}`;
  return request(config.region + '.api.riotgames.com', p, { allow404: true });
}

/** Toutes les entrees classees d'un joueur (solo, flex, ...). */
export async function getLeagueEntries(puuid) {
  const p = `/lol/league/v4/entries/by-puuid/${encodeURIComponent(puuid)}`;
  return (await request(config.platform + '.api.riotgames.com', p, { allow404: true })) ?? [];
}

/** Profil invocateur (niveau, icone). null si introuvable. */
export function getSummoner(puuid) {
  const p = `/lol/summoner/v4/summoners/by-puuid/${encodeURIComponent(puuid)}`;
  return request(config.platform + '.api.riotgames.com', p, { allow404: true });
}

/** IDs des parties d'une file depuis `sinceMs`. `queueId` = file principale par défaut. */
export async function getMatchIds(puuid, sinceMs, count = 100, queueId = config.queueId) {
  const startTime = Math.floor(sinceMs / 1000);
  const p =
    `/lol/match/v5/matches/by-puuid/${encodeURIComponent(puuid)}/ids` +
    `?startTime=${startTime}&queue=${queueId}&count=${Math.min(count, 100)}`;
  return (await request(config.region + '.api.riotgames.com', p, { allow404: true })) ?? [];
}

// Cache TTL 5 min : un même matchId ne passe qu'une fois sur le réseau même si
// plusieurs joueurs suivis ont joué la même partie dans le même cycle de sondage.
const MATCH_CACHE_TTL = 5 * 60 * 1000;
const _matchDataCache = new Map();

/** Données brutes d'une partie, mises en cache. */
export async function getMatchData(matchId) {
  const cached = _matchDataCache.get(matchId);
  if (cached && Date.now() - cached.at < MATCH_CACHE_TTL) return cached.data;
  const p = `/lol/match/v5/matches/${encodeURIComponent(matchId)}`;
  const data = await request(config.region + '.api.riotgames.com', p, { allow404: true });
  if (data) _matchDataCache.set(matchId, { data, at: Date.now() });
  return data;
}

const ORDRE_ROLES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];

/**
 * Champions des deux camps, rangés par rôle : top, jungle, mid, adc, support.
 *
 * Sans teamPosition — vieilles parties, files particulières, autofill mal
 * déclaré — indexOf renvoie -1 pour tout le monde et l'ordre du JSON est
 * conservé, le tri étant stable. Mieux vaut un ordre arbitraire qu'une ligne
 * absente : l'information reste lisible.
 */
function composition(participants, teamId) {
  const camp = (memeCamp) => {
    const place = (p) => ORDRE_ROLES.indexOf(p.teamPosition || p.individualPosition);
    return participants
      .filter((p) => (p.teamId === teamId) === memeCamp)
      .sort((a, b) => place(a) - place(b))
      .map((p) => p.championName)
      .filter(Boolean);
  };
  return { allies: camp(true), adverses: camp(false) };
}

const FLASH = 4; // identifiant du sort d'invocateur

/**
 * Compteurs de la page Statistiques du site. null quand Riot n'envoie pas le
 * champ (vieille partie, bloc `challenges` absent) : inconnu n'est pas zéro.
 */
function compteurs(me) {
  // Riot ajoute et renomme des pings au fil des patchs : on additionne tout ce
  // qui en porte le nom plutôt qu'une liste vite périmée.
  const pings = Object.keys(me).filter((k) => k.endsWith('Pings') && Number.isFinite(me[k]));
  const flash = [1, 2].find((n) => me[`summoner${n}Id`] === FLASH);
  return {
    pings: pings.length ? pings.reduce((total, k) => total + me[k], 0) : null,
    // Partie jouée sans Flash : zéro lancer, et non une valeur inconnue.
    flashCasts: flash ? me[`summoner${flash}Casts`] ?? null : me.summoner1Id == null ? null : 0,
    soloKills: me.challenges?.soloKills ?? null,
    controlWards: me.detectorWardsPlaced ?? null,
    pentaKills: me.pentaKills ?? null,
    scuttles: me.challenges?.scuttleCrabKills ?? null,
    surrender: me.gameEndedInSurrender ?? null,
  };
}

/** Extrait le résultat d'une partie pour un joueur depuis les données brutes. */
export function extractMatchResult(match, puuid) {
  const me = match?.info?.participants?.find((p) => p.puuid === puuid);
  if (!me) return null;
  return {
    matchId: match.metadata?.matchId ?? null,
    win: Boolean(me.win),
    remake: Boolean(me.gameEndedInEarlySurrender),
    endedAt: match.info.gameEndTimestamp ?? match.info.gameStartTimestamp ?? null,
    role: me.teamPosition || me.individualPosition || null,
    visionScore: me.visionScore ?? null,
    ...compteurs(me),
    championName: me.championName ?? null,
    kills: me.kills ?? 0,
    deaths: me.deaths ?? 0,
    assists: me.assists ?? 0,
    cs: (me.totalMinionsKilled ?? 0) + (me.neutralMinionsKilled ?? 0),
    durationSec: match.info.gameDuration ?? null,
    mvp: me.gameEndedInEarlySurrender ? null : mvpFor(match.info.participants, puuid),
    // Les dix champions, pour la ligne de composition de l'annonce.
    composition: composition(match.info.participants ?? [], me.teamId),
    allies: (match.info.participants ?? [])
      .filter((p) => p.teamId === me.teamId && p.puuid !== puuid)
      .map((p) => p.puuid),
  };
}

/** Resultat d'une partie pour un joueur donne. null si la partie est introuvable. */
export async function getMatchResult(matchId, puuid) {
  const match = await getMatchData(matchId);
  return extractMatchResult(match, puuid);
}
