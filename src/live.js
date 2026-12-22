import { config, QUEUE_TYPE_BY_ID } from './config.js';
import { extractMatchResult, getAccount, getLeagueEntries, getMatchData, getMatchIds, getMatchResult } from './riot.js';
import { divisionIndex, ladderPoints, rankLabel } from './rank.js';
import { loadStore, updateStore } from './store.js';
import { archiveFinishedGames, getPeak, hasHistoryMarker, recordRankSample, setHistoryMarker } from './history.js';
import { formatDateFr, startOfDay } from './time.js';

/**
 * Surveillance des parties terminees.
 *
 * Interroge periodiquement l'historique de chaque joueur suivi et signale les
 * parties apparues depuis le dernier passage.
 *
 * L'etat vit dans `store.live`, strictement separe de `store.players` qui porte
 * le point de comparaison du resume quotidien : cette boucle ne doit jamais
 * decaler le delta de LP que le resume du soir doit encore afficher.
 */

// Fenetre de recherche : au-dela, une partie est trop ancienne pour etre
// annoncee comme "vient de se terminer" (bot arrete plusieurs heures).
const LOOKBACK_MS = 6 * 3600 * 1000;

// Plafond d'annonces par joueur et par passage, pour qu'un rattrapage apres une
// longue coupure ne deverse pas dix messages d'un coup.
const MAX_ANNOUNCES = 3;

// Riot publie la partie avant d'avoir mis le rang a jour. Lu trop tot, celui-ci
// donnait 0 LP a la partie et reportait les siens sur la suivante : 20 cas sur
// 2080 parties, tous a moins d'une minute de la fin.
const RANK_SETTLE_MS = 90_000;

/** Etat live d'un joueur, jamais melange aux instantanes du resume quotidien. */
function liveStateOf(store, key) {
  return store.live?.[key] ?? null;
}

/**
 * Cherche les parties terminees depuis le dernier passage.
 * @returns {Promise<Array>} les parties a annoncer, de la plus ancienne a la
 *   plus recente ; vide au premier passage (on se contente de memoriser le
 *   point de depart pour ne pas annoncer un historique deja ancien).
 */
