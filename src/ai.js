import { readFileSync } from 'node:fs';
import path from 'node:path';

import { ROOT, config } from './config.js';
import { QUEUE_LABEL } from './embeds.js';
import { getLastMatch, getPlayerLinks } from './history.js';
import { rankLabel } from './rank.js';

const PERSONA_PATH = path.join(ROOT, 'persona.md');

// Relue a chaque question : modifier persona.md prend effet sans redemarrer.
function persona() {
  try {
    return readFileSync(PERSONA_PATH, 'utf8');
  } catch {
    return 'Tu es Bot Elo, un bot Discord qui suit les parties classées League of Legends. Réponds en français, brièvement.';
  }
}

function ago(ms) {
  const minutes = Math.round((Date.now() - ms) / 60_000);
  if (minutes < 60) return `il y a ${minutes} min`;
  if (minutes < 48 * 60) return `il y a ${Math.round(minutes / 60)} h`;
  return `il y a ${Math.round(minutes / 1440)} jours`;
}

/**
 * Dernière partie des comptes liés (/link) à ce membre Discord, en une ligne
 * lisible par le modèle. null si le membre n'est lié à aucun joueur suivi.
 */
export async function lastGameLine(discordId) {
  const links = await getPlayerLinks();
  const keys = [...links].filter(([, id]) => id === discordId).map(([key]) => key);
  const m = await getLastMatch(keys);
  if (!m) return null;
  const issue = m.remake ? 'remake' : m.win ? 'victoire' : 'défaite';
  const lp = m.lp_delta_games === 1 && Number.isFinite(m.lp_delta) ? `, ${m.lp_delta > 0 ? '+' : ''}${m.lp_delta} LP` : '';
  const rang = m.tier_after ? `, maintenant ${rankLabel({ tier: m.tier_after, rank: m.rank_after })} ${m.league_points_after} LP` : '';
  const note = Number.isFinite(m.mvp_score) ? `, note ${m.mvp_score.toFixed(1)}/10` : '';
  return (
    `${m.player_label} : ${m.champion_name}, ${issue} en ${QUEUE_LABEL[m.queue_type] ?? 'classée'}, ` +
    `${m.kills}/${m.deaths}/${m.assists}, ${m.cs} cs en ${Math.round(m.duration_sec / 60)} min${lp}${rang}${note}, ${ago(m.ended_at)}`
  );
}

/** Texte lisible d'un message Discord, annonces en encarts comprises. */
function messageText(msg) {
  return [
    msg.cleanContent,
    // L'en-tête (author) porte le nom du joueur dans les annonces de parties.
    ...msg.embeds.flatMap((e) => [e.author?.name, e.title, e.description, ...e.fields.map((f) => `${f.name} : ${f.value}`)]),
  ]
    .filter(Boolean)
    .join('\n')
    .replace(/<a?:(\w+):\d+>/g, ':$1:')
    .slice(0, 1500);
}

/**
 * Prépare la question d'un message qui ping le bot : auteur, texte, et
 * contexte (message auquel il répond, dernières parties des comptes liés de
 * l'auteur et de la personne visée). question vide = rien à répondre.
 */
export async function promptFor(message, botId) {
  const author = message.member?.displayName ?? message.author.username;
  const context = [];

  const ref = message.reference ? await message.fetchReference().catch(() => null) : null;
  const refText = ref ? messageText(ref) : '';
  const refName = ref?.member?.displayName ?? ref?.author.username;
  if (refText) context.push(`En réponse au message de ${ref.author.id === botId ? 'toi' : refName} : « ${refText} »`);

  const own = await lastGameLine(message.author.id).catch(() => null);
  if (own) context.push(`Dernière game de ${author} : ${own}`);
  if (ref && !ref.author.bot && ref.author.id !== message.author.id) {
    const theirs = await lastGameLine(ref.author.id).catch(() => null);
    if (theirs) context.push(`Dernière game de ${refName} : ${theirs}`);
  }

  // Un simple ping en réponse à un message suffit à faire réagir le bot.
  const question = message.content.replace(/<@!?\d+>/g, '').trim() || (refText ? '(te ping sur ce message)' : '');
  return { author, question, context };
}

/**
 * Pose une question au modèle Ollama et renvoie sa réponse texte.
 * `context` : lignes de contexte (message répondu, dernière partie…).
 */
export async function askAi(question, author, context = []) {
  const prefix = context.map((line) => `[${line}]\n`).join('');
  const res = await fetch(`${config.ollamaUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: config.ollamaModel,
      stream: false,
      think: false,
      // Garde le modèle en mémoire : sinon Ollama le décharge après 5 min, et
      // la question suivante paie ~40 s de rechargement et de relecture de la
      // personnalité (le préfixe identique reste en cache tant qu'il est chargé).
      keep_alive: -1,
      messages: [
        { role: 'system', content: persona() },
        { role: 'user', content: `${prefix}${author} : ${question}` },
      ],
    }),
    // Le premier chargement du modèle peut prendre une bonne minute.
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) throw new Error(`Ollama a répondu ${res.status}`);
  const data = await res.json();
  return data.message?.content?.trim() || '…';
}
