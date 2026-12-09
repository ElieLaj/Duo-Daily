import { readFileSync } from 'node:fs';
import path from 'node:path';

import { ROOT, config } from './config.js';

const PERSONA_PATH = path.join(ROOT, 'persona.md');

// Relue a chaque question : modifier persona.md prend effet sans redemarrer.
function persona() {
  try {
    return readFileSync(PERSONA_PATH, 'utf8');
  } catch {
    return 'Tu es Bot Elo, un bot Discord qui suit les parties classées League of Legends. Réponds en français, brièvement.';
  }
}

/** Pose une question au modèle Ollama et renvoie sa réponse texte. */
export async function askAi(question, author) {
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
        { role: 'user', content: `${author} : ${question}` },
      ],
    }),
    // Modèle sur CPU : le premier chargement peut prendre une bonne minute.
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) throw new Error(`Ollama a répondu ${res.status}`);
  const data = await res.json();
  return data.message?.content?.trim() || '…';
}