async function pollPlayer(player, store) {
  const previous = liveStateOf(store, player.key);

  // Un joueur tout juste ajoute a PLAYERS n'a encore ni etat live ni instantane
  // quotidien : on resout son puuid une fois, puis on le met en cache. Sans ça
  // il resterait invisible jusqu'au prochain resume quotidien.
  let puuid = previous?.puuid ?? store.players?.[player.key]?.puuid;
  if (!puuid) {
    const account = await getAccount(player.gameName, player.tagLine);
    if (!account) return { announces: [], state: previous };
    puuid = account.puuid;
  }

  // Un appel peut retourner jusqu'a 100 IDs au meme cout. Le plafond de trois
  // ne concerne que les messages Discord, pas les donnees a conserver.
  const ids = await getMatchIds(puuid, Date.now() - LOOKBACK_MS, 100);

  // "Deja amorce" : au moins un passage a eu lieu pour ce joueur. Le repli sur
  // lastMatchId couvre les etats ecrits avant l'introduction du drapeau.
  const primed = Boolean(previous?.primed || previous?.lastMatchId);
  const state = { ...previous, puuid, primed: true, checkedAt: new Date().toISOString() };

  // Riot renvoie du plus recent au plus ancien.
  const seenIndex = previous?.lastMatchId ? ids.indexOf(previous.lastMatchId) : -1;
  const fresh = seenIndex >= 0 ? ids.slice(0, seenIndex) : ids;
  const positionBouge = ids.length > 0 && ids[0] !== previous?.lastMatchId;

  // Rien de neuf : ni relecture du rang, ni ecriture. C'est le cas courant.
  if (!positionBouge && primed) return { announces: [], state };

  // Partie trop fraiche : on rend l'etat precedent, le passage suivant reprendra
  // le meme lot. Le detail de la partie reste en cache d'ici la.
  const latest = positionBouge ? await getMatchResult(ids[0], puuid) : null;
  if (Date.now() - latest?.endedAt < RANK_SETTLE_MS) return { announces: [], state: previous };

  // Le rang est relu AU MEME INSTANT que la position dans l'historique. Les
  // relever separement laisse une fenetre pendant laquelle des parties non
  // annoncees font varier les LP : leur variation serait ensuite absorbee par
  // la premiere partie annoncee, qui afficherait un chiffre couvrant plus
  // qu'elle-meme (une defaite pouvant ainsi afficher un gain).
  const entries = await getLeagueEntries(puuid);
  const entry = entries.find((e) => e.queueType === config.queue) ?? null;
  const ladder = ladderPoints(entry);
  const delta = Number.isFinite(previous?.ladder) && Number.isFinite(ladder) ? ladder - previous.ladder : null;

  // IMPERATIF : lire le pic AVANT d'enregistrer le nouveau releve. Dans l'autre
  // ordre, le maximum inclurait deja la position courante et aucun record ne
  // serait jamais detecte.
  const picAvant = await getPeak(player.key).catch(() => null);

  // Trajectoire de rang : c'est ici qu'elle est la plus fine, puisque le rang
  // est relu exactement quand la position dans l'historique bouge.
  await recordRankSample({
    playerKey: player.key,
    playerLabel: player.label,
    entry,
    ladder,
  }).catch((err) => console.warn(`[pic] relevé impossible (${err.message})`));

  // Record personnel. Un pic est depasse des le premier LP gagne au-dessus du
  // meilleur score : sans condition d'anciennete, un joueur qui grimpe
  // declencherait la ligne a chaque victoire, ce qui la viderait de son sens.
  // On n'annonce donc que le fait de battre un record qui datait un peu.
  let record = null;
  if (picAvant && Number.isFinite(ladder) && ladder > picAvant.ladder) {
    const jours = Math.floor((Date.now() - picAvant.sampledAt) / 86_400_000);
    // Un pic declare a la main porte la date de la declaration, pas celle du
    // rang atteint : son anciennete ne veut rien dire, on l'annonce toujours.
    if (picAvant.manual || jours >= config.peakAnnounceDays) {
      record = { depuis: picAvant.entry, jours: picAvant.manual ? null : jours };
    }
  }

  // Croisements avec les autres joueurs suivis. Les inegalites sont strictes
  // des deux cotes : il faut avoir ete reellement devant ou derriere avant la
  // partie, une egalite de LP ne compte donc pas comme un depassement.
  //
  // La position des autres vient de leur dernier releve connu. Deux joueurs
  // sondes dans le meme passage se comparent donc a l'etat d'avant ce passage,
  // ce qui est sans consequence : un croisement manque sera detecte au sondage
  // suivant, des que l'un des deux rejouera.
  const croisements = [];
  if (Number.isFinite(previous?.ladder) && Number.isFinite(ladder)) {
    for (const autre of config.players) {
      if (autre.key === player.key) continue;
      const sien = store.live?.[autre.key]?.ladder ?? store.players?.[autre.key]?.ladder;
      if (!Number.isFinite(sien)) continue;
      // La cle est conservee : elle permet de mentionner le membre Discord lie.
      if (previous.ladder < sien && ladder > sien) {
        croisements.push({ key: autre.key, label: autre.label, sens: 'devant' });
      } else if (previous.ladder > sien && ladder < sien) {
        croisements.push({ key: autre.key, label: autre.label, sens: 'derriere' });
      }
    }
  }

  // Montee de rang : on compare les paliers, pas les LP. Le palier precedent
  // provient du meme releve que la reference de LP, donc la comparaison porte
  // bien sur l'intervalle annonce.
  const paliers = { avant: divisionIndex(previous ?? null), apres: divisionIndex(entry) };
  const promotion =
    Number.isFinite(paliers.avant) && Number.isFinite(paliers.apres) && paliers.apres > paliers.avant
      ? { depuis: rankLabel(previous), vers: rankLabel(entry) }
      : null;

  if (ids.length) state.lastMatchId = ids[0];
  state.ladder = ladder;
  state.tier = entry?.tier ?? null;
  state.rank = entry?.rank ?? null;
  state.leaguePoints = entry?.leaguePoints ?? null;

  // Premier passage : on memorise position et reference sans rien annoncer,
  // pour ne pas deverser un historique deja ancien.
  if (!primed || !fresh.length) return { announces: [], state };

  // Le plafond concerne Discord, pas l'historique : toute partie detectee est
  // chargee puis archivee, meme si seules les trois plus recentes sont postees.
  const toArchive = [...fresh].reverse(); // du plus ancien au plus recent
  const matches = [];
  for (const id of toArchive) {
    const result = await getMatchResult(id, puuid);
    if (result) matches.push(result);
  }
  if (!matches.length) return { announces: [], state };

  // Duos entre joueurs suivis. Les puuid des autres viennent de leur etat
  // live : aucun appel supplementaire, la liste des coequipiers etant deja
  // dans le detail de la partie.
  const parPuuid = new Map();
  for (const autre of config.players) {
    if (autre.key === player.key) continue;
    const sien = store.live?.[autre.key]?.puuid ?? store.players?.[autre.key]?.puuid;
    if (sien) parPuuid.set(sien, autre);
  }
  for (const match of matches) {
    match.duo = (match.allies ?? [])
      .map((p) => parPuuid.get(p))
      .filter(Boolean)
      .map((autre) => ({ key: autre.key, label: autre.label }));
  }

  // La serie est cumulee dans l'etat persiste plutot que recalculee : elle
  // traverse ainsi les jours et les redemarrages, sans relire l'historique.
  let streak = previous?.streak ?? 0;
  let lossStreak = previous?.lossStreak ?? 0;
  for (const match of matches) {
    if (!match.remake) {
      if (match.win) {
        // Serie de defaites brisee : on capture sa longueur AVANT de la
        // remettre a zero, sinon l'information est perdue.
        if (lossStreak >= 3) match.brokeLossStreak = lossStreak;
        streak += 1;
        lossStreak = 0;
      } else {
        lossStreak += 1;
        streak = 0;
      }
    }
    match.streak = streak;
    match.lossStreak = lossStreak;
  }
  state.streak = streak;
  state.lossStreak = lossStreak;

  const records = matches.map((match, index) => ({
    player,
    match,
    entry,
    puuid,
    ladder,
    delta,
    // Nombre de parties couvertes par `delta`. Le rang n'etant relu qu'une
    // fois par lot, la variation n'est portee que par la plus recente ; 0
    // signale les autres, qui ne peuvent revendiquer aucun chiffre.
    deltaGames: index === matches.length - 1 ? fresh.length : 0,
    // La promotion, comme la variation, n'est portee que par la plus recente.
    promotion: index === matches.length - 1 ? promotion : null,
    record: index === matches.length - 1 ? record : null,
    // Comme la variation et la promotion, les croisements portent sur tout le
    // lot : seule la partie la plus recente peut les revendiquer.
    croisements: index === matches.length - 1 ? croisements : [],
    skipped: Math.max(0, matches.length - MAX_ANNOUNCES),
  }));

  return {
    records,
    announces: records.slice(-MAX_ANNOUNCES),
    state,
  };
}

