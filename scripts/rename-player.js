/**
 * Transfere tout l'historique d'un joueur qui a change de Riot ID.
 *
 *   node scripts/rename-player.js "Ancien#TAG" "Nouveau#TAG"
 *
 * A lancer depuis la racine du projet, BOT ARRETE : il garde PLAYERS en memoire
 * et recreerait l'ancien joueur. Met a jour SQLite, snapshots.json et PLAYERS
 * dans .env, apres une sauvegarde dans data/. Relancable sans danger.
 */
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const DB = 'data/history.sqlite';
const STORE = 'data/snapshots.json';
const norm = (id) => id?.trim().replace(/\s*#\s*/, '#');
const [from, to] = process.argv.slice(2).map(norm);

if (![from, to].every((id) => /^[^#,]+#[^#,]+$/.test(id ?? '')) || from === to) {
  console.error('Usage : node scripts/rename-player.js "Ancien#TAG" "Nouveau#TAG"');
  process.exit(1);
}

// Tout est lu avant la premiere ecriture : un fichier absent ou illisible
// arrete le script sans rien avoir modifie.
const store = JSON.parse(fs.readFileSync(STORE, 'utf8'));
const env = fs.readFileSync('.env', 'utf8');
if (!fs.existsSync(DB)) throw new Error(`${DB} introuvable`);

const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
const db = new DatabaseSync(DB);
db.exec('PRAGMA busy_timeout = 5000');
db.prepare('VACUUM INTO ?').run(`${DB}.${stamp}.bak`);
fs.copyFileSync(STORE, `${STORE}.${stamp}.bak`);

const label = to.replace('#', ' #');
const counts = {};
db.exec('BEGIN IMMEDIATE');
try {
  const run = (name, sql, ...args) => { counts[name] = Number(db.prepare(sql).run(...args).changes); };
  // OR REPLACE : si une partie existe sous les deux noms, l'ancienne ligne porte
  // les LP reellement mesures, c'est elle qu'on garde.
  run('parties', 'UPDATE OR REPLACE matches SET player_key = ?, player_label = ? WHERE player_key = ?', to, label, from);
  run('releves de rang', 'UPDATE rank_samples SET player_key = ?, player_label = ? WHERE player_key = ?', to, label, from);
  run('liaison Discord', 'UPDATE OR REPLACE player_links SET player_key = ? WHERE player_key = ?', to, from);
  run('duos', `
    UPDATE matches SET duo_with = trim(replace(',' || duo_with || ',', ',' || ? || ',', ',' || ? || ','), ',')
    WHERE instr(',' || duo_with || ',', ',' || ? || ',') > 0
  `, from, to, from);
  db.exec('COMMIT');
} catch (err) {
  db.exec('ROLLBACK');
  throw err;
}
db.close();

// Si PLAYERS a deja ete change a la main, le bot a recree le joueur a zero.
// players : la reference du dernier resume publie prime sur celle posee a l'ajout.
// live : les champs recents priment, mais serie et curseurs manquants sont herites.
const { players, live = {} } = store;
if (players[from]) {
  const dejaPublie = players[to] && players[to].takenAt <= store.lastReportAt;
  if (!dejaPublie) players[to] = players[from];
  delete players[from];
  counts['snapshots.players'] = 1;
}
if (live[from]) {
  live[to] = { ...live[from], ...live[to] };
  delete live[from];
  counts['snapshots.live'] = 1;
}
fs.writeFileSync(`${STORE}.tmp`, JSON.stringify(store, null, 2));
fs.renameSync(`${STORE}.tmp`, STORE);

const newEnv = env.replace(/^(PLAYERS=)(["']?)(.*?)\2[ \t]*$/m, (_, name, quote, list) => {
  const players = list.split(',').map((p) => (norm(p) === from ? to : p.trim()));
  return `${name}${quote}${[...new Set(players)].join(',')}${quote}`;
});
if (newEnv !== env) fs.writeFileSync('.env', newEnv);
counts['.env'] = Number(newEnv !== env);

console.log(`${from} -> ${to}`, counts);
if (!newEnv.includes(to)) console.warn(`Attention : ${to} absent de PLAYERS dans .env, a ajouter a la main.`);
