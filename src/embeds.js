import { EmbedBuilder } from 'discord.js';
import { config } from './config.js';
import { emblemUrl, ladderPoints, rankLabel, tierColor } from './rank.js';
import { rankEmoji } from './emojis.js';
import { dailyLink, opggUrl } from './links.js';
import { formatDateFr, formatDateTimeFr } from './time.js';
import {
  GIF_STREAK_MIN,
  WIN_STREAK_GIF_MIN,
  defeatImageFor,
  randomDefeatGif,
  randomWinStreakGif,
} from './gifs.js';

const COLOR = { error: 0xb91c1c, win: 0x22c55e, loss: 0xef4444, neutral: 0x94a3b8, promotion: 0xf59e0b };

// Discord ne colore le texte que dans un bloc ```ansi — au prix du cadre gris
// du bloc de code. Le style "clean" s'en passe et fait porter la couleur par la
// barre laterale de l'encart plus une pastille.
const ANSI = {
  reset: '[0m',
  green: '[1;32m',
  red: '[1;31m',
  grey: '[2;37m',
  bold: '[1;37m',
};

export const QUEUE_LABEL = {
  RANKED_SOLO_5x5: 'Classée Solo/Duo',
  RANKED_FLEX_SR: 'Classée Flexible',
  RANKED_PREMADE_5x5: 'Classée 5v5',
};

/** "+39 LP" / "−27 LP" / "± 0 LP" / "première mesure" */
function deltaText(delta) {
  if (delta === undefined) return 'variation non mesurée';
  if (delta === null) return 'première mesure';
  if (delta === 0) return '± 0 LP';
  return `${delta > 0 ? '+' : '−'}${Math.abs(delta)} LP`;
}

// Ligne vide : Discord colle les champs a la description, un espace insecable
// seul sur sa ligne est le seul moyen d'aerer les deux blocs.
const SPACER = '\n​';

/** "Diamant II — 14 LP", ou juste "Non classé" si le joueur n'a pas de rang. */
function headline(lp, rank, emoji = '') {
  if (!rank) return lp;
  return `${emoji ? emoji + ' ' : ''}${rank} — ${lp}`;
}

// Pas d'emoji ici : un emoji custom ne s'affiche pas dans un bloc de code.
function describeAnsi(lp, delta, rank) {
  // Comme en style "clean" : sans variation mesurée, on n'écrit rien.
  const variation =
    delta === undefined
      ? ''
      : `  ${delta === null || delta === 0 ? ANSI.grey : delta > 0 ? ANSI.green : ANSI.red}(${deltaText(delta)})${ANSI.reset}`;
  return '```ansi\n' + `${ANSI.bold}${headline(lp, rank)}${ANSI.reset}${variation}` + '\n```' + SPACER;
}

/**
 * Ligne discrète du pic, en sous-texte Discord (`-#`) : petit et grisé, pour
 * qu'il reste secondaire face au rang courant.
 *
 * N'est rendue que si le pic dépasse la position actuelle — sinon elle
 * répéterait le rang affiché juste au-dessus.
 */
/**
 * Note moyenne, en sous-texte sous la variation de LP.
 *
 * Absente tant qu'aucune partie de la periode n'est notee : les parties
 * archivees avant la colonne mvp_score n'en ont pas, et une ligne vide
 * vaudrait moins que pas de ligne.
 */
function mvpLine(player) {
  const mvp = player.mvp;
  if (!mvp?.parties) return '';
  const partiesTxt = `${mvp.parties} partie${mvp.parties > 1 ? 's' : ''}`;
  return `
-# ⭐ Note moyenne : ${mvp.moyenne.toFixed(1)}/10 sur ${partiesTxt}`;
}

/** Note d'une partie, qu'elle vienne de l'archive ou d'un relevé en direct. */
function noteDe(match) {
  const score = Number.isFinite(match.mvpScore) ? match.mvpScore : match.mvp?.score;
  return Number.isFinite(score) ? score : null;
}

/** Moyenne des notes d'une liste de parties, remakes exclus. */
export function mvpMoyenne(matches) {
  const notes = (matches ?? []).filter((m) => !m.remake).map(noteDe).filter((n) => n !== null);
  if (!notes.length) return null;
  return { moyenne: notes.reduce((s, n) => s + n, 0) / notes.length, parties: notes.length };
}

function peakLine(player) {
  const peak = player.peak;
  if (!peak) return '';
  const actuel = ladderPoints(player.entry);
  if (Number.isFinite(actuel) && peak.ladder <= actuel) return '';

  const emoji = rankEmoji(peak.entry);
  const rang = `${emoji ? emoji + ' ' : ''}${rankLabel(peak.entry)} ${peak.entry.leaguePoints ?? 0} LP`;
  return `\n-# Pic : ${rang}`;
}

function describeClean(lp, delta, rank, emoji, note, peak = '') {
  const titre = `## ${headline(lp, rank, emoji)}`;

  // Variation non mesurée (journée archivée sans relevé) : la ligne est
  // simplement omise. L'annoncer n'apporte rien et alourdit l'encart.
  if (delta === undefined) return `${titre}${peak}${SPACER}`;

  const pastille = delta === null || delta === 0 ? '⚪' : delta > 0 ? '🟢' : '🔴';
  // "##" met le rang et les LP en gros ; la pastille porte la couleur du delta,
  // que la barre laterale ne peut plus indiquer puisqu'elle affiche le tier.
  // `note` precise sur quelle fenetre ce delta a ete mesure, quand elle differe
  // de la periode decrite par les champs en dessous.
  const ligne = `${pastille} **${deltaText(delta)}**` + (note ? `  ·  ${note}` : '');
  return `${titre}\n${ligne}${peak}${SPACER}`;
}

