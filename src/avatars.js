import { listPlayerAvatars, setPlayerAvatar } from './history.js';
import { log } from './logger.js';

/**
 * Range dans la base la photo Discord des joueurs liés, pour le site.
 *
 * L'image est copiée plutôt que son adresse : celle de Discord contient
 * l'identifiant du membre, que le site ne publie pas.
 */
export async function refreshAvatars(client) {
  for (const { key, discordId, hash } of await listPlayerAvatars()) {
    try {
      const user = await client.users.fetch(discordId, { force: true });
      if (user.avatar === hash) continue;
      // Sans photo choisie, Discord fournit son logo : le champion parle mieux.
      const url = user.avatarURL({ extension: 'webp', size: 256, forceStatic: true });
      let image = null;
      if (url) {
        const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
        if (!res.ok || res.headers.get('content-type') !== 'image/webp') {
          throw new Error(`réponse inattendue du CDN (HTTP ${res.status})`);
        }
        image = Buffer.from(await res.arrayBuffer());
      }
      await setPlayerAvatar(key, discordId, user.avatar, image);
    } catch (err) {
      // La photo déjà rangée reste en place jusqu'au prochain passage.
      log(`Photo Discord de ${key} non relevée :`, err.message);
    }
  }
}
