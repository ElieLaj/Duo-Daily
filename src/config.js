import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Chemin explicite : `dotenv/config` chercherait .env dans le repertoire courant,
// qui n'est pas forcement celui du projet quand le bot est lance au demarrage
// de Windows par le planificateur de taches.
dotenv.config({ path: path.join(ROOT, '.env'), quiet: true });

const QUEUE_IDS = {
  RANKED_SOLO_5x5: 420,
  RANKED_FLEX_SR: 440,
  // Classée 5v5, échelle à part (RANKED_PREMADE_5x5 cote Riot). Absente de la
  // queues.json publiée par Riot, mais bien renvoyée par league-v4 et match-v5.
  RANKED_PREMADE_5x5: 710,
};

/** Identifiant de file → type tel que nomme par Riot. */
export const QUEUE_TYPE_BY_ID = Object.fromEntries(
  Object.entries(QUEUE_IDS).map(([type, id]) => [id, type]),
);

function str(name, fallback = '') {
  return (process.env[name] ?? '').trim() || fallback;
}

/**
 * Analyse un Riot ID "Pseudo#TAG".
 * Sert aussi bien a PLAYERS qu'a la saisie libre de la commande /joueur.
 */
export function parsePlayerId(entry, source = 'Riot ID') {
  // On tolere "Pseudo #TAG" avec des espaces autour du #, comme ecrit dans Discord.
  const match = /^(.+?)\s*#\s*(.+)$/.exec(String(entry ?? '').trim());
  if (!match) {
    throw new Error(
      `${source} : "${entry}" n'est pas au format Pseudo#TAG.` +
        (source === 'PLAYERS'
          ? `\nPense aux guillemets dans .env : PLAYERS="Pseudo#TAG,Autre#TAG" — sans eux, ` +
            `dotenv coupe la valeur au premier "#".`
          : ''),
    );
  }
  const gameName = match[1].trim();
  const tagLine = match[2].trim();
  return { gameName, tagLine, key: `${gameName}#${tagLine}`, label: `${gameName} #${tagLine}` };
}

function parsePlayers(raw) {
  const players = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => parsePlayerId(entry, 'PLAYERS'));
  if (!players.length) throw new Error('PLAYERS ne contient aucun joueur');
  return players;
}

function parseDailyTime(raw) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw);
  if (!match) throw new Error(`DAILY_TIME "${raw}" invalide (format attendu HH:MM)`);
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) throw new Error(`DAILY_TIME "${raw}" hors plage`);
  return { hour, minute };
}

/**
 * Instant d'une rotation connue de la boutique, servant d'ancre au cycle.
 * Attendu en ISO 8601 avec fuseau explicite : c'est un instant absolu, pas
 * une heure locale, et omettre le fuseau ferait dependre le resultat du
 * reglage de la machine qui fait tourner le bot.
 */
function parseAnchor(raw) {
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`SHOP_ANCHOR "${raw}" invalide (attendu : ISO 8601, ex. 2026-09-30T00:00:00Z)`);
  }
  return date;
}

const queue = str('QUEUE', 'RANKED_SOLO_5x5');
if (!QUEUE_IDS[queue]) {
  throw new Error(`QUEUE "${queue}" inconnue (valeurs possibles : ${Object.keys(QUEUE_IDS).join(', ')})`);
}