/**
 * @param {object} [options]
 * @param {{total:number,wins:number,losses:number,truncated?:boolean}} [options.stats]
 *   comptage à afficher, si différent de la fenêtre de comparaison.
 * @param {string} [options.deltaNote] précision accolée au delta de LP.
 *
 * Les deux servent au détail d'un joueur : les champs y décrivent la journée
 * (cohérents avec la liste des parties affichée juste en dessous), tandis que
 * le delta de LP porte sa propre fenêtre, qui est différente.
 */
function playerEmbed(player, url, options = {}) {
  // `withTrajectory:false` pour le détail d'un joueur, qui place lui-même la
  // courbe après la liste des parties dont elle est la synthèse.
  const { stats, deltaNote, gamesLabel = 'Nombre de games', withTrajectory = true } = options;
  if (player.error) {
    return new EmbedBuilder()
      .setColor(COLOR.error)
      .setAuthor({ name: player.label, url })
      .setDescription(`⚠️ ${player.error}`);
  }

  // Joueur sans classement : tout ce qui suit se rapporte à une position sur
  // l'échelle, qu'il n'a pas. Afficher « première mesure » serait faux — il a
  // bien été mesuré — et les compteurs de la file classée sont vides. On s'en
  // tient donc au pseudo et au constat.
  if (!player.entry && !player.rankUnknown) {
    return new EmbedBuilder()
      .setColor(tierColor(null))
      .setAuthor({ name: player.label, iconURL: player.iconUrl ?? undefined, url })
      .setDescription('## Non classé');
  }

  const lp = player.entry
    ? `${player.entry.leaguePoints} LP`
    : player.rankUnknown
      ? 'Rang non archivé'
      : 'Non classé';
  const rank = player.entry ? rankLabel(player.entry) : null;

  const embed = new EmbedBuilder()
    // Barre laterale = couleur du tier. La couleur du delta de LP est portee
    // par la pastille, pas par la barre.
    .setColor(tierColor(player.entry))
    // Le pseudo renvoie vers le profil op.gg quand l'URL est fournie.
    .setAuthor({ name: player.label, iconURL: player.iconUrl ?? undefined, url })
    .setDescription(
      config.lpStyle === 'ansi'
        ? describeAnsi(lp, player.delta, rank)
        : describeClean(lp, player.delta, rank, rankEmoji(player.entry), deltaNote, peakLine(player) + mvpLine(player)),
    );

  // EMBLEM_STYLE=none par defaut : l'embleme de rang alourdit l'encart sans
  // rien apporter, le nom du rang et la couleur de la barre suffisent.
  const emblem = config.emblemStyle === 'none' ? null : emblemUrl(player.entry);
  if (emblem) {
    if (config.emblemStyle === 'image') embed.setImage(emblem);
    else embed.setThumbnail(emblem);
  }

  const { total, wins, losses, truncated } = stats ?? player.games;
  const fields = [
    {
      name: gamesLabel,
      value: `${total} ${total > 1 ? 'parties' : 'partie'}${truncated ? '+' : ''}`,
      inline: true,
    },
  ];

  // Totaux cumulés de la saison, tels que Riot les tient pour la file suivie.
  const saisonV = player.entry?.wins;
  const saisonD = player.entry?.losses;
  if (Number.isFinite(saisonV) && Number.isFinite(saisonD)) {
    const jouees = saisonV + saisonD;
    const wr = jouees > 0 ? ` (${Math.round((saisonV / jouees) * 100)} %)` : '';
    fields.push({ name: 'Saison', value: `${saisonV} V — ${saisonD} D${wr}`, inline: true });
  }

  // Le winrate est fondu dans le bilan : Discord n'aligne que trois champs par
  // rangée, un quatrième partirait seul à la ligne.
  const wr = total > 0 ? ` (${Math.round((wins / total) * 100)} %)` : '';
  fields.push({ name: 'Bilan', value: `${wins} V — ${losses} D${wr}`, inline: true });

  // Trajectoire du jour, en bas de l'encart : elle raconte le chemin, là où le
  // delta ne donne que le point d'arrivée.
  const trajectoire = withTrajectory ? trajectoryLine(player.samples) : '';
  if (trajectoire) fields.push({ name: 'Trajectoire', value: trajectoire, inline: false });

  embed.addFields(fields);
  return embed;
}

/** "12/3/8 (6.7)", ou "Remake" si la partie n'a pas compté. */
function kdaText(match) {
  if (match.remake) return 'Remake';
  const ratio = match.deaths === 0 ? 'Parfait' : ((match.kills + match.assists) / match.deaths).toFixed(1);
  return `${match.kills}/${match.deaths}/${match.assists} (${ratio})`;
}

/** "189 CS (7.2/min)" — le rythme est omis si la durée est inconnue. */
function farmText(match) {
  if (match.remake || !Number.isFinite(match.cs)) return null;
  const minutes = match.durationSec ? match.durationSec / 60 : 0;
  const perMin = minutes > 0 ? ` (${(match.cs / minutes).toFixed(1)}/min)` : '';
  return `${match.cs} CS${perMin}`;
}