/**
 * Détecte les parties jouées en groupe dans les files secondaires : classée
 * flexible, classée 5v5, et toute file listée dans GROUP_QUEUES.
 *
 * Seul un getMatchIds léger est émis par joueur et par file à chaque cycle ; le
 * JSON de partie n'est téléchargé qu'une fois grâce au cache de getMatchData.
 */
async function pollGroupQueues(store) {
  // La file principale est déjà couverte par le sondage normal.
  const files = config.groupQueues.filter((id) => id !== config.queueId);
  if (!files.length) return { groups: [], states: {}, announced: {} };

  const byMatchId = new Map(); // matchId → [{player, puuid}]
  const newCursors = {}; // player.key → { [file]: dernier matchId vu }

  for (const player of config.players) {
    const puuid = store.live?.[player.key]?.puuid ?? store.players?.[player.key]?.puuid;
    if (!puuid) continue;

    for (const file of files) {
      let ids;
      try {
        ids = await getMatchIds(puuid, Date.now() - LOOKBACK_MS, 20, file);
      } catch (err) {
        console.warn(`[groupe ${file}] ${player.label} : ${err.message}`);
        continue;
      }

      const lastSeen = store.live?.[player.key]?.lastGroupMatchId?.[file] ?? null;
      const seenIndex = lastSeen ? ids.indexOf(lastSeen) : -1;
      const fresh = seenIndex >= 0 ? ids.slice(0, seenIndex) : ids;

      if (ids.length) newCursors[player.key] = { ...newCursors[player.key], [file]: ids[0] };

      for (const id of fresh) {
        if (!byMatchId.has(id)) byMatchId.set(id, []);
        byMatchId.get(id).push({ player, puuid, file });
      }
    }
  }

  const groups = [];
  const newAnnounced = {};

  for (const [matchId, players] of byMatchId) {
    if (players.length < 2) continue;
    // Déjà annoncé lors d'un passage précédent. Le nom du champ est historique
    // — il couvre toutes les files secondaires, pas seulement la flexible —
    // mais le garder évite de réannoncer les parties déjà vues au déploiement.
    if (store.flexAnnounced?.[matchId]) continue;

    let matchData;
    try {
      matchData = await getMatchData(matchId);
    } catch (err) {
      console.warn(`[groupe] données de ${matchId} introuvables (${err.message})`);
      continue;
    }
    if (!matchData) continue;

    const members = players
      .map(({ player, puuid }) => ({ player, match: extractMatchResult(matchData, puuid) }))
      .filter((m) => m.match !== null);

    if (members.length < 2) continue;

    groups.push({
      players: members,
      win: members[0].match.win,
      queue: QUEUE_TYPE_BY_ID[matchData.info?.queueId ?? players[0].file],
    });
    newAnnounced[matchId] = true;
  }

  return { groups, states: newCursors, announced: newAnnounced };
}

