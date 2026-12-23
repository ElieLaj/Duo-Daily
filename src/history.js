import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { config } from './config.js';
import { loadStore } from './store.js';
import { formatDateFr } from './time.js';

let database = null;
let databasePath = null;

function migrateSchema(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS metadata (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS matches (
      player_key TEXT NOT NULL,
      player_label TEXT NOT NULL,
      puuid TEXT,
      match_id TEXT NOT NULL,
      queue_id INTEGER,
      queue_type TEXT,
      ended_at INTEGER,
      observed_at INTEGER NOT NULL,
      champion_name TEXT,
      kills INTEGER,
      deaths INTEGER,
      assists INTEGER,
      cs INTEGER,
      duration_sec INTEGER,
      win INTEGER,
      remake INTEGER,
      lp_delta INTEGER,
      lp_delta_games INTEGER,
      tier_after TEXT,
      rank_after TEXT,
      league_points_after INTEGER,
      ladder_after INTEGER,
      duo_with TEXT,
      mvp_score REAL,
      source TEXT NOT NULL DEFAULT 'live',
      PRIMARY KEY (player_key, match_id)
    );

    CREATE INDEX IF NOT EXISTS matches_player_ended_at
      ON matches (player_key, ended_at DESC);
    CREATE INDEX IF NOT EXISTS matches_ended_at
      ON matches (ended_at DESC);

    -- Trajectoire de rang : un releve par changement de position sur l'echelle.
    -- Riot n'expose aucun pic ni historique de rang, la seule facon d'en avoir
    -- un est de l'echantillonner soi-meme au fil du temps.
    CREATE TABLE IF NOT EXISTS rank_samples (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      player_key TEXT NOT NULL,
      player_label TEXT,
      queue_id INTEGER NOT NULL,
      tier TEXT,
      rank TEXT,
      league_points INTEGER,
      ladder INTEGER NOT NULL,
      sampled_at INTEGER NOT NULL,
      -- 'auto'   : releve par le bot
      -- 'manual' : pic declare a la main, pour les rangs atteints avant le suivi
      source TEXT NOT NULL DEFAULT 'auto'
    );

    CREATE INDEX IF NOT EXISTS rank_samples_peak
      ON rank_samples (player_key, queue_id, ladder DESC);
    CREATE INDEX IF NOT EXISTS rank_samples_time
      ON rank_samples (player_key, queue_id, sampled_at DESC);

    -- Correspondance compte Riot -> membre Discord, pour pouvoir mentionner
    -- reellement le joueur concerne dans les annonces.
    CREATE TABLE IF NOT EXISTS player_links (
      player_key TEXT PRIMARY KEY,
      discord_id TEXT NOT NULL,
      linked_by TEXT,
      linked_at INTEGER NOT NULL
    );

    -- Reponses de l'IA et votes 👍/👎 recus : de quoi constituer plus tard un
    -- jeu d'exemples pour entrainer le modele (system + prompt -> answer).
    CREATE TABLE IF NOT EXISTS ai_replies (
      message_id TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      author_id TEXT,
      system TEXT NOT NULL,
      prompt TEXT NOT NULL,
      answer TEXT NOT NULL,
      model TEXT,
      up INTEGER NOT NULL DEFAULT 0,
      down INTEGER NOT NULL DEFAULT 0
    );
  `);

  // Migration additive pour une base creee avant le stockage explicite de la
  // file. Les anciennes lignes viennent toutes de la file alors configuree.
  const columns = new Set(db.prepare('PRAGMA table_info(matches)').all().map((column) => column.name));
  if (!columns.has('queue_id')) db.exec('ALTER TABLE matches ADD COLUMN queue_id INTEGER');
  if (!columns.has('queue_type')) db.exec('ALTER TABLE matches ADD COLUMN queue_type TEXT');
  // Cles des joueurs suivis presents dans la meme equipe, separees par des
  // virgules. Vide plutot que NULL quand la partie a ete jouee seul, pour
  // distinguer « aucun duo » de « partie archivee avant cette colonne ».
  if (!columns.has('duo_with')) db.exec('ALTER TABLE matches ADD COLUMN duo_with TEXT');
  // Note de performance. Les parties archivees avant cette colonne restent a
  // NULL : la note se calcule sur les dix participants, que seule l'API
  // fournit, et rien ne permet de la reconstituer apres coup.
  if (!columns.has('mvp_score')) db.exec('ALTER TABLE matches ADD COLUMN mvp_score REAL');
  // Poste joué (TOP, JUNGLE, MIDDLE, BOTTOM, UTILITY) : sans lui, Daily
  // reprochait son farm à un support. NULL pour les parties plus anciennes.
  if (!columns.has('role')) db.exec('ALTER TABLE matches ADD COLUMN role TEXT');
  if (!columns.has('vision_score')) db.exec('ALTER TABLE matches ADD COLUMN vision_score INTEGER');
  // Compteurs de la page Statistiques. NULL pour les parties plus anciennes :
  // le site les laisse de côté au lieu de les compter à zéro.
  for (const name of ['pings', 'flash_casts', 'solo_kills', 'control_wards', 'penta_kills', 'scuttles', 'surrender']) {
    if (!columns.has(name)) db.exec(`ALTER TABLE matches ADD COLUMN ${name} INTEGER`);
  }
  // Photo Discord du membre lié, affichée par le site. Rangée avec la liaison :
  // la retirer efface aussi la photo.
  const linkColumns = new Set(db.prepare('PRAGMA table_info(player_links)').all().map((column) => column.name));
  if (!linkColumns.has('avatar_hash')) db.exec('ALTER TABLE player_links ADD COLUMN avatar_hash TEXT');
  if (!linkColumns.has('avatar')) db.exec('ALTER TABLE player_links ADD COLUMN avatar BLOB');
  db.prepare('UPDATE matches SET queue_id = ?, queue_type = ? WHERE queue_id IS NULL').run(
    config.queueId,
    config.queue,
  );
}

async function openDatabase() {
  if (database && databasePath === config.historyPath) return database;
  if (database) database.close();

  await fs.mkdir(path.dirname(config.historyPath), { recursive: true });
  database = new DatabaseSync(config.historyPath);
  databasePath = config.historyPath;
  migrateSchema(database);
  return database;
}

function migrateRecentLp(db, store) {
  const migrationKey = 'json_recent_lp_v1';
  const insert = db.prepare(`
    INSERT OR IGNORE INTO matches (
      player_key, player_label, puuid, match_id, queue_id, queue_type, observed_at,
      lp_delta, lp_delta_games, source
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'json_migration')
  `);

  let imported = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    // Le controle est dans la transaction : deux processus demarrant ensemble
    // (bot principal et --now) ne peuvent pas executer la migration deux fois.
    if (db.prepare('SELECT 1 FROM metadata WHERE key = ?').get(migrationKey)) {
      db.exec('COMMIT');
      return 0;
    }
    for (const [playerKey, state] of Object.entries(store.live ?? {})) {
      for (const sample of state.recentLp ?? []) {
        if (!sample?.id || !Number.isFinite(sample.delta)) continue;
        const result = insert.run(
          playerKey,
          playerKey.replace('#', ' #'),
          state.puuid ?? store.players?.[playerKey]?.puuid ?? null,
          sample.id,
          config.queueId,
          config.queue,
          Date.now(),
          sample.delta,
        );
        imported += Number(result.changes);
      }
    }
    db.prepare('INSERT INTO metadata (key, value) VALUES (?, ?)').run(
      migrationKey,
      JSON.stringify({ completedAt: new Date().toISOString(), imported }),
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return imported;
}

/**
 * Amorce la trajectoire de rang avec les positions deja enregistrees dans les
 * parties archivees, pour ne pas repartir de zero alors que la donnee existe.
 */
function migrateLadderSamples(db) {
  const migrationKey = 'rank_samples_from_matches_v1';
  let imported = 0;

  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT 1 FROM metadata WHERE key = ?').get(migrationKey)) {
      db.exec('COMMIT');
      return 0;
    }
    const rows = db.prepare(`
      SELECT player_key, player_label, queue_id, tier_after, rank_after,
             league_points_after, ladder_after, ended_at, observed_at
      FROM matches
      WHERE ladder_after IS NOT NULL
      ORDER BY COALESCE(ended_at, observed_at) ASC
    `).all();

    const insert = db.prepare(`
      INSERT INTO rank_samples
        (player_key, player_label, queue_id, tier, rank, league_points, ladder, sampled_at, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'auto')
    `);
    for (const row of rows) {
      insert.run(
        row.player_key,
        row.player_label,
        row.queue_id ?? config.queueId,
        row.tier_after,
        row.rank_after,
        row.league_points_after,
        row.ladder_after,
        row.ended_at ?? row.observed_at,
      );
      imported++;
    }
    db.prepare('INSERT INTO metadata (key, value) VALUES (?, ?)').run(
      migrationKey,
      JSON.stringify({ completedAt: new Date().toISOString(), imported }),
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return imported;
}

/** Cree la base et importe une seule fois les donnees encore presentes ailleurs. */
export async function initializeHistory(store = null) {
  const db = await openDatabase();
  const imported = migrateRecentLp(db, store ?? (await loadStore()));
  const samples = migrateLadderSamples(db);
  return { path: config.historyPath, imported, samples };
}

/**
 * Enregistre une position sur l'echelle.
 *
 * Les releves identiques au precedent sont ignores : sonder toutes les 3
 * minutes remplirait sinon la table de doublons, alors qu'on veut une
 * trajectoire, pas un journal de sondages. Une declaration manuelle est
 * toujours ecrite, puisqu'elle porte une date differente du releve courant.
 *
 * @returns {Promise<boolean>} true si un releve a ete ajoute.
 */
export async function recordRankSample({
  playerKey,
  playerLabel = null,
  entry,
  ladder,
  source = 'auto',
  sampledAt = Date.now(),
}) {
  if (!Number.isFinite(ladder)) return false;
  const db = await openDatabase();

  if (source === 'auto') {
    const dernier = db.prepare(`
      SELECT ladder FROM rank_samples
      WHERE player_key = ? AND queue_id = ? AND source = 'auto'
      ORDER BY sampled_at DESC LIMIT 1
    `).get(playerKey, config.queueId);
    if (dernier && dernier.ladder === ladder) return false;
  }

  db.prepare(`
    INSERT INTO rank_samples
      (player_key, player_label, queue_id, tier, rank, league_points, ladder, sampled_at, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    playerKey,
    playerLabel,
    config.queueId,
    entry?.tier ?? null,
    entry?.rank ?? null,
    entry?.leaguePoints ?? null,
    ladder,
    sampledAt,
    source,
  );
  return true;
}

/**
 * Meilleure position connue, releves automatiques et declarations manuelles
 * confondues. `null` tant qu'aucun releve n'existe pour ce joueur.
 */
export async function getPeak(playerKey) {
  const db = await openDatabase();
  const row = db.prepare(`
    SELECT tier, rank, league_points, ladder, sampled_at, source
    FROM rank_samples
    WHERE player_key = ? AND queue_id = ?
    ORDER BY ladder DESC, sampled_at ASC
    LIMIT 1
  `).get(playerKey, config.queueId);
  if (!row) return null;
  return {
    entry: { tier: row.tier, rank: row.rank, leaguePoints: row.league_points },
    ladder: row.ladder,
    sampledAt: row.sampled_at,
    manual: row.source === 'manual',
  };
}

const UPSERT_MATCH = `
  INSERT INTO matches (
    player_key, player_label, puuid, match_id, queue_id, queue_type, ended_at, observed_at,
    champion_name, kills, deaths, assists, cs, duration_sec, win, remake,
    lp_delta, lp_delta_games, tier_after, rank_after, league_points_after,
    ladder_after, duo_with, mvp_score, role, vision_score,
    pings, flash_casts, solo_kills, control_wards, penta_kills, scuttles, surrender, source
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'live')
  ON CONFLICT (player_key, match_id) DO UPDATE SET
    player_label = excluded.player_label,
    puuid = COALESCE(excluded.puuid, matches.puuid),
    queue_id = excluded.queue_id,
    queue_type = excluded.queue_type,
    ended_at = COALESCE(excluded.ended_at, matches.ended_at),
    champion_name = COALESCE(excluded.champion_name, matches.champion_name),
    kills = COALESCE(excluded.kills, matches.kills),
    deaths = COALESCE(excluded.deaths, matches.deaths),
    assists = COALESCE(excluded.assists, matches.assists),
    cs = COALESCE(excluded.cs, matches.cs),
    duration_sec = COALESCE(excluded.duration_sec, matches.duration_sec),
    win = COALESCE(excluded.win, matches.win),
    remake = COALESCE(excluded.remake, matches.remake),
    lp_delta = COALESCE(matches.lp_delta, excluded.lp_delta),
    lp_delta_games = COALESCE(matches.lp_delta_games, excluded.lp_delta_games),
    tier_after = COALESCE(matches.tier_after, excluded.tier_after),
    rank_after = COALESCE(matches.rank_after, excluded.rank_after),
    league_points_after = COALESCE(matches.league_points_after, excluded.league_points_after),
    ladder_after = COALESCE(matches.ladder_after, excluded.ladder_after),
    duo_with = COALESCE(excluded.duo_with, matches.duo_with),
    mvp_score = COALESCE(excluded.mvp_score, matches.mvp_score),
    role = COALESCE(excluded.role, matches.role),
    vision_score = COALESCE(excluded.vision_score, matches.vision_score),
    pings = COALESCE(excluded.pings, matches.pings),
    flash_casts = COALESCE(excluded.flash_casts, matches.flash_casts),
    solo_kills = COALESCE(excluded.solo_kills, matches.solo_kills),
    control_wards = COALESCE(excluded.control_wards, matches.control_wards),
    penta_kills = COALESCE(excluded.penta_kills, matches.penta_kills),
    scuttles = COALESCE(excluded.scuttles, matches.scuttles),
    surrender = COALESCE(excluded.surrender, matches.surrender),
    source = 'live'
`;

/**
 * Archive un lot avant d'avancer le curseur JSON. La cle composite rend un
 * second passage sans danger apres un redemarrage au milieu d'un cycle.
 * @returns {Promise<Set<string>>} cles joueur/match absentes avant ce passage.
 */
export async function archiveFinishedGames(records) {
  if (!records.length) return new Set();
  const db = await openDatabase();
  const exists = db.prepare('SELECT 1 FROM matches WHERE player_key = ? AND match_id = ?');
  const upsert = db.prepare(UPSERT_MATCH);
  const inserted = new Set();

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const record of records) {
      const { player, match, entry, delta, deltaGames } = record;
      const key = `${player.key}\u0000${match.matchId}`;
      if (!exists.get(player.key, match.matchId)) inserted.add(key);
      const hasMeasuredDelta = deltaGames > 0 && Number.isFinite(delta);
      const hasRankSnapshot = Boolean(record.rankSnapshot || hasMeasuredDelta);
      upsert.run(
        player.key,
        player.label,
        record.puuid ?? null,
        match.matchId,
        config.queueId,
        config.queue,
        Number.isFinite(match.endedAt) ? match.endedAt : null,
        Date.now(),
        match.championName ?? null,
        match.kills ?? null,
        match.deaths ?? null,
        match.assists ?? null,
        match.cs ?? null,
        match.durationSec ?? null,
        match.win == null ? null : Number(Boolean(match.win)),
        match.remake == null ? null : Number(Boolean(match.remake)),
        hasMeasuredDelta ? delta : null,
        hasMeasuredDelta ? deltaGames : null,
        hasRankSnapshot ? entry?.tier ?? null : null,
        hasRankSnapshot ? entry?.rank ?? null : null,
        hasRankSnapshot ? entry?.leaguePoints ?? null : null,
        hasRankSnapshot && Number.isFinite(record.ladder) ? record.ladder : null,
        (match.duo ?? []).map((d) => d.key).join(','),
        Number.isFinite(match.mvp?.score) ? match.mvp.score : null,
        match.role ?? null,
        Number.isFinite(match.visionScore) ? match.visionScore : null,
        match.pings ?? null,
        match.flashCasts ?? null,
        match.soloKills ?? null,
        match.controlWards ?? null,
        match.pentaKills ?? null,
        match.scuttles ?? null,
        match.surrender == null ? null : Number(Boolean(match.surrender)),
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return inserted;
}

/** Variations connues, sans plafond de 30 parties. */
export async function getLpDeltas(playerKey, matchIds) {
  if (!matchIds.length) return new Map();
  const db = await openDatabase();
  const find = db.prepare(
    'SELECT lp_delta, lp_delta_games FROM matches WHERE player_key = ? AND match_id = ? AND queue_id = ?',
  );
  const result = new Map();
  for (const matchId of matchIds) {
    const row = find.get(playerKey, matchId, config.queueId);
    // Un delta mesure sur plusieurs parties est conserve pour les futurs
    // agregats, mais ne doit pas etre presente comme celui d'une seule partie.
    if (row?.lp_delta_games === 1 && Number.isFinite(row.lp_delta)) result.set(matchId, row.lp_delta);
  }
  return result;
}

function matchFromRow(row) {
  return {
    matchId: row.match_id,
    endedAt: row.ended_at,
    championName: row.champion_name,
    kills: row.kills,
    deaths: row.deaths,
    assists: row.assists,
    cs: row.cs,
    durationSec: row.duration_sec,
    win: row.win == null ? null : Boolean(row.win),
    remake: row.remake == null ? null : Boolean(row.remake),
    lpDelta: row.lp_delta_games === 1 ? row.lp_delta ?? undefined : undefined,
    // Les libelles sont resolus a l'affichage : seules les cles sont stockees.
    duo: (row.duo_with ?? '').split(',').filter(Boolean).map((key) => ({ key, label: key.replace('#', ' #') })),
    mvpScore: Number.isFinite(row.mvp_score) ? row.mvp_score : null,
  };
}

/** Donnees archivees d'un joueur sur un seul jour local. */
/**
 * Moyenne des notes de performance sur la periode.
 *
 * Les remakes et les parties archivees avant la colonne mvp_score sont
 * ignores, pas comptes zero : une note absente n'est pas une mauvaise note, et
 * les compter tirerait la moyenne vers le bas sans raison.
 *
 * @returns {{moyenne: number, parties: number}|null} null si aucune partie
 *   notee sur la periode.
 */
export async function getMvpAverage(playerKey, startMs, endMs) {
  const db = await openDatabase();
  const row = db.prepare(`
    SELECT AVG(mvp_score) AS moyenne, COUNT(mvp_score) AS parties
    FROM matches
    WHERE player_key = ? AND queue_id = ? AND ended_at >= ? AND ended_at < ?
      AND mvp_score IS NOT NULL AND (remake IS NULL OR remake = 0)
  `).get(playerKey, config.queueId, startMs, endMs);

  const parties = Number(row?.parties ?? 0);
  return parties > 0 ? { moyenne: row.moyenne, parties } : null;
}

export async function getArchivedDay(playerKey, startMs, endMs) {
  const db = await openDatabase();
  const rows = db.prepare(`
    SELECT * FROM matches
    WHERE player_key = ? AND queue_id = ? AND ended_at >= ? AND ended_at < ?
    ORDER BY ended_at DESC
  `).all(playerKey, config.queueId, startMs, endMs);

  let rank = db.prepare(`
    SELECT tier_after, rank_after, league_points_after
    FROM matches
    WHERE player_key = ? AND queue_id = ? AND ended_at < ? AND tier_after IS NOT NULL
    ORDER BY ended_at DESC
    LIMIT 1
  `).get(playerKey, config.queueId, endMs);

  // Repli sur la trajectoire : un joueur qui n'a pas joue ce jour-la n'a aucune
  // partie archivee, mais son rang a pu etre releve par ailleurs.
  if (!rank) {
    const sample = db.prepare(`
      SELECT tier, rank, league_points FROM rank_samples
      WHERE player_key = ? AND queue_id = ? AND sampled_at < ? AND source = 'auto'
      ORDER BY sampled_at DESC LIMIT 1
    `).get(playerKey, config.queueId, endMs);
    if (sample) {
      rank = { tier_after: sample.tier, rank_after: sample.rank, league_points_after: sample.league_points };
    }
  }

  // Aucun releve automatique n'existe pour ce joueur, jamais. Or un releve
  // n'est ecrit que lorsqu'une position sur l'echelle existe : l'absence
  // totale signifie donc que le joueur n'a pas ete classe pendant le suivi,
  // et non que l'information manque.
  const neverRanked =
    !rank && !db.prepare(`
      SELECT 1 FROM rank_samples WHERE player_key = ? AND queue_id = ? AND source = 'auto' LIMIT 1
    `).get(playerKey, config.queueId);

  const measured = db.prepare(`
    SELECT SUM(lp_delta) AS delta, SUM(lp_delta_games) AS games
    FROM matches
    WHERE player_key = ? AND queue_id = ? AND ended_at >= ? AND ended_at < ? AND lp_delta IS NOT NULL
  `).get(playerKey, config.queueId, startMs, endMs);

  return {
    matches: rows.map(matchFromRow),
    entry: rank
      ? {
          tier: rank.tier_after,
          rank: rank.rank_after,
          leaguePoints: rank.league_points_after,
        }
      : null,
    delta: Number.isFinite(measured?.delta) ? measured.delta : undefined,
    measuredGames: Number(measured?.games ?? 0),
    neverRanked,
  };
}

/** Dates ayant au moins une partie archivee, de la plus recente a la plus ancienne. */
export async function listArchivedDates(playerKey = null, limit = 25) {
  const db = await openDatabase();
  const rows = playerKey
    ? db.prepare(`
        SELECT ended_at FROM matches
        WHERE player_key = ? AND queue_id = ? AND ended_at IS NOT NULL
        ORDER BY ended_at DESC
        LIMIT 5000
      `).all(playerKey, config.queueId)
    : db.prepare(`
        SELECT ended_at FROM matches
        WHERE queue_id = ? AND ended_at IS NOT NULL
        ORDER BY ended_at DESC
        LIMIT 5000
      `).all(config.queueId);

  const dates = [];
  const seen = new Set();
  for (const row of rows) {
    const label = formatDateFr(new Date(row.ended_at), config.timezone);
    if (seen.has(label)) continue;
    seen.add(label);
    dates.push(label);
    if (dates.length >= limit) break;
  }
  return dates;
}

export async function hasHistoryMarker(key) {
  const db = await openDatabase();
  return Boolean(db.prepare('SELECT 1 FROM metadata WHERE key = ?').get(key));
}

export async function setHistoryMarker(key, value = {}) {
  const db = await openDatabase();
  db.prepare(`
    INSERT INTO metadata (key, value) VALUES (?, ?)
    ON CONFLICT (key) DO UPDATE SET value = excluded.value
  `).run(key, JSON.stringify(value));
}

/**
 * Positions successives d'un joueur sur une periode, de la plus ancienne a la
 * plus recente. Sert a tracer sa trajectoire.
 */
export async function getRankSamples(playerKey, startMs, endMs) {
  const db = await openDatabase();
  return db.prepare(`
    SELECT ladder, tier, rank, league_points, sampled_at
    FROM rank_samples
    WHERE player_key = ? AND queue_id = ?
      AND sampled_at >= ? AND sampled_at < ?
      -- Les pics declares via /pic portent l'horodatage de la declaration, pas
      -- celui du rang atteint : les inclure planterait un sommet fictif dans la
      -- courbe du jour ou la declaration a ete faite.
      AND source = 'auto'
    ORDER BY sampled_at ASC
  `).all(playerKey, config.queueId, startMs, endMs);
}

/**
 * Agregats de la journee, tous joueurs confondus.
 *
 * Calcules sur les parties archivees, donc sur ce que le bot a reellement
 * observe : une partie jouee pendant un arret du bot n'y figure pas.
 */
export async function getDayTotals(startMs, endMs) {
  const db = await openDatabase();
  const rows = db.prepare(`
    SELECT player_key, player_label, win, remake, duration_sec, kills, deaths, assists,
           champion_name, duo_with
    FROM matches
    WHERE queue_id = ? AND ended_at >= ? AND ended_at < ?
    ORDER BY player_key, ended_at ASC
  `).all(config.queueId, startMs, endMs);

  let games = 0;
  let seconds = 0;
  let pire = null;
  const parJoueur = new Map();
  // Paires de joueurs, comptees une seule fois : la meme partie apparait sous
  // chacun des deux, d'ou une cle triee et un ensemble d'identifiants de partie.
  const duos = new Map();

  for (const row of rows) {
    if (row.remake) continue; // un remake n'a pas compte au classement
    games++;
    seconds += row.duration_sec ?? 0;

    const stats = parJoueur.get(row.player_key) ?? {
      label: row.player_label,
      wins: 0,
      losses: 0,
      // Series les plus longues de la journee, et non series en cours.
      bestWin: 0,
      bestLoss: 0,
      currentWin: 0,
      currentLoss: 0,
      games: 0,
      kills: 0,
      deaths: 0,
      assists: 0,
    };
    for (const partenaire of (row.duo_with ?? '').split(',').filter(Boolean)) {
      const paire = [row.player_key, partenaire].sort().join(' + ');
      const vue = duos.get(paire) ?? { paire, parties: 0, victoires: 0 };
      vue.parties++;
      if (row.win) vue.victoires++;
      duos.set(paire, vue);
    }

    stats.games++;
    stats.kills += row.kills ?? 0;
    stats.deaths += row.deaths ?? 0;
    stats.assists += row.assists ?? 0;

    // Pire partie de la journee, au KDA. Les morts departagent les ex aequo :
    // deux parties a 0 de KDA ne se valent pas si l'une compte 12 morts.
    //
    // Un 0/0/0 est ecarte : ce n'est pas une mauvaise partie, c'est une partie
    // non jouee — deconnexion, ou remake que Riot n'a pas marque. Sans la
    // moindre mort, son KDA de zero coifferait pourtant un vrai 2/14/3. C'est
    // bien l'absence totale de participation qui disqualifie, pas le KDA nul :
    // un 0/9/0 reste eligible, c'est meme precisement l'objet du classement.
    const participation = (row.kills ?? 0) + (row.deaths ?? 0) + (row.assists ?? 0);
    if (Number.isFinite(row.deaths) && participation > 0) {
      const kda = ((row.kills ?? 0) + (row.assists ?? 0)) / Math.max(1, row.deaths);
      if (!pire || kda < pire.kda || (kda === pire.kda && row.deaths > pire.deaths)) {
        pire = {
          key: row.player_key,
          label: row.player_label,
          championName: row.champion_name,
          kills: row.kills ?? 0,
          deaths: row.deaths,
          assists: row.assists ?? 0,
          win: Boolean(row.win),
          kda,
        };
      }
    }
    if (row.win) {
      stats.wins++;
      stats.currentWin++;
      stats.currentLoss = 0;
      stats.bestWin = Math.max(stats.bestWin, stats.currentWin);
    } else {
      stats.losses++;
      stats.currentLoss++;
      stats.currentWin = 0;
      stats.bestLoss = Math.max(stats.bestLoss, stats.currentLoss);
    }
    parJoueur.set(row.player_key, stats);
  }

  const meilleure = (champ) =>
    [...parJoueur.entries()]
      .map(([key, s]) => ({ key, label: s.label, longueur: s[champ] }))
      .filter((s) => s.longueur >= 2)
      .sort((a, b) => b.longueur - a.longueur)[0] ?? null;

  const liste = [...parJoueur.entries()].map(([key, s]) => ({
    key,
    label: s.label,
    games: s.games,
    kills: s.kills,
    deaths: s.deaths,
    assists: s.assists,
    // Une mort de moins ne doit pas valoir un KDA infini : sans mort, on
    // compte comme s'il y en avait eu une, convention usuelle du "KDA parfait".
    kda: (s.kills + s.assists) / Math.max(1, s.deaths),
  }));
  const top = (compare) => (liste.length ? liste.reduce(compare) : null);

  return {
    games,
    seconds,
    joueurs: parJoueur.size,
    meilleureSerieVictoires: meilleure('bestWin'),
    meilleureSerieDefaites: meilleure('bestLoss'),
    plusDeParties: top((a, b) => (b.games > a.games ? b : a)),
    meilleurKda: top((a, b) => (b.kda > a.kda ? b : a)),
    plusDeMorts: top((a, b) => (b.deaths > a.deaths ? b : a)),
    pirePartie: pire,
    // Chaque partie en duo est comptee deux fois, une par joueur : on divise.
    duos: [...duos.values()]
      .map((d) => ({ ...d, parties: Math.round(d.parties / 2), victoires: Math.round(d.victoires / 2) }))
      .filter((d) => d.parties > 0)
      .sort((a, b) => b.parties - a.parties),
  };
}

/**
 * Position sur l'échelle juste avant un instant donné, pour calculer un delta
 * LP sur une période arbitraire (ex. : delta depuis le dernier mercredi).
 *
 * Priorité aux parties archivées (ladder_after est précis et directement
 * observé), repli sur les relevés de trajectoire si aucune partie n'existe.
 * @returns {number|null} points d'échelle, ou null si aucun relevé trouvé.
 */
export async function getRankBefore(playerKey, beforeMs) {
  const db = await openDatabase();
  const fromMatch = db.prepare(`
    SELECT ladder_after AS ladder FROM matches
    WHERE player_key = ? AND queue_id = ? AND ended_at < ? AND ladder_after IS NOT NULL
    ORDER BY ended_at DESC LIMIT 1
  `).get(playerKey, config.queueId, beforeMs);
  if (fromMatch) return fromMatch.ladder;

  const fromSample = db.prepare(`
    SELECT ladder FROM rank_samples
    WHERE player_key = ? AND queue_id = ? AND sampled_at < ? AND source = 'auto'
    ORDER BY sampled_at DESC LIMIT 1
  `).get(playerKey, config.queueId, beforeMs);
  return fromSample?.ladder ?? null;
}

/** Associe un joueur suivi a un membre Discord. Remplace une liaison existante. */
export async function setPlayerLink(playerKey, discordId, linkedBy = null) {
  const db = await openDatabase();
  db.prepare(`
    INSERT INTO player_links (player_key, discord_id, linked_by, linked_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT (player_key) DO UPDATE SET
      -- Un autre membre ne garde pas la photo du précédent.
      avatar_hash = CASE WHEN discord_id = excluded.discord_id THEN avatar_hash END,
      avatar = CASE WHEN discord_id = excluded.discord_id THEN avatar END,
      discord_id = excluded.discord_id,
      linked_by = excluded.linked_by,
      linked_at = excluded.linked_at
  `).run(playerKey, discordId, linkedBy, Date.now());
}

/** @returns {Promise<boolean>} true si une liaison existait. */
export async function removePlayerLink(playerKey) {
  const db = await openDatabase();
  return Number(db.prepare('DELETE FROM player_links WHERE player_key = ?').run(playerKey).changes) > 0;
}

/** @returns {Promise<Map<string,string>>} cle joueur -> identifiant Discord. */
export async function getPlayerLinks() {
  const db = await openDatabase();
  return new Map(
    db.prepare('SELECT player_key, discord_id FROM player_links').all().map((r) => [r.player_key, r.discord_id]),
  );
}

/** @returns {Promise<{key: string, discordId: string, hash: string|null}[]>} liaisons et photo déjà relevée. */
export async function listPlayerAvatars() {
  const db = await openDatabase();
  return db.prepare('SELECT player_key AS key, discord_id AS discordId, avatar_hash AS hash FROM player_links').all();
}

/** Sans effet si la liaison a changé pendant le téléchargement. */
export async function setPlayerAvatar(playerKey, discordId, hash, image) {
  const db = await openDatabase();
  db.prepare('UPDATE player_links SET avatar_hash = ?, avatar = ? WHERE player_key = ? AND discord_id = ?')
    .run(hash, image, playerKey, discordId);
}

/** Garde une réponse de l'IA, en attente de votes. */
export async function recordAiReply({ messageId, authorId, system, prompt, answer, model }) {
  const db = await openDatabase();
  db.prepare(`
    INSERT OR IGNORE INTO ai_replies (message_id, created_at, author_id, system, prompt, answer, model)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(messageId, Date.now(), authorId, system, prompt, answer, model);
}

/** Met à jour les votes d'une réponse de l'IA ; sans effet sur un autre message. */
export async function setAiRating(messageId, up, down) {
  const db = await openDatabase();
  db.prepare('UPDATE ai_replies SET up = ?, down = ? WHERE message_id = ?').run(up, down, messageId);
}

/** Dernière partie archivée parmi ces joueurs, toutes files confondues. */
export async function getLastMatch(playerKeys) {
  if (!playerKeys.length) return null;
  const db = await openDatabase();
  const marks = playerKeys.map(() => '?').join(',');
  return db.prepare(`SELECT * FROM matches WHERE player_key IN (${marks}) ORDER BY ended_at DESC LIMIT 1`).get(...playerKeys) ?? null;
}

export function closeHistory() {
  if (database) database.close();
  database = null;
  databasePath = null;
}