/**
 * Détail d'un joueur : le résumé habituel, plus la liste des parties du jour.
 * Les icônes de champion sont des emojis d'application résolus en amont
 * (`match.emoji`) : un embed ne peut pas afficher d'image au fil du texte.
 */
export function buildPlayerDetailMessage(detail) {
  const url = opggUrl(detail.player.gameName, detail.player.tagLine);

  if (detail.error) {
    return {
      embeds: [
        new EmbedBuilder()
          .setColor(COLOR.error)
          .setAuthor({ name: detail.label, url })
          .setDescription(`⚠️ ${detail.error}`),
      ],
    };
  }

  // Les champs décrivent la journée, comme la liste juste en dessous : afficher
  // ici le comptage de la fenêtre de comparaison donnerait un « 1 V — 0 D »
  // incohérent avec 7 parties listées.
  const jour = detail.matches.reduce(
    (acc, m) => {
      if (m.remake) return acc;
      acc.total++;
      if (m.win) acc.wins++;
      else acc.losses++;
      return acc;
    },
    { total: 0, wins: 0, losses: 0, truncated: detail.truncated },
  );

  const mesure = detail.historical ? detail.measuredGames : detail.games.total;
  const partiesLabel = detail.selectedDate ? `Parties du ${detail.dateLabel}` : 'Parties du jour';
  // Le champ de comptage porte déjà `partiesLabel` : nommer la liste de la même
  // façon donnerait deux champs homonymes dans le même encart.
  const detailLabel = 'Détail des parties';
  const embed = playerEmbed(detail, url, {
    stats: jour,
    gamesLabel: partiesLabel,
    // La courbe est placée plus bas, après le détail des parties.
    withTrajectory: false,
    // Le delta de LP, lui, se rapporte bien à la fenêtre de comparaison : on le
    // dit explicitement plutôt que de laisser croire qu'il couvre la journée.
    deltaNote: detail.historical
      ? mesure > 0
        ? `sur ${mesure} partie${mesure > 1 ? 's' : ''} mesurée${mesure > 1 ? 's' : ''}`
        : null
      : detail.delta === null
        ? null
        : `sur ${mesure} game${mesure > 1 ? 's' : ''} mesurée${mesure > 1 ? 's' : ''} (${detail.games.wins} V — ${detail.games.losses} D)`,
  });

  const lines = detail.matches.map((match) => {
    const pastille = match.remake ? '⚪' : match.win ? '🟢' : '🔴';
    // La variation de LP n'existe que pour les parties observées en direct.
    const lp = Number.isFinite(match.lpDelta) ? ` ${deltaText(match.lpDelta)}` : '';
    const issue = `${pastille} ${issueText(match)}${lp}`;
    const icon = match.emoji ? `${match.emoji} ` : '';
    // 👥 signale une partie jouée avec un autre joueur suivi. Marqueur seul :
    // nommer le partenaire allongerait chaque ligne d'une liste déjà dense.
    const duo = match.duo?.length ? ' 👥' : '';
    const parts = [
      `**${match.champion?.name ?? match.championName}**${duo}`,
      kdaText(match),
      farmText(match),
      issue,
    ];
    return icon + parts.filter(Boolean).join(' — ');
  });

  if (lines.length) {
    if (detail.truncated) lines.push('*Seules les parties les plus récentes sont détaillées.*');

    // Un champ Discord est plafonné à 1024 caractères. Plutôt que de sacrifier
    // des parties, la liste est répartie sur plusieurs champs (25 autorisés).
    const blocs = [];
    let bloc = '';
    for (const line of lines) {
      if (bloc && bloc.length + line.length + 1 > 1000) {
        blocs.push(bloc);
        bloc = '';
      }
      bloc += (bloc ? '\n' : '') + line;
    }
    if (bloc) blocs.push(bloc);

    blocs.forEach((value, index) => {
      // Un nom de champ ne peut pas être vide côté Discord.
      embed.addFields({ name: index === 0 ? `${detailLabel} (${detail.matches.length})` : '(suite)', value });
    });
  } else {
    embed.addFields({
      name: detailLabel,
      value: detail.selectedDate
        ? `*Aucune partie classée archivée le ${detail.dateLabel}.*`
        : '*Aucune partie classée aujourd’hui.*',
    });
  }

  // Moyenne des parties listées juste au-dessus, et non de la fenêtre de
  // comparaison : les deux peuvent différer, et le chiffre doit correspondre à
  // ce que le lecteur vient de parcourir.
  const moyenne = mvpMoyenne(detail.matches);
  if (moyenne) {
    embed.addFields({
      name: 'Note moyenne',
      value: `⭐ **${moyenne.moyenne.toFixed(1)}**/10 *(sur ${moyenne.parties} partie${moyenne.parties > 1 ? 's' : ''} notée${moyenne.parties > 1 ? 's' : ''})*`,
    });
  }

  // La trajectoire vient après le détail des parties : elle en est la
  // synthèse, on la lit une fois les parties parcourues.
  const trajectoire = trajectoryLine(detail.samples);
  if (trajectoire) embed.addFields({ name: 'Trajectoire du jour', value: trajectoire });

  // Pas de champ « Pic » ici : il est déjà rendu en sous-texte sous la
  // variation de LP par playerEmbed, discrètement, comme demandé.
  const daily = config.queueId === 420 && config.players.some(p => p.key === detail.player.key)
    ? dailyLink(detail.at) : null;
  const links = [`[Voir sur op.gg](${url})`];
  if (daily) links.push(`[Journée sur Duo Daily](${daily})`);
  embed.addFields({ name: 'Profil', value: links.join(' · ') });

  const footer = [QUEUE_LABEL[config.queue] ?? config.queue, `résumé du ${detail.dateLabel}`];
  if (detail.previous?.takenAt) {
    footer.push(`comparé au ${formatDateTimeFr(new Date(detail.previous.takenAt), config.timezone)}`);
  }
  embed.setFooter({ text: footer.join(' · ') });

  return { embeds: [embed] };
}

