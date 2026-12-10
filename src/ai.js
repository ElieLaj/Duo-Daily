import { readFileSync } from 'node:fs';
import path from 'node:path';

import { ROOT, config } from './config.js';
import { QUEUE_LABEL } from './embeds.js';
import { getLastMatch, getPlayerLinks } from './history.js';
import { lpToNextTier, rankLabel } from './rank.js';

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
  // Calcul fait ici : le modèle se trompe sur les LP à travers les divisions.
  const next = lpToNextTier({ tier: m.tier_after, rank: m.rank_after, leaguePoints: m.league_points_after });
  const manque = next ? ` (à ${next.lp} LP de ${next.tier})` : '';
  const note = Number.isFinite(m.mvp_score) ? `, note ${m.mvp_score.toFixed(1)}/10` : '';
  return (
    `${m.player_label} : ${m.champion_name}, ${issue} en ${QUEUE_LABEL[m.queue_type] ?? 'classée'}, ` +
    `${m.kills}/${m.deaths}/${m.assists}, ${m.cs} cs en ${Math.round(m.duration_sec / 60)} min${lp}${rang}${manque}${note}, ${ago(m.ended_at)}`
  );
}

/** Texte lisible d'un message Discord, annonces en encarts comprises. */
export function messageText(msg) {
  return [
    msg.cleanContent,
    // L'en-tête (author) porte le nom du joueur dans les annonces de parties.
    ...msg.embeds.flatMap((e) => [e.author?.name, e.title, e.description, ...e.fields.map((f) => `${f.name} : ${f.value}`)]),
  ]
    .filter(Boolean)
    .join('\n')
    // Emojis du serveur (icônes de champions, de rangs) et mise en forme
    // Markdown : du bruit dans lequel le modèle perdait les vraies stats.
    .replace(/<a?:\w+:\d+>/g, '')
    .replace(/^#+ /gm, '')
    .replace(/[*`]/g, '')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    // Une ligne sans lettre ni chiffre n'était faite que d'emojis.
    .filter((line) => /[\p{L}\d]/u.test(line))
    .join('\n')
    .slice(0, 1500);
}

/**
 * Prépare la question d'un message qui ping le bot : auteur, texte, et
 * contexte (conversation récente, message auquel il répond, dernières parties
 * des comptes liés de l'auteur et de la personne visée). question vide = rien
 * à répondre.
 */
export async function promptFor(message, botId) {
  const author = message.member?.displayName ?? message.author.username;
  const context = [];
  const nameOf = (msg) => (msg.author.id === botId ? 'toi' : msg.member?.displayName ?? msg.author.username);

  const ref = message.reference ? await message.fetchReference().catch(() => null) : null;

  // Derniers messages du salon (15 min) : un ping se comprend souvent grâce à
  // ce qui vient d'être dit juste avant.
  const before = await message.channel.messages.fetch({ before: message.id, limit: 8 }).catch(() => null);
  const recent = [...(before?.values() ?? [])]
    .filter((m) => m.id !== ref?.id && message.createdTimestamp - m.createdTimestamp < 15 * 60_000)
    .reverse()
    .map((m) => [nameOf(m), messageText(m).slice(0, 400)])
    .filter(([, text]) => text)
    .map(([name, text]) => `${name} : ${text}`);
  if (recent.length) context.push(`Conversation récente dans le salon :\n${recent.join('\n')}`);

  const refText = ref ? messageText(ref) : '';
  const refName = ref?.member?.displayName ?? ref?.author.username;
  if (refText) context.push(`En réponse au message de ${nameOf(ref)} : « ${refText} »`);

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
 * Pose une question au modèle Ollama.
 * `context` : lignes de contexte (message répondu, dernière partie…).
 * Renvoie la réponse avec l'échange complet, gardé pour les votes 👍/👎.
 */
export async function askAi(question, author, context = []) {
  // Le contexte va dans les consignes système, après la personnalité (dont le
  // préfixe reste en cache) : placé dans le message de l'utilisateur, le
  // modèle le prenait pour la question et répondait à côté.
  const system = context.length
    ? `${persona()}\n\n## Contexte (faits exacts)\n\n${context.join('\n\n')}\n\nRéagis au dernier message de ${author} en tenant compte de ce contexte.`
    : persona();
  const prompt = `${author} : ${question}`;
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
      // Tout le modèle sur la carte graphique. Réparti entre carte et
      // processeur (choix par défaut d'Ollama pour le 12B sur la RX 580), il
      // produisait du charabia dès ~850 tokens de prompt, puis une erreur 500
      // « token repeat limit reached ». Même vitesse dans les deux cas.
      options: { num_gpu: 99 },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: prompt },
      ],
    }),
    // Le premier chargement du modèle peut prendre une bonne minute.
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) throw new Error(`Ollama a répondu ${res.status} : ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  return { answer: data.message?.content?.trim() || '…', system, prompt, model: config.ollamaModel };
}