/**
 * Un passage complet sur tous les joueurs suivis.
 * @returns {Promise<Array>} les parties a annoncer, tous joueurs confondus.
 *   Chaque élément a un champ `type` : `'solo'` ou `'group'`.
 *   - `'solo'`  : { type, player, match, entry, … } — announce individuelle
 *   - `'group'` : { type, players: [{player, match}], win } — announce groupée
 */
export async function pollFinishedGames() {
  const store = await loadStore();
  const announces = [];
  const records = [];
  const states = {};

  for (const player of config.players) {
    try {
      const result = await pollPlayer(player, store);
      announces.push(...result.announces);
      records.push(...(result.records ?? []));
      if (result.state) states[player.key] = result.state;
    } catch (err) {
      // Un joueur en echec ne doit pas interrompre la surveillance des autres.
      console.warn(`[live] ${player.label} : ${err.message}`);
    }
  }

  // La base est commitee avant le curseur JSON. Une coupure entre les deux
  // rejouera le lot sans creer de doublon grace a la cle joueur/match.
  const inserted = await archiveFinishedGames(records);

  // Fusionne les mises à jour d'état (file principale + files secondaires).
  const { groups: flexGroups, states: flexCursors, announced: flexAnnounced } = await pollGroupQueues(store);

  const allStates = { ...states };
  for (const [key, parFile] of Object.entries(flexCursors)) {
    const base = allStates[key] ?? store.live?.[key] ?? {};
    allStates[key] = {
      ...base,
      lastGroupMatchId: { ...(base.lastGroupMatchId ?? {}), ...parFile },
    };
  }

  if (Object.keys(allStates).length || Object.keys(flexAnnounced).length) {
    await updateStore((s) => {
      s.live = { ...(s.live ?? {}), ...allStates };
      if (Object.keys(flexAnnounced).length) {
        s.flexAnnounced = { ...(s.flexAnnounced ?? {}), ...flexAnnounced };
        // Ménage : on ne conserve pas plus de 200 entrées pour ne pas gonfler le store.
        const keys = Object.keys(s.flexAnnounced);
        if (keys.length > 200) {
          for (const k of keys.slice(0, keys.length - 200)) delete s.flexAnnounced[k];
        }
      }
    });
  }

  // Filtre les annonces individuelles non archivées (doublon ou erreur).
  const filtered = announces.filter(({ player, match }) => inserted.has(`${player.key}\u0000${match.matchId}`));

  // La file principale garde une annonce par joueur, même quand deux joueurs
  // suivis se croisent en duo : seule l'annonce individuelle porte les LP, le
  // rang, les séries et les GIF, que l'encart groupé ne sait pas montrer. Le
  // regroupement est réservé aux files secondaires, où il n'y a ni LP suivis ni
  // série à casser — flex à cinq, classée 5v5.
  const soloAnnounces = filtered.map((ann) => ({ type: 'solo', ...ann }));
  const groupAnnounces = flexGroups.map((g) => ({ type: 'group', ...g }));

  return [...soloAnnounces, ...groupAnnounces];
}