/** Une série de ce nombre de victoires consécutives mérite la flamme. */
const STREAK_MIN = 3;

/**
 * "Victoire", "Victoire 🔥", ou "Victoire 🔥 4 d'affilée" en mode détaillé.
 * @param {boolean} [verbose] la liste compacte des parties du jour reste brève ;
 *   l'annonce d'une partie unique peut se permettre le décompte.
 */
function issueText(match, verbose = false) {
  if (match.remake) return 'Remake';

  if (!match.win) {
    if (!(match.lossStreak >= STREAK_MIN)) return 'Défaite';
    return verbose ? `Défaite 🤡 ${match.lossStreak} d'affilée` : 'Défaite 🤡';
  }
  if (!(match.streak >= STREAK_MIN)) return 'Victoire';
  return verbose ? `Victoire 🔥 ${match.streak} d'affilée` : 'Victoire 🔥';
}

/**
 * Avertissement à la deuxième défaite d'affilée, une avant le 🤡.
 *
 * Déclenché sur l'égalité stricte et non sur `>= 2` : à partir de la
 * troisième, c'est le 🤡 qui prend le relais, et afficher les deux ferait
 * doublon.
 *
 * L'emoji est en Unicode et non en `:warning:` — les raccourcis Discord ne
 * sont pas interprétés dans les messages envoyés par un bot.
 */
function nearClownLine(match) {
  if (match.remake || match.win || match.lossStreak !== STREAK_MIN - 1) return '';
  return "**⚠️ ATTENTION T'AS LOOSE 2 FOIS DE SUITE ! UNE DE PLUS ET TU SERAS  =>🤡**";
}

/**
 * Ligne de record personnel, en sous-texte et sans mention : battre son pic
 * arrive bien plus souvent qu'une montée de rang, ça ne justifie pas de
 * notifier tout le monde.
 */
/**
 * Ligne des coéquipiers suivis, en sous-texte : c'est un contexte de la
 * partie, pas un évènement à mettre en avant.
 */
function duoLine(match, links) {
  if (!match.duo?.length) return '';
  const noms = match.duo.map((d) => nameOf(d.key, d.label, links)).join(', ');
  return `\n-# 👥 ${match.duo.length > 1 ? 'Avec' : 'En duo avec'} ${noms}`;
}

function recordLine(record) {
  if (!record) return '';
  const ancien = `${rankLabel(record.depuis)} ${record.depuis.leaguePoints ?? 0} LP`;
  const depuis = Number.isFinite(record.jours)
    ? ` — ancien record : ${ancien}, il y a ${record.jours} jour${record.jours > 1 ? 's' : ''}`
    : ` — dépasse le pic déclaré : ${ancien}`;
  return `\n-# 🏔️ Nouveau record personnel${depuis}`;
}

