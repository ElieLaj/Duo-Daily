/**
 * Site public de classement : lit l'archive SQLite du bot, en lecture seule.
 *
 * Processus séparé du bot, et qui n'importe pas src/config.js : un serveur
 * exposé sur Internet n'a aucune raison d'avoir le token Discord ou la clé
 * Riot en mémoire. Seules des statistiques de partie et la photo des joueurs
 * liés sortent d'ici — ni PUUID, ni identifiant Discord, ni échanges avec l'IA.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

import { getChampion } from '../src/champions.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.HISTORY_PATH || path.join(ROOT, '..', 'data', 'history.sqlite');
const PORT = Number(process.env.PORT) || 3013;
const QUEUE_ID = 420; // SoloQ

// Début de la saison affichée, en ISO 8601. Dès que cette date est passée, la page
// sépare la saison en cours de l'année 2026, qui reste accessible par un bouton.
const SEASON_START = Date.parse(process.env.SEASON_START || '2027-01-06T00:00:00+01:00');
if (Number.isNaN(SEASON_START)) throw new Error(`SEASON_START "${process.env.SEASON_START}" invalide (ISO 8601 attendu)`);

// Le bot sonde Riot toutes les 3 minutes : relire la base plus souvent qu'une
// fois par minute ne montrerait rien de plus.
const TTL_MS = 60_000;

// Liste fermée issue du build, jamais de chemin construit depuis la requête.
// En développement, Vite sert le client et relaie seulement /api.
// Chaque entrée : fichier, type, durée de cache, version gzip éventuelle.
const files = new Map([
  ['/', ['dist/index.html', 'text/html; charset=utf-8', 'no-cache']],
  ['/logo.webp', ['dist/logo.webp', 'image/webp']],
  ['/logo.png', ['dist/logo.png', 'image/png']],
  ['/ranks.png', ['dist/ranks.png', 'image/png']],
  ['/robots.txt', ['dist/robots.txt', 'text/plain; charset=utf-8']],
  ['/Barlow-OFL.txt', ['dist/Barlow-OFL.txt', 'text/plain; charset=utf-8']],
]);
const assets = await fs.readdir(path.join(ROOT, 'dist/assets')).catch((err) => {
  if (err.code !== 'ENOENT') throw err;
  console.warn('[web] Client absent. Lancez npm run build:web ou npm run dev:web.');
  return [];
});
const assetTypes = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff2: 'font/woff2' };
for (const name of assets) {
  const ext = name.match(/^[\w.-]+\.(js|css|woff2)$/)?.[1];
  if (!ext) continue;
  const file = 'dist/assets/' + name;
  // Vite met une empreinte dans le nom : un fichier modifié change d'adresse.
  files.set('/assets/' + name, [file, assetTypes[ext], 'public, max-age=31536000, immutable',
    ext === 'woff2' ? null : zlib.gzipSync(await fs.readFile(path.join(ROOT, file)))]);
}

// Photos Discord copiées par le bot, sous un nom tiré de leur contenu : l'empreinte
// de Discord et l'identifiant du membre ne sortent pas de la base.
let avatars = new Map();

async function buildPayload() {
  // Connexion ouverte le temps de la lecture : elle survit ainsi sans état à
  // un redémarrage du bot ou à un remplacement du fichier.
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  let matches;
  let samples;
  let photos = [];
  try {
    // Le bot migre les anciennes archives à son prochain démarrage.
    // Le lecteur web doit aussi pouvoir afficher une copie antérieure.
    const columns = new Set(db.prepare('PRAGMA table_info(matches)').all().map(row => row.name));
    const optional = (name, alias) => `${columns.has(name) ? name : 'NULL'} AS ${alias}`;
    matches = db.prepare(`
      SELECT player_key AS p, player_label AS label, match_id AS id, ended_at AS t,
             champion_name AS c, kills AS k, deaths AS d, assists AS a, cs,
             duration_sec AS dur, win AS w, lp_delta_games AS lpn,
             -- Au-delà de 100 LP par partie, c'est un reset de saison, pas un gain.
             CASE WHEN ABS(lp_delta) <= 100 * lp_delta_games THEN lp_delta END AS lp,
             ${optional('mvp_score', 'mvp')}, ${optional('role', 'role')}, ${optional('duo_with', 'duo')},
             ${optional('pings', 'pings')}, ${optional('flash_casts', 'flash')},
             ${optional('solo_kills', 'solo')}, ${optional('control_wards', 'wards')},
             ${optional('penta_kills', 'penta')}, ${optional('scuttles', 'crabs')},
             ${optional('surrender', 'ff')}
      FROM matches
      WHERE queue_id = ? AND win IS NOT NULL AND COALESCE(remake, 0) = 0
      ORDER BY ended_at ASC
    `).all(QUEUE_ID);
    samples = db.prepare(`
      SELECT player_key AS p, player_label AS label, sampled_at AS t, ladder AS l,
             tier, rank, league_points AS leaguePoints, source = 'manual' AS m
      FROM rank_samples
      WHERE queue_id = ?
      ORDER BY sampled_at ASC
    `).all(QUEUE_ID);
    if (db.prepare('PRAGMA table_info(player_links)').all().some(row => row.name === 'avatar')) {
      photos = db.prepare('SELECT player_key AS p, avatar FROM player_links WHERE avatar IS NOT NULL').all();
    }
  } finally {
    db.close();
  }

  const labels = new Map();
  for (const row of [...samples, ...matches]) if (row.label) labels.set(row.p, row.label);
  const strip = ({ label, ...rest }) => rest;

  const avatarOf = new Map(photos.map(({ p, avatar }) =>
    [p, '/api/avatar/' + createHash('sha256').update(avatar).digest('hex').slice(0, 20)]));
  avatars = new Map(photos.map(({ p, avatar }) => [avatarOf.get(p), avatar]));

  const champions = {};
  for (const id of new Set(matches.map((m) => m.c).filter(Boolean))) {
    const champion = await getChampion(id);
    champions[id] = { name: champion.name, icon: champion.iconUrl };
  }

  return {
    generatedAt: Date.now(),
    seasonStart: Date.now() >= SEASON_START ? SEASON_START : null,
    players: [...labels].map(([key, label]) => ({ key, label, avatar: avatarOf.get(key) })),
    champions,
    matches: matches.map(strip),
    samples: samples.map(strip),
  };
}

let cache = null;
let pending = null;

function payload() {
  if (cache && Date.now() - cache.at < TTL_MS) return cache;
  pending ??= buildPayload()
    .then((data) => {
      const raw = Buffer.from(JSON.stringify(data));
      cache = { at: Date.now(), raw, gzip: zlib.gzipSync(raw) };
      return cache;
    })
    .catch((err) => {
      // Mieux vaut des chiffres vieux d'une minute qu'une page d'erreur.
      if (!cache) throw err;
      console.error(`[web] lecture impossible, cache conservé : ${err.message}`);
      return cache;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' https://ddragon.leagueoflegends.com; " +
    "style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
};

const server = http.createServer(async (req, res) => {
  for (const [name, value] of Object.entries(HEADERS)) res.setHeader(name, value);
  const end = (status, type, body, extra = {}) => {
    res.writeHead(status, { 'Content-Type': type, ...extra });
    res.end(body);
  };

  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') return end(405, 'text/plain', 'Méthode non autorisée');
    const { pathname } = new URL(req.url, 'http://localhost');
    const gzip = /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');

    if (pathname === '/api/data') {
      const data = await payload();
      return end(200, 'application/json; charset=utf-8', gzip ? data.gzip : data.raw, {
        'Cache-Control': 'public, max-age=30',
        Vary: 'Accept-Encoding',
        ...(gzip && { 'Content-Encoding': 'gzip' }),
      });
    }

    if (pathname.startsWith('/api/avatar/')) {
      await payload(); // Relit la base après un redémarrage ou une liaison retirée.
      const photo = avatars.get(pathname);
      if (!photo) return end(404, 'text/plain; charset=utf-8', 'Introuvable');
      return end(200, 'image/webp', photo, { 'Cache-Control': 'public, max-age=86400' });
    }

    const file = files.get(pathname);
    if (!file) return end(404, 'text/plain; charset=utf-8', 'Introuvable');
    const [source, type, cacheControl = 'public, max-age=86400', compressed] = file;
    return end(200, type, gzip && compressed ? compressed : await fs.readFile(path.join(ROOT, source)), {
      'Cache-Control': cacheControl,
      ...(compressed && { Vary: 'Accept-Encoding' }),
      ...(gzip && compressed && { 'Content-Encoding': 'gzip' }),
    });
  } catch (err) {
    console.error(`[web] ${req.method} ${req.url} : ${err.message}`);
    return end(500, 'text/plain; charset=utf-8', 'Erreur interne');
  }
});

server.listen(PORT, process.env.WEB_HOST, () => console.log(`[web] classement sur le port ${PORT}`));