export const config = {
  discordToken: str('DISCORD_TOKEN'),
  channelId: str('DISCORD_CHANNEL_ID'),
  guildId: str('DISCORD_GUILD_ID'),
  dailyUrl: str('DUO_DAILY_URL'),

  riotKey: str('RIOT_API_KEY'),
  platform: str('RIOT_PLATFORM', 'euw1'),
  region: str('RIOT_REGION', 'europe'),
  rateLimits: str('RIOT_RATE_LIMITS', '20:1,100:120'),
  rateSafety: Number(str('RIOT_RATE_SAFETY', '0.9')),

  // Aucun joueur par défaut : la liste est propre à chaque installation, et
  // des Riot ID réels n'ont rien à faire dans le code publié.
  players: parsePlayers(str('PLAYERS')),
  queue,
  queueId: QUEUE_IDS[queue],

  // "clean" : LP en gros + pastille 🟢/🔴, couleur portée par la barre latérale.
  // "ansi"  : texte réellement coloré, mais encadré comme un bloc de code.
  lpStyle: str('LP_STYLE', 'clean') === 'ansi' ? 'ansi' : 'clean',
  // "none" (défaut) : pas d'emblème de rang. "thumbnail" : vignette à droite.
  // "image" : emblème pleine largeur.
  emblemStyle: ['thumbnail', 'image'].includes(str('EMBLEM_STYLE', 'none')) ? str('EMBLEM_STYLE') : 'none',

  dailyTime: parseDailyTime(str('DAILY_TIME', '23:00')),
  timezone: str('TIMEZONE', 'Europe/Paris'),
  catchUp: str('CATCH_UP', 'true') !== 'false',

  // Surveillance des parties terminées, indépendante du résumé quotidien.
  liveCheck: str('LIVE_CHECK', 'true') !== 'false',
  liveIntervalMin: Math.max(1, Number(str('LIVE_INTERVAL_MIN', '3')) || 3),
  // Salon dédié aux annonces de partie ; à défaut, celui du résumé.
  liveChannelId: str('LIVE_CHANNEL_ID') || str('DISCORD_CHANNEL_ID'),

  // Rotation de la boutique fantastique. L'ancre par défaut est la rotation
  // du 30 septembre 2026 à 02:00 UTC+2, exprimée en UTC.
  shopAnnounce: str('SHOP_ANNOUNCE', 'true') !== 'false',
  shopAnchor: parseAnchor(str('SHOP_ANCHOR', '2026-09-30T00:00:00Z')),
  shopPeriodDays: Math.max(1, Number(str('SHOP_PERIOD_DAYS', '14')) || 14),
  shopChannelId: str('SHOP_CHANNEL_ID') || str('DISCORD_CHANNEL_ID'),

  // Salon des scripts d'aperçu. Volontairement sans repli sur le salon
  // principal : mieux vaut un script qui refuse de partir qu'une salve de
  // messages de test devant tout le serveur.
  testChannelId: str('TEST_CHANNEL_ID'),
  // Serveur où le mode test enregistre ses commandes, pour ne pas remplacer
  // celles du serveur réel pendant qu'on essaie une modification.
  testGuildId: str('TEST_GUILD_ID'),

  // Serveur d'où sont lus les emojis de rang. Reste le serveur de production
  // même en mode test : le bot peut les utiliser ailleurs, et un aperçu sans
  // emoji ne représenterait pas le rendu réel.
  emojiGuildId: str('DISCORD_GUILD_ID'),
  // Ancienneté minimale, en jours, du pic battu pour que le record soit
  // annoncé. 0 (défaut) annonce chaque dépassement — y compris pendant une
  // montée continue, où chaque victoire bat le pic de la précédente. Un seuil
  // plus élevé ne retient que le fait de battre un record un peu ancien.
  peakAnnounceDays: Math.max(0, Number(str('PEAK_ANNOUNCE_DAYS', '0')) || 0),

  // Files surveillées en secondaire pour les parties groupées, en plus de la
  // file principale : 440 = classée flexible, 710 = classée 5v5. Liste vide =
  // surveillance secondaire désactivée (remplace l'ancien FLEX_GROUP).
  // N'ajoute que des appels getMatchIds (légers) par file et par cycle ; le JSON
  // de partie n'est téléchargé qu'une fois par matchId, quelle que soit la
  // taille du groupe.
  groupQueues: str('GROUP_QUEUES', '440,710')
    .split(',')
    .map((id) => Number(id.trim()))
    .filter((id) => Number.isInteger(id) && id > 0),

  // Rôles mentionnés lors d'une montée de rang : noms ou identifiants séparés
  // par des virgules. Vide = aucune mention.
  promotionRoles: str('PROMOTION_ROLE', 'Goat')
    .split(',')
    .map((r) => r.trim())
    .filter(Boolean),

  // IA : vide = le bot ne répond pas aux mentions.
  ollamaUrl: str('OLLAMA_URL').replace(/\/+$/, ''),
  ollamaModel: str('OLLAMA_MODEL', 'gemma4:12b'),

  storePath: path.join(ROOT, 'data', 'snapshots.json'),
  historyPath: path.join(ROOT, 'data', 'history.sqlite'),
};

/** Verifie les variables necessaires au mode demande, avec un message actionnable. */
export function assertConfig({ discord = true } = {}) {
  const missing = [];
  if (!config.riotKey) missing.push('RIOT_API_KEY');
  if (discord && !config.discordToken) missing.push('DISCORD_TOKEN');
  if (discord && !config.channelId) missing.push('DISCORD_CHANNEL_ID');
  if (missing.length) {
    throw new Error(
      `Variable(s) manquante(s) dans .env : ${missing.join(', ')}\n` +
        `Copie .env.example vers .env et remplis-les.`,
    );
  }
  if (!Number.isFinite(config.rateSafety) || config.rateSafety <= 0 || config.rateSafety > 1) {
    throw new Error('RIOT_RATE_SAFETY doit etre un nombre entre 0 et 1 (ex. 0.9)');
  }
}