/** "32:15" */
function durationText(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const m = Math.floor(seconds / 60);
  return `${m}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

/**
 * Annonce d'une partie qui vient de se terminer (surveillance périodique).
 * `match.emoji` et `match.champion` sont résolus en amont, comme pour /joueur.
 */
/**
 * Désignation d'un joueur dans le contenu d'un message : mention Discord si
 * le compte a été lié via /link, sinon son Riot ID en gras.
 */
function nameOf(key, label, links) {
  const id = links.get(key);
  return id ? `<@${id}>` : `**${label}**`;
}

/** Une ligne par joueur suivi dépassé ou repassé pendant la partie. */
function crossingLines(player, croisements, links) {
  const moi = nameOf(player.key, player.label, links);
  return croisements.map((c) =>
    c.sens === 'devant'
      ? `📈 ${moi} passe devant ${nameOf(c.key, c.label, links)} !`
      : `📉 ${moi} repasse derrière ${nameOf(c.key, c.label, links)} !`,
  );
}

/**
 * Victoire décrochée avec un KDA sous 1 : il a été porté, et ça se dit.
 *
 * Zéro mort rend le KDA infini, donc jamais inférieur à 1 : la division n'est
 * faite que lorsqu'elle a un sens. Un remake ne compte pas non plus — personne
 * n'a été porté dans une partie qui n'a pas eu lieu.
 */
export function carriedLine(match) {
  if (match.remake || !match.win) return false;
  const morts = match.deaths ?? 0;
  if (morts <= 0) return false;
  return ((match.kills ?? 0) + (match.assists ?? 0)) / morts < 1;
}

/** « ⭐ 🏆 MVP (8.4/10) » ou « ⭐ 2ème (8.4/10) » selon le classement dans l'équipe. */
function mvpText({ score, badge, rang }) {
  // L'étoile ouvre la ligne, comme sur la note moyenne du bilan : la note se
  // reconnaît au même symbole partout.
  const noteStr = `${score.toFixed(1)}/10`;
  if (badge === 'MVP') return `⭐ 🏆 **MVP** *(${noteStr})*`;
  if (badge === 'ACE') return `⭐ 💪 **ACE** *(${noteStr})*`;
  const ordinal = rang === 1 ? '1er' : `${rang}ème`;
  return `⭐ **${ordinal}** *(${noteStr})*`;
}

/**
 * Annonce groupée : plusieurs joueurs suivis ont joué ensemble.
 *
 * Une seule ligne par joueur — pseudo, champion, KDA, CS, note — sans pastille
 * victoire/défaite (le résultat est commun à tous, il porte la couleur du titre).
 * Les joueurs sont triés du meilleur score au moins bon.
 *
 * `queue` nomme la file réellement jouée : l'encart sert à toutes les files
 * secondaires, pas seulement à la flexible. La file principale n'y passe
 * jamais — un duo en solo/duo garde ses annonces individuelles.
 */
export function buildGroupMatchMessage({ players, win, queue = config.queue, links = new Map() }) {
  const color = win ? COLOR.win : COLOR.loss;
  const label = win ? '🟢 Victoire de groupe' : '🔴 Défaite de groupe';
  const duration = durationText(players[0]?.match?.durationSec);

  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(`${label}${duration ? ` — ${duration}` : ''}`);

  const lines = [...players]
    .sort((a, b) => {
      const sa = a.match?.mvp?.score ?? -1;
      const sb = b.match?.mvp?.score ?? -1;
      return sb - sa;
    })
    .map(({ player, match }) => {
      if (!match) return null;
      const nom = nameOf(player.key, player.label, links);
      const champ = match.championName ?? '?';
      const kda = kdaText(match);
      const cs = farmText(match);
      const note = match.mvp ? mvpText(match.mvp) : null;
      return [nom, champ, kda, cs, note].filter(Boolean).join(' — ');
    })
    .filter(Boolean);

  embed.setDescription(lines.join('\n'));

  embed.setFooter({ text: QUEUE_LABEL[queue] ?? queue });

  return { embeds: [embed] };
}

/**
 * Les dix champions de la partie, alliés à gauche, rangés par rôle.
 *
 * Décorative : si les emojis manquent — application sans emoji de champion,
 * quota atteint — la ligne disparaît au lieu d'afficher un alignement troué.
 */
function compositionLine(match) {
  const emojis = match.compositionEmojis;
  if (!emojis) return '';
  const camp = (liste) => (liste ?? []).filter(Boolean).join(' ');
  const nous = camp(emojis.allies);
  const eux = camp(emojis.adverses);
  if (!nous || !eux) return '';
  return `
${nous}  ⚔️  ${eux}`;
}

export function buildMatchMessage({
  player,
  match,
  entry,
  delta,
  deltaGames = 1,
  promotion,
  record,
  croisements = [],
  links = new Map(),
  roleIds = [],
  skipped,
}) {
  const url = opggUrl(player.gameName, player.tagLine);
  const issue = issueText(match, true);
  const icon = match.emoji ? `${match.emoji} ` : '';

  // La variation n'est accolée au titre que lorsqu'elle porte sur cette seule
  // partie : sinon le chiffre couvrirait plusieurs parties, et une défaite
  // pourrait s'afficher avec un gain.
  const lpTitre = deltaGames === 1 && Number.isFinite(delta) ? ` (${deltaText(delta)})` : '';

  const embed = new EmbedBuilder()
    .setColor(match.remake ? COLOR.neutral : match.win ? COLOR.win : COLOR.loss)
    .setAuthor({ name: `${player.label} a terminé une partie`, iconURL: player.iconUrl ?? undefined, url })
    .setDescription(
      `## ${icon}${match.champion?.name ?? match.championName} — ${issue}${lpTitre}` +
        compositionLine(match) +
        duoLine(match, links) +
        recordLine(record),
    );

  const fields = [{ name: 'K/D/A', value: kdaText(match), inline: true }];
  const farm = farmText(match);
  if (farm) fields.push({ name: 'Farm', value: farm, inline: true });
  const duration = durationText(match.durationSec);
  if (duration) fields.push({ name: 'Durée', value: duration, inline: true });

  // Le champ est toujours présent : un joueur non classé ou sans référence doit
  // quand même voir où il en est, plutôt qu'une ligne absente sans explication.
  // Les espaces sont normalisés APRÈS assemblage : l'emoji de rang peut être
  // absent, et un trim naïf mangerait le séparateur qui le précède.
  const rang = entry
    ? [rankEmoji(entry), rankLabel(entry), `${entry.leaguePoints} LP`].filter(Boolean).join(' ')
    : 'Non classé';

  let variation;
  if (deltaGames === 0) {
    // Partie plus ancienne d'un lot : la variation appartient à la plus
    // récente, l'attribuer ici serait un chiffre inventé.
    variation = null;
  } else if (delta === null || delta === undefined) {
    variation = '⚪ *première partie observée*';
  } else {
    const pastille = delta === 0 ? '⚪' : delta > 0 ? '🟢' : '🔴';
    // Au-delà d'une partie, on dit explicitement ce que le chiffre recouvre.
    const portee = deltaGames > 1 ? ` *(sur ${deltaGames} parties)*` : '';
    variation = `${pastille} **${deltaText(delta)}**${portee}`;
  }

  fields.push({
    // Sans variation à montrer, intituler le champ « Variation de LP » serait
    // trompeur : il ne porte alors que la position courante.
    name: variation ? 'Variation de LP' : 'Rang actuel',
    value: variation ? `${variation} · ${rang}` : rang,
    inline: false,
  });

  // Sous les LP, comme demandé. Absent des aperçus et des remakes, qui
  // n'embarquent pas de note : un champ vide vaut moins que pas de champ.
  if (match.mvp) fields.push({ name: 'Score', value: mvpText(match.mvp), inline: false });

  embed.addFields(fields);

  if (skipped > 0) {
    embed.setFooter({ text: `${skipped} partie${skipped > 1 ? 's' : ''} plus ancienne${skipped > 1 ? 's' : ''} non annoncée${skipped > 1 ? 's' : ''}` });
  }

  const message = { embeds: [embed] };

  // Le contenu s'affiche AU-DESSUS de l'encart : c'est là que vont les lignes
  // qui doivent sauter aux yeux.
  const entete = [];

  const moi = nameOf(player.key, player.label, links);

  const nargue = nearClownLine(match);
  // Le joueur est interpellé nommément quand son compte est lié : sans ça,
  // « t'as loosé deux fois » ne s'adresse visiblement à personne.
  if (nargue) entete.push(links.has(player.key) ? `${moi} ${nargue}` : nargue);

  // Porté par son équipe. La mention part dans le contenu, donc elle notifie
  // vraiment — c'est tout l'intérêt de la ligne.
  if (carriedLine(match)) entete.push(`${moi} a int mais s'est fait carry`);

  // Série de défaites brisée. `brokeLossStreak` porte la longueur d'avant la
  // victoire, capturée au moment de la remise à zéro.
  if (match.brokeLossStreak >= STREAK_MIN) {
    entete.push(`🎉 ${moi} a triomphé de la looser queue ! *(${match.brokeLossStreak} défaites d'affilée)*`);
  }

  entete.push(...crossingLines(player, croisements, links));

  if (promotion) {
    embed.setColor(COLOR.promotion);
    // La mention DOIT être dans le contenu : une mention placée dans un embed
    // s'affiche mais ne déclenche aucune notification.
    const ping = roleIds.map((id) => `<@&${id}> `).join('');
    entete.push(`${ping}🎉 ${moi} passe **${promotion.vers}** ! *(depuis ${promotion.depuis})*`);
  }

  if (entete.length) {
    message.content = entete.join('\n');
    // Liste blanche explicite : seuls les rôles de promotion et les membres
    // effectivement cités peuvent être mentionnés, jamais @everyone ni un
    // membre dont le pseudo ressemblerait à une mention.
    const cites = [...message.content.matchAll(/<@(\d+)>/g)].map((m) => m[1]);
    message.allowedMentions = { roles: promotion ? roleIds : [], users: [...new Set(cites)], parse: [] };
  }

  return message;
}