/**
 * Premier demarrage SQLite : enrichit l'historique avec les parties du jour
 * deja franchies par le curseur JSON de l'ancienne version. Les parties plus
 * recentes que ce curseur restent au passage live normal, donc annoncables.
 */
export async function backfillTodayHistory() {
  const now = new Date();
  const dateLabel = formatDateFr(now, config.timezone);
  const marker = `backfill_day_${dateLabel}`;
  if (await hasHistoryMarker(marker)) return 0;

  const store = await loadStore();
  const records = [];
  let failures = 0;

  for (const player of config.players) {
    try {
      const previous = store.live?.[player.key] ?? null;
      let puuid = previous?.puuid ?? store.players?.[player.key]?.puuid;
      if (!puuid) {
        const account = await getAccount(player.gameName, player.tagLine);
        if (!account) continue;
        puuid = account.puuid;
      }

      const ids = await getMatchIds(puuid, startOfDay(now, config.timezone), 100);
      const cursorIndex = previous?.lastMatchId ? ids.indexOf(previous.lastMatchId) : -1;
      const archivedIds = cursorIndex >= 0 ? ids.slice(cursorIndex) : ids;
      if (!archivedIds.length) continue;

      const matches = [];
      for (const id of [...archivedIds].reverse()) {
        const match = await getMatchResult(id, puuid);
        if (match) matches.push(match);
      }

      const lpByMatch = new Map((previous?.recentLp ?? []).map((item) => [item.id, item.delta]));
      const canAttachCurrentRank = archivedIds[0] === ids[0];
      let entry = null;
      let ladder = null;
      if (canAttachCurrentRank) {
        const entries = await getLeagueEntries(puuid);
        entry = entries.find((item) => item.queueType === config.queue) ?? null;
        ladder = ladderPoints(entry);
      }

      matches.forEach((match, index) => {
        const savedDelta = lpByMatch.get(match.matchId);
        records.push({
          player,
          match,
          entry,
          puuid,
          ladder,
          delta: savedDelta,
          deltaGames: Number.isFinite(savedDelta) ? 1 : 0,
          rankSnapshot: canAttachCurrentRank && index === matches.length - 1,
        });
      });
    } catch (err) {
      failures++;
      console.warn(`[history] rattrapage de ${player.label} impossible (${err.message})`);
    }
  }

  await archiveFinishedGames(records);
  if (!failures) {
    await setHistoryMarker(marker, { completedAt: new Date().toISOString(), matches: records.length });
  }
  return records.length;
}

/**
 * Resout le puuid des joueurs qui n'en ont pas encore, au demarrage.
 *
 * La reference de LP n'est deliberement PAS amorcee ici : elle doit etre
 * relevee au meme instant que la position dans l'historique, ce dont se charge
 * le premier passage de `pollPlayer`. Reprendre celle d'un instantane
 * quotidien plus ancien creerait un decalage, et les parties jouees entre les
 * deux relevés verraient leur variation absorbee par la premiere annonce.
 */
export async function primeLiveState() {
  const store = await loadStore();
  const amorces = {};

  for (const player of config.players) {
    const live = store.live?.[player.key] ?? {};
    let puuid = live.puuid ?? store.players?.[player.key]?.puuid;
    if (puuid) continue;

    try {
      // Appel reseau hors du verrou d'ecriture du store.
      const account = await getAccount(player.gameName, player.tagLine);
      if (!account) continue;
      puuid = account.puuid;
    } catch (err) {
      console.warn(`[live] amorçage de ${player.label} impossible (${err.message})`);
      continue;
    }
    amorces[player.key] = { ...live, puuid };
  }

  if (Object.keys(amorces).length) {
    await updateStore((s) => {
      s.live = { ...(s.live ?? {}), ...amorces };
    });
  }
}
