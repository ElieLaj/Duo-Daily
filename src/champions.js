import { dataDragonVersion } from './ddragon.js';

/**
 * Catalogue des champions (nom localise + icone carree), depuis Data Dragon.
 * Le CDN est statique : pas de cle API, pas de quota, donc pas de rate limiter.
 */

const TTL_MS = 24 * 3600 * 1000;

// Delai avant un nouvel essai quand le CDN ne repond pas. Sans lui, le site,
// qui demande les champions un par un, attendait un echec pour chacun d'eux.
const RETRY_MS = 5 * 60 * 1000;

let byId = new Map();
let nextLoadAt = 0; // 0 tant qu'aucun essai n'a abouti ou echoue
let pending = null;

async function refresh() {
  const version = await dataDragonVersion();
  try {
    const res = await fetch(`https://ddragon.leagueoflegends.com/cdn/${version}/data/fr_FR/champion.json`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { data } = await res.json();

    const fresh = new Map();
    for (const champion of Object.values(data)) {
      fresh.set(champion.id, {
        id: champion.id,
        name: champion.name,
        iconUrl: `https://ddragon.leagueoflegends.com/cdn/${version}/img/champion/${champion.image.full}`,
      });
    }
    byId = fresh;
    nextLoadAt = Date.now() + TTL_MS;
  } catch (err) {
    console.warn(`[champions] catalogue indisponible (${err.message})`);
    // On garde l'ancien catalogue s'il existe : mieux vaut des donnees un peu
    // datees qu'une commande qui echoue.
    nextLoadAt = Date.now() + RETRY_MS;
  }
}

async function load() {
  if (Date.now() >= nextLoadAt) {
    pending ??= refresh().finally(() => {
      pending = null;
    });
    // Seul le tout premier chargement fait patienter. Ensuite, la mise a jour
    // se fait en arriere-plan et le catalogue connu sert en attendant.
    if (!nextLoadAt) await pending;
  }
  return byId;
}

/**
 * @param {string} championName identifiant renvoye par Match-V5 (ex. "MonkeyKing")
 * @returns {{id:string,name:string,iconUrl:string}} le champion, ou un repli
 *   portant l'identifiant brut si le catalogue ne le connait pas (champion
 *   sorti apres la mise en cache).
 */
export async function getChampion(championName) {
  const catalog = await load();
  return catalog.get(championName) ?? { id: championName, name: championName, iconUrl: null };
}