// Blocs Unicode du plus bas au plus haut. Rendus dans un bloc de code pour que
// Discord les affiche en chasse fixe : sinon les caractères n'ont pas la même
// largeur et la courbe se déforme.
const SPARK_BLOCKS = '▁▂▃▄▅▆▇█';

/**
 * Courbe compacte d'une série de valeurs.
 *
 * @param {number[]} values du plus ancien au plus récent.
 * @returns {string} vide si moins de deux points — une courbe à un seul point
 *   ne dit rien, autant ne rien afficher.
 */
export function sparkline(values) {
  const points = values.filter(Number.isFinite);
  if (points.length < 2) return '';

  const min = Math.min(...points);
  const max = Math.max(...points);
  // Série plate : tout au même niveau plutôt qu'une division par zéro.
  if (max === min) return SPARK_BLOCKS[3].repeat(points.length);

  return points
    .map((v) => {
      const rang = Math.round(((v - min) / (max - min)) * (SPARK_BLOCKS.length - 1));
      return SPARK_BLOCKS[rang];
    })
    .join('');
}

/**
 * Ligne de trajectoire : la courbe, encadrée par les rangs de début et de fin.
 *
 * Les bornes portent le rang complet et non les LP bruts. Ces derniers
 * repartent à zéro à chaque division : « 0 → 25 LP » décrit aussi bien une
 * montée qu'une descente d'Émeraude IV vers Platine I, alors que l'écart, lui,
 * est calculé sur la position absolue. Afficher les deux ensemble se
 * contredisait.
 */
function trajectoryLine(samples) {
  if (!samples || samples.length < 2) return '';
  const courbe = sparkline(samples.map((s) => s.ladder));
  if (!courbe) return '';

  const borne = (s) => {
    const rang = rankLabel({ tier: s.tier, rank: s.rank });
    return `${rang} ${s.league_points ?? 0} LP`;
  };

  const premier = samples[0];
  const dernier = samples[samples.length - 1];
  const ecart = dernier.ladder - premier.ladder;
  const signe = ecart === 0 ? '±0' : ecart > 0 ? `+${ecart}` : `${ecart}`;
  return `\`${courbe}\`\n-# ${borne(premier)} → ${borne(dernier)} *(${signe} LP)*`;
}

/** "3 h 42" / "48 min" */
function dureeLongue(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const heures = Math.floor(minutes / 60);
  const reste = minutes % 60;
  return reste ? `${heures} h ${String(reste).padStart(2, '0')}` : `${heures} h`;
}

/**
 * Bilan global de la journée, en clôture du résumé.
 *
 * Les compteurs de parties et de temps viennent des parties archivées, donc de
 * ce que le bot a réellement observé : une partie jouée pendant un arrêt du
 * bot n'y figure pas. Le meilleur gain de LP vient en revanche des relevés de
 * classement, qui eux ne dépendent pas de l'archivage.
 */
function summaryEmbed(report) {
  const titre = report?.weekly ? '📊 Bilan de la semaine' : '📊 Bilan de la journée';
  const embed = new EmbedBuilder().setColor(0x5865f2).setTitle(titre);
  const fields = [];

  // Le maximum est recalculé plutôt que pris en tête de liste : dépendre du
  // tri effectué ailleurs serait un couplage invisible, qui donnerait un
  // « mieux placé » faux le jour où l'ordre changerait.
  const classables = report.players.filter((p) => !p.error && Number.isFinite(ladderPoints(p.entry)));
  const meilleur = classables.length
    ? classables.reduce((a, b) => (ladderPoints(b.entry) > ladderPoints(a.entry) ? b : a))
    : null;
  if (meilleur) {
    fields.push({
      name: '👑 Mieux placé',
      value: `**${meilleur.label}** — ${rankEmoji(meilleur.entry)} ${rankLabel(meilleur.entry)} ${meilleur.entry.leaguePoints} LP`.replace(/\s+/g, ' '),
      inline: false,
    });
  }

  const variations = report.players.filter((p) => !p.error && Number.isFinite(p.delta));

  const gains = variations.filter((p) => p.delta > 0);
  if (gains.length) {
    const top = gains.reduce((a, b) => (b.delta > a.delta ? b : a));
    fields.push({ name: '📈 Meilleur gain de LP', value: `**${top.label}** — +${top.delta} LP`, inline: true });
  }

  const pertes = variations.filter((p) => p.delta < 0);
  if (pertes.length) {
    const pire = pertes.reduce((a, b) => (b.delta < a.delta ? b : a));
    fields.push({ name: '📉 Plus grosse perte de LP', value: `**${pire.label}** — ${pire.delta} LP`, inline: true });
  }

  const totals = report.totals;
  if (totals?.meilleureSerieVictoires) {
    const s = totals.meilleureSerieVictoires;
    fields.push({ name: '🔥 Plus longue série', value: `**${s.label}** — ${s.longueur} victoires`, inline: true });
  }
  if (totals?.meilleureSerieDefaites) {
    const s = totals.meilleureSerieDefaites;
    fields.push({ name: '🤡 Pire série', value: `**${s.label}** — ${s.longueur} défaites`, inline: true });
  }

  if (totals?.plusDeParties) {
    const s = totals.plusDeParties;
    fields.push({ name: '🕹️ Plus de parties', value: `**${s.label}** — ${s.games}`, inline: true });
  }
  if (totals?.meilleurKda) {
    const s = totals.meilleurKda;
    fields.push({
      name: '🎯 Meilleur KDA',
      value: `**${s.label}** — ${s.kda.toFixed(1)} *(${s.kills}/${s.deaths}/${s.assists})*`,
      inline: true,
    });
  }
  if (totals?.plusDeMorts) {
    const s = totals.plusDeMorts;
    fields.push({ name: '💀 Plus de morts', value: `**${s.label}** — ${s.deaths}`, inline: true });
  }
  const duo = totals?.duos?.[0];
  if (duo) {
    const wr = duo.parties > 0 ? ` — ${duo.victoires} V / ${duo.parties}` : '';
    fields.push({ name: '👥 Duo le plus actif', value: `**${duo.paire}**${wr}`, inline: true });
  }
  if (totals?.pirePartie) {
    const p = totals.pirePartie;
    fields.push({
      name: '💩 Pire partie',
      value: `**${p.label}** — ${p.championName ?? '?'} ${p.kills}/${p.deaths}/${p.assists} *(${p.win ? 'et gagnée quand même' : 'défaite'})*`,
      inline: true,
    });
  }

  if (totals?.games) {
    fields.push({ name: '🎮 Parties lancées', value: `${totals.games}`, inline: true });
    const duree = dureeLongue(totals.seconds);
    if (duree) fields.push({ name: '⏱️ Temps cumulé sur LoL', value: duree, inline: true });
  }

  // Sans partie archivée, tout ce qui en dépend est absent. Le dire, plutôt
  // que de laisser croire à un encart tronqué.
  if (!totals?.games) {
    fields.push({
      name: '🎮 Parties',
      value: "*Aucune partie observée sur cette période — le détail des parties, des séries et du temps de jeu n'est disponible que pour les journées où le bot tournait.*",
      inline: false,
    });
  }

  if (!fields.length) return null;
  embed.addFields(fields);
  const footerNote = report?.weekly
    ? 'Parties et temps comptés sur ce que le bot a observé cette semaine'
    : 'Parties et temps comptés sur ce que le bot a observé';
  embed.setFooter({ text: footerNote });
  return embed;
}

/**
 * Message de moquerie envoyé à part, à partir de quatre défaites d'affilée.
 *
 * Séparé de l'annonce parce que Discord ne génère l'aperçu d'un lien que
 * depuis le contenu d'un message, jamais depuis un encart — et ce sont des
 * pages Tenor/Klipy, pas des images directes.
 *
 * @returns {object|null} le message à envoyer, ou null si le seuil n'est pas
 *   atteint.
 */
export function buildDefeatGifMessage(player, match, links = new Map()) {
  if (match.remake || match.win || !(match.lossStreak >= GIF_STREAK_MIN)) return null;

  const qui = nameOf(player.key, player.label, links);
  const cites = links.has(player.key) ? [links.get(player.key)] : [];
  const entete = `${qui} ${match.lossStreak} défaites d'affilée…`;
  const mentions = { users: cites, roles: [], parse: [] };

  // Image dédiée à ce joueur : jointe au message, donc affichée sans URL
  // visible et sans dépendre du proxy de Discord.
  const fichier = defeatImageFor(player.key);
  if (fichier) return { content: entete, files: [fichier], allowedMentions: mentions };

  // Sinon le tirage habituel. L'URL reste visible dans le contenu : c'est le
  // seul rendu fiable pour un média distant, setImage échouant à le charger.
  return { content: `${entete}\n${randomDefeatGif()}`, allowedMentions: mentions };
}

/**
 * Celebration renvoyee a chaque victoire une fois la serie lancee : 3, puis 4,
 * puis 5... comme cote defaites, la serie est feteee tant qu'elle tient.
 * Le lien Tenor reste dans le contenu pour que Discord genere son apercu.
 */
export function buildWinStreakGifMessage(player, match, links = new Map()) {
  if (match.remake || !match.win || !(match.streak >= WIN_STREAK_GIF_MIN)) return null;

  const qui = nameOf(player.key, player.label, links);
  const cites = links.has(player.key) ? [links.get(player.key)] : [];
  return {
    content: `🔥 ${qui} enchaîne **${match.streak} victoires d'affilée** !\n${randomWinStreakGif()}`,
    allowedMentions: { users: cites, roles: [], parse: [] },
  };
}

// Discord refuse un message de plus de 10 encarts : au-delà, le résumé doit
// être découpé, sans quoi l'envoi échouerait entièrement.
const MAX_EMBEDS = 10;

/**
 * Résumé complet, découpé en autant de messages que nécessaire.
 * @returns {Array<{content?:string, embeds:Array}>} à envoyer dans l'ordre.
 */
/**
 * @param {object} [options]
 * @param {boolean} [options.onlyGlobal] ne renvoyer que le bilan de la journée.
 */
export function buildMessages(report, options = {}) {
  if (options.onlyGlobal) {
    const bilan = summaryEmbed(report);
    return bilan
      ? [{ content: `## Bilan du ${report.dateLabel}`, embeds: [bilan] }]
      : [{ content: `Aucune donnée à résumer pour le ${report.dateLabel}.`, embeds: [] }];
  }

  // Bilan hebdomadaire : les joueurs sans aucune partie ne sont pas affichés.
  // Sur sept jours, une ligne « 0 partie » n'apprend rien et noie ceux qui ont
  // joué. Un joueur en erreur reste visible : le masquer ferait passer un échec
  // de récupération pour une semaine sans jeu.
  const joueurs = report.weekly
    ? report.players.filter((player) => player.error || (player.games?.total ?? 0) > 0)
    : report.players;

  const embeds = joueurs.map((player) =>
    playerEmbed(player, opggUrl(player.gameName, player.tagLine), {
      gamesLabel: report.weekly
        ? 'Parties de la semaine'
        : report.historical
          ? 'Parties de la journée'
          : 'Nombre de games',
      deltaNote:
        report.historical && player.measuredGames > 0
          ? `sur ${player.measuredGames} partie${player.measuredGames > 1 ? 's' : ''} mesurée${player.measuredGames > 1 ? 's' : ''}`
          : null,
    }),
  );

  const footer = [QUEUE_LABEL[config.queue] ?? config.queue];
  if (report.comparedTo) footer.push(`comparé au ${formatDateTimeFr(report.comparedTo, config.timezone)}`);
  embeds.at(-1)?.setFooter({ text: footer.join(' · ') });

  // Le bilan ferme le résumé, après tous les joueurs.
  const bilan = summaryEmbed(report);
  if (bilan) embeds.push(bilan);

  const messages = [];
  for (let i = 0; i < embeds.length; i += MAX_EMBEDS) {
    messages.push({ embeds: embeds.slice(i, i + MAX_EMBEDS) });
  }
  if (!messages.length) messages.push({ embeds: [] });
  // Le titre ne coiffe que le premier message.
  messages[0].content = report.weekly
    ? `## 📅 Résumé de la ${report.dateLabel}`
    : `## Résumé du ${report.dateLabel}`;
  return messages;
}

/** Rendu texte equivalent, pour tester en console sans passer par Discord. */
export function renderText(report) {
  const lines = [`Résumé du ${report.dateLabel}`, ''];
  for (const player of report.players) {
    if (player.error) {
      lines.push(`${player.label} — ERREUR : ${player.error}`, '');
      continue;
    }
    // Même traitement que dans les encarts : sans classement, tout ce qui
    // suivrait se rapporte à une position sur l'échelle que le joueur n'a pas.
    if (!player.entry && !player.rankUnknown) {
      lines.push(`${player.label} - Non classé`, '');
      continue;
    }

    const lp = player.entry ? `${player.entry.leaguePoints} LP` : 'Rang non archivé';
    const rang = player.entry ? ` - ${rankLabel(player.entry)}` : '';
    lines.push(
      `${player.label} - ${lp} (${deltaText(player.delta)})${rang}`,
      `Nombre de games: ${player.games.total} parties`,
      `Nb Victoires: ${player.games.wins} - Nb défaites: ${player.games.losses}`,
      '',
    );
  }
  if (report.comparedTo) lines.push(`(comparé au ${formatDateTimeFr(report.comparedTo, config.timezone)})`);
  return lines.join('\n');
}
