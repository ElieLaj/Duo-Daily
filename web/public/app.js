import { divisionIndex, lpToNextTier, rankLabel, tierColor } from './rank.js';
import { breakdown, duos, groupBy, summarize } from './stats.js';

// En dessous, un ratio ne veut rien dire : 2 victoires sur 2 ne font pas un
// joueur à 100 % de winrate. Ces joueurs passent sous les autres au tri.
const MIN_GAMES = 10;
const RATIOS = new Set(['winrate', 'kda', 'mvp']);
const OPGG = 'https://op.gg/fr/lol/summoners/euw/';

const POSTES = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', BOTTOM: 'ADC', UTILITY: 'Support' };
const MOMENTS = ['Nuit (0 h – 6 h)', 'Matin (6 h – 12 h)', 'Après-midi (12 h – 18 h)', 'Soir (18 h – 0 h)'];

const state = { data: null, period: 0, since: 0, sort: 'ladder', dir: -1, shown: 100, rows: [], games: [], filters: {}, duel: [] };
// Séries affichées par courbe, pour l'infobulle au survol.
const curves = {};

const $ = (selector) => document.querySelector(selector);
// Les Riot ID sont saisis par les joueurs : tout texte passe par ici avant innerHTML.
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fr = (n, digits = 1) => (n == null ? '–' : n.toFixed(digits).replace('.', ','));
const pct = (x) => (x == null ? '–' : `${Math.round(x * 100)} %`);
const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}`;
const tone = (n) => (n > 0 ? 'win' : n < 0 ? 'loss' : 'muted');
const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const dateTime = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
const dateOnly = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' });
const parisHour = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Paris' });
const hex = (entry) => `#${tierColor(entry).toString(16).padStart(6, '0')}`;

// L'état de navigation vit dans l'URL : une fiche ou un duel se partage par
// simple copier-coller, et le bouton Précédent fonctionne.
const params = () => new URLSearchParams(location.hash.slice(1));

function link(changes) {
  const q = params();
  for (const [name, value] of Object.entries(changes)) value ? q.set(name, value) : q.delete(name);
  return `#${q}`;
}

function go(changes) {
  history.pushState(null, '', link(changes));
  route();
}

function riotId(key) {
  const cut = key.lastIndexOf('#');
  return [key.slice(0, cut), key.slice(cut + 1)];
}

function playerName(key) {
  const [name, tag] = riotId(key);
  return `${esc(name)}<small>#${esc(tag)}</small>`;
}

function champ(id, withName = false) {
  const c = state.data.champions[id] ?? { name: id ?? '?' };
  const icon = c.icon
    ? `<img class="champ" src="${esc(c.icon)}" alt="" loading="lazy" width="28" height="28">`
    : '<span class="champ"></span>';
  return `<span class="champ-cell" title="${esc(c.name)}">${icon}${withName ? `<span>${esc(c.name)}</span>` : ''}</span>`;
}

/** Illustration du champion : « loading » en portrait, « splash » en paysage. */
function art(id, kind = 'loading') {
  // Data Dragon nomme l'illustration comme l'icône.
  const file = state.data.champions[id]?.icon?.match(/(\w+)\.png$/)?.[1];
  return file ? `<img class="art" src="https://ddragon.leagueoflegends.com/cdn/img/champion/${kind}/${file}_0.jpg" alt="" loading="lazy">` : '';
}

const WINGS = ['M13 17 4 12l2 5 7 5z', 'M12 13 2 6l2 5 8 5z', 'M12 9 2 0l1 5 9 6z'];

/** Écusson aux couleurs du palier, avec une paire d'ailes de plus tous les trois paliers. */
function crest(entry) {
  const pairs = Math.min(3, 1 + Math.floor(divisionIndex(entry) / 12));
  const wings = WINGS.slice(0, pairs).map((d) => `<path d="${d}"/>`).join('');
  return `<svg class="crest" viewBox="0 0 32 24" aria-hidden="true" style="fill:color-mix(in srgb, ${hex(entry)} 78%, white)">${wings}<g transform="matrix(-1 0 0 1 32 0)">${wings}</g><path fill="#fff" d="m16 5 3.5 8-3.5 10-3.5-10z"/></svg>`;
}

function rank(entry) {
  if (!entry) return '<span class="muted">Non classé</span>';
  return `<span class="rank">${crest(entry)}<span>${esc(rankLabel(entry))} <small>${entry.leaguePoints} LP</small></span></span>`;
}

function winrate(r) {
  if (!r.games) return '–';
  const width = Math.round(r.winrate * 100);
  return `<span class="wr">${pct(r.winrate)}<span class="bar"><i class="${r.winrate >= 0.5 ? 'w' : 'l'}" style="width:${width}%"></i></span></span>`;
}

function build() {
  const { data, period } = state;
  state.since = period ? Date.now() - period * 864e5 : 0;
  state.games = data.matches.filter((g) => g.t >= state.since);
  const games = groupBy(state.games, (g) => g.p);
  const samples = groupBy(data.samples, (s) => s.p);
  const ever = groupBy(data.matches, (g) => g.p);

  state.rows = data.players
    .map((player) => {
      const all = samples.get(player.key) ?? [];
      const auto = all.filter((s) => !s.m);
      const list = games.get(player.key) ?? [];
      const current = auto.at(-1) ?? null;
      return {
        ...player,
        ...summarize(list),
        list,
        // Le visage du joueur : son champion le plus joué, quelle que soit la période affichée.
        main: breakdown(ever.get(player.key) ?? [], (g) => g.c)[0]?.key,
        samples: auto,
        current,
        ladder: current?.l ?? null,
        peak: all.reduce((best, s) => (!best || s.l > best.l ? s : best), null),
      };
    })
    .filter((r) => r.games || r.current);
}

const COLUMNS = [
  ['ladder', 'Rang', 'left'],
  ['lp', '± LP', ''],
  ['games', 'Parties', ''],
  ['winrate', 'Winrate', ''],
  ['kda', 'KDA', 'opt'],
  ['mvp', 'Note', 'opt'],
  ['streak', 'Série', 'opt'],
];

function renderPodium() {
  const top = state.rows.filter((r) => r.current).sort((a, b) => b.ladder - a.ladder).slice(0, 3);
  $('#podium').innerHTML = top.map((r, i) => `
    <button class="step" data-p="${esc(r.key)}">
      ${art(r.main)}
      <span class="step-pos">${i + 1}</span>
      <span class="step-name">${playerName(r.key)}</span>
      ${rank(r.current)}
      <small>${r.games ? `${pct(r.winrate)} de victoires en ${r.games} partie${r.games > 1 ? 's' : ''}` : 'Aucune partie sur la période'}</small>
    </button>`).join('');
}

/** Les dix dernières parties, de la plus ancienne à la plus récente. */
function lastGames(list) {
  const last = list.slice(-10);
  if (!last.length) return '<span class="muted">–</span>';
  return `<div class="last">${last.map((g) => {
    const c = state.data.champions[g.c];
    return `<span class="${g.w ? 'w' : 'l'}" title="${esc(c?.name ?? g.c)}, ${g.w ? 'victoire' : 'défaite'} ${g.k}/${g.d}/${g.a}">${c?.icon ? `<img src="${esc(c.icon)}" alt="" loading="lazy">` : '<i></i>'}</span>`;
  }).join('')}</div><span class="sr">${last.filter((g) => g.w).length} victoires sur les ${last.length} dernières</span>`;
}

function renderBoard() {
  const { sort, dir } = state;
  const bucket = (r) => (r[sort] == null ? 2 : RATIOS.has(sort) && r.games < MIN_GAMES ? 1 : 0);
  const rows = [...state.rows].sort(
    (a, b) => bucket(a) - bucket(b) || dir * (a[sort] - b[sort]) || (b.ladder ?? -1) - (a.ladder ?? -1),
  );

  const head = COLUMNS.map(([key, label, cls]) => {
    const arrow = key === sort ? (dir < 0 ? ' ▾' : ' ▴') : '';
    return `<th class="${cls}" aria-sort="${key !== sort ? 'none' : dir < 0 ? 'descending' : 'ascending'}"><button data-sort="${key}" class="${key === sort ? 'on' : ''}">${label}${arrow}</button></th>`;
  }).join('');

  const body = rows.map((r, i) => `
    <tr data-p="${esc(r.key)}" class="${bucket(r) ? 'dim' : ''}">
      <td class="c-pos">${i + 1}</td>
      <td class="left c-player"><button class="player">${r.main ? champ(r.main) : '<span class="champ"></span>'}<span>${playerName(r.key)}</span></button></td>
      <td class="left c-ladder">${rank(r.current)}</td>
      <td class="c-lp ${tone(r.lp)}">${r.games ? signed(r.lp) : '–'}</td>
      <td class="c-games">${r.games}<small> ${r.wins}V ${r.losses}D</small></td>
      <td class="c-winrate">${winrate(r)}</td>
      <td class="opt">${fr(r.kda, 2)}</td>
      <td class="opt">${fr(r.mvp)}</td>
      <td class="opt ${tone(r.streak)}">${r.streak ? `${Math.abs(r.streak)} ${r.streak > 0 ? 'V' : 'D'}` : '–'}</td>
      <td class="c-last">${lastGames(r.list)}</td>
    </tr>`).join('');

  $('#board').innerHTML = rows.length
    ? `<thead><tr><th>#</th><th class="left">Joueur</th>${head}<th>10 dernières parties</th></tr></thead><tbody>${body}</tbody>`
    : '<caption class="empty">Aucune partie sur cette période. Le classement se remplira dès les premières games.</caption>';
}

function gameRow(g, withPlayer) {
  return `
    <tr>
      <td class="muted">${dateTime.format(g.t)}</td>
      ${withPlayer ? `<td class="left"><button class="player" data-p="${esc(g.p)}"><span>${playerName(g.p)}</span></button></td>` : ''}
      <td class="left">${champ(g.c, true)}</td>
      <td><span class="result ${g.w ? 'win' : 'loss'}">${g.w ? 'Victoire' : 'Défaite'}</span></td>
      <td>${g.k}/${g.d}/${g.a}</td>
      <td class="opt">${g.cs ?? '–'}<small> ${g.dur ? fr(g.cs / (g.dur / 60)) : '–'}/min</small></td>
      <td class="opt">${g.dur ? clock(g.dur) : '–'}</td>
      <td class="${g.lpn === 1 && g.lp != null ? tone(g.lp) : 'muted'}">${g.lpn === 1 && g.lp != null ? `${signed(g.lp)} LP` : '–'}</td>
      <td class="opt">${fr(g.mvp)}</td>
    </tr>`;
}

const gameHead = (withPlayer) =>
  `<thead><tr><th>Date</th>${withPlayer ? '<th class="left">Joueur</th>' : ''}<th class="left">Champion</th><th>Résultat</th><th>K/D/A</th><th class="opt">CS</th><th class="opt">Durée</th><th>LP</th><th class="opt">Note</th></tr></thead>`;

/** Remplit une liste sans la reconstruire à l'identique : elle peut être ouverte. */
function fillSelect(name, options, value) {
  const el = $(`select[name="${name}"]`);
  const html = options.map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join('');
  if (el.filled !== html) {
    el.innerHTML = html;
    el.filled = html;
  }
  el.value = value;
  el.before = value;
}

const playerOptions = () => state.rows.map((r) => [r.key, r.label]).sort((a, b) => a[1].localeCompare(b[1], 'fr'));

function renderHistory() {
  const { fj, fc, fr: result } = state.filters;
  fillSelect('fj', [['', 'Tous les joueurs'], ...playerOptions()], fj);
  fillSelect('fc', [['', 'Tous les champions'], ...Object.entries(state.data.champions).map(([id, c]) => [id, c.name]).sort((a, b) => a[1].localeCompare(b[1], 'fr'))], fc);
  $('select[name="fr"]').value = result;

  const games = state.games.filter(
    (g) => (!fj || g.p === fj) && (!fc || g.c === fc) && (!result || Boolean(g.w) === (result === 'v')),
  );
  const s = summarize(games);
  $('#feed-sum').textContent = s.games
    ? [
        `${s.games} partie${s.games > 1 ? 's' : ''}`,
        // Filtré sur un résultat, le winrate vaudrait toujours 0 ou 100 %.
        !result && `${s.wins} V – ${s.losses} D · ${pct(s.winrate)}`,
        `KDA ${fr(s.kda, 2)}`,
      ].filter(Boolean).join(' · ')
    : '';

  const list = games.slice(-state.shown).reverse();
  $('#feed').innerHTML = list.length
    ? `${gameHead(true)}<tbody>${list.map((g) => gameRow(g, true)).join('')}</tbody>`
    : '<caption class="empty">Aucune partie ne correspond.</caption>';
  $('#more').hidden = games.length <= state.shown;
}

function renderChampions() {
  const list = breakdown(state.games, (g) => g.c);
  $('#champs').innerHTML = list.length
    ? `<thead><tr><th class="left">Champion</th><th>Parties</th><th>Winrate</th><th>KDA</th><th class="opt">Note</th><th class="left">Joué surtout par</th></tr></thead><tbody>${list.map((c) => {
      const [main] = breakdown(state.games.filter((g) => g.c === c.key), (g) => g.p);
      return `
        <tr>
          <td class="left"><a class="player" href="${esc(link({ vue: 'historique', fc: c.key, fj: '', fr: '', joueur: '' }))}">${champ(c.key, true)}</a></td>
          <td>${c.games}<small> ${c.wins}V ${c.losses}D</small></td>
          <td>${winrate(c)}</td>
          <td>${fr(c.kda, 2)}</td>
          <td class="opt">${fr(c.mvp)}</td>
          <td class="left"><button class="player" data-p="${esc(main.key)}"><span>${playerName(main.key)}</span></button><small> ${main.games} partie${main.games > 1 ? 's' : ''}, ${pct(main.winrate)}</small></td>
        </tr>`;
    }).join('')}</tbody>`
    : '<caption class="empty">Aucune partie sur cette période.</caption>';
}

function renderDuel() {
  const byRank = [...state.rows].sort((a, b) => (b.ladder ?? -1) - (a.ladder ?? -1));
  const find = (key) => state.rows.find((r) => r.key === key);
  const a = find(state.duel[0]) ?? byRank.find((r) => r.key !== state.duel[1]);
  const b = byRank.find((r) => r.key === state.duel[1] && r !== a) ?? byRank.find((r) => r !== a);
  $('#duel-body').hidden = !b;
  if (!b) return;
  fillSelect('a', playerOptions(), a.key);
  fillSelect('b', playerOptions(), b.key);

  // [libellé, valeur comparée, affichage, sens : 1 = plus haut gagne, -1 = plus bas, 0 = neutre, ratio]
  const lines = [
    ['Rang', (r) => r.ladder, (r) => rank(r.current), 1],
    ['Pic', (r) => r.peak?.l, (r) => rank(r.peak), 1],
    ['± LP', (r) => (r.games ? r.lp : null), (r) => (r.games ? signed(r.lp) : '–'), 1],
    ['Parties', (r) => r.games, (r) => `${r.games}<small> ${r.wins}V ${r.losses}D</small>`, 0],
    ['Winrate', (r) => r.winrate, (r) => pct(r.winrate), 1, true],
    ['KDA', (r) => r.kda, (r) => fr(r.kda, 2), 1, true],
    ['Note moyenne', (r) => r.mvp, (r) => fr(r.mvp), 1, true],
    ['CS / min', (r) => r.csMin, (r) => fr(r.csMin), 1, true],
    ['Morts par partie', (r) => (r.games ? r.deaths / r.games : null), (r) => (r.games ? fr(r.deaths / r.games) : '–'), -1, true],
    ['Meilleure série', (r) => r.bestWin, (r) => (r.bestWin ? `${r.bestWin} V` : '–'), 1],
    ['Champion favori', () => null, (r) => (r.champions[0] ? champ(r.champions[0].id, true) : '–'), 0],
  ];
  const fair = Math.min(a.games, b.games) >= MIN_GAMES;
  const cell = (show, r, wins) => `<td class="${wins ? 'best' : ''}">${show(r)}${wins ? '<span class="sr"> (meilleur)</span>' : ''}</td>`;
  $('#duel-table').innerHTML = `
    <thead><tr><th class="left"></th>${[a, b].map((r, i) => `<th><button class="player" data-p="${esc(r.key)}">${r.main ? champ(r.main) : ''}<span>${playerName(r.key)}</span></button></th>`).join('')}</tr></thead>
    <tbody>${lines.map(([label, value, show, way, ratio]) => {
      const [x, y] = [value(a), value(b)];
      const gap = way && x != null && y != null && (!ratio || fair) ? way * (x - y) : 0;
      return `<tr><th scope="row" class="left">${label}</th>${cell(show, a, gap > 0)}${cell(show, b, gap < 0)}</tr>`;
    }).join('')}</tbody>`;
  $('#duel-curve').innerHTML = curve('duel', [a, b]);

  const pair = [a.key, b.key].sort().join('\u0000');
  const together = duos(state.games).find((d) => d.players.join('\u0000') === pair);
  $('#duel-duo').textContent = together
    ? `Ensemble : ${together.games} partie${together.games > 1 ? 's' : ''}, ${together.wins} V – ${together.games - together.wins} D (${pct(together.wins / together.games)}).`
    : 'Aucune partie en duo sur cette période.';
}

function renderRecords() {
  const qualified = state.rows.filter((r) => r.games >= MIN_GAMES);
  const played = state.rows.filter((r) => r.games);
  const best = (list, value) => list.reduce((a, b) => (a && value(a) >= value(b) ? a : b), null);
  const cards = [
    ['Meilleur winrate', best(qualified, (r) => r.winrate), (r) => pct(r.winrate), (r) => `${r.wins} V – ${r.losses} D`],
    ['Meilleur KDA', best(qualified, (r) => r.kda), (r) => fr(r.kda, 2), (r) => `${fr(r.kills / r.games)} / ${fr(r.deaths / r.games)} / ${fr(r.assists / r.games)} par partie`],
    ['Meilleure note moyenne', best(qualified.filter((r) => r.mvp != null), (r) => r.mvp), (r) => `${fr(r.mvp)} / 10`, (r) => `sur ${r.games} parties`],
    ['Plus forte progression', best(played, (r) => r.lp), (r) => `${signed(r.lp)} LP`, (r) => `en ${r.games} parties`],
    ['Plus longue série de victoires', best(played, (r) => r.bestWin), (r) => `${r.bestWin} d'affilée`, () => ''],
    ['Plus longue série de défaites', best(played, (r) => r.bestLoss), (r) => `${r.bestLoss} d'affilée`, () => ''],
    ['Le plus de parties', best(played, (r) => r.games), (r) => `${r.games} parties`, (r) => `${Math.round(r.seconds / 3600)} h en jeu`],
    ['Le plus de morts par partie', best(qualified, (r) => r.deaths / r.games), (r) => fr(r.deaths / r.games), (r) => `${r.deaths} morts au total`],
  ];

  const card = (title, key, value, detail, champion) => `
      <button class="card" data-p="${esc(key)}">
        ${art(champion)}
        <span class="card-title">${title}</span>
        <span class="card-value">${value}</span>
        <span class="card-player">${playerName(key)}</span>
        <span class="muted">${detail}</span>
      </button>`;

  const top = (key) => best(state.games.filter((g) => g[key] != null), (g) => g[key]);
  $('#game-cards').innerHTML = [
    ['Le plus de kills', top('k'), (g) => g.k],
    ['Le plus d\'assists', top('a'), (g) => g.a],
    ['Le plus de morts', top('d'), (g) => g.d],
    ['Meilleure note', top('mvp'), (g) => `${fr(g.mvp)} / 10`],
    ['Le plus de CS', top('cs'), (g) => g.cs],
    ['Partie la plus longue', top('dur'), (g) => clock(g.dur)],
  ]
    .filter(([, g]) => g)
    .map(([title, g, value]) => card(title, g.p, value(g), `${esc(state.data.champions[g.c]?.name ?? g.c)}, ${g.k}/${g.d}/${g.a}, ${g.w ? 'victoire' : 'défaite'} le ${dateOnly.format(g.t)}`, g.c))
    .join('') || '<p class="empty">Aucune partie sur cette période.</p>';

  $('#cards').innerHTML = cards
    .filter(([, r]) => r)
    .map(([title, r, value, detail]) => card(title, r.key, value(r), detail(r), r.main)).join('') || '<p class="empty">Pas encore assez de parties pour établir des records.</p>';

  const pairs = duos(state.games).filter((d) => d.games >= 3).slice(0, 10);
  $('#duos').innerHTML = pairs.length
    ? `<thead><tr><th class="left">Duo</th><th>Parties</th><th>Bilan</th><th>Winrate</th></tr></thead><tbody>${pairs.map((d) => `
        <tr>
          <td class="left duo">${d.players.map((key) => `<button class="player" data-p="${esc(key)}"><span>${playerName(key)}</span></button>`).join('<span class="muted">+</span>')}</td>
          <td>${d.games}</td>
          <td>${d.wins}V ${d.games - d.wins}D</td>
          <td>${winrate({ games: d.games, winrate: d.wins / d.games })}</td>
        </tr>`).join('')}</tbody>`
    : '<caption class="empty">Aucun duo avec au moins 3 parties sur cette période.</caption>';
}

/**
 * Courbe du rang, un point par changement de position relevé par le bot.
 * @param rows un joueur (fiche) ou deux (duel), sur la même échelle.
 */
function curve(id, rows) {
  const series = rows
    .map((r, i) => ({ i, key: r.key, points: r.samples.filter((s) => s.t >= state.since) }))
    .filter((s) => s.points.length > 1);
  delete curves[id];
  if (!series.length) return '';
  const W = 640;
  const H = 150;
  const pad = 6;
  const all = series.flatMap((s) => s.points);
  const t0 = Math.min(...series.map((s) => s.points[0].t));
  const t1 = Math.max(...series.map((s) => s.points.at(-1).t));
  const low = all.reduce((a, b) => (b.l < a.l ? b : a));
  const high = all.reduce((a, b) => (b.l > a.l ? b : a));
  const x = (t) => pad + ((t - t0) / (t1 - t0 || 1)) * (W - 2 * pad);
  const y = (l) => H - pad - ((l - low.l) / (high.l - low.l || 1)) * (H - 2 * pad);
  curves[id] = { series, t0, t1, pad: pad / W };
  return `
    <figure class="curve" data-curve="${id}">
      ${rows.length > 1 ? `<p class="legend">${series.map((s) => `<span><i class="key s${s.i}"></i>${playerName(s.key)}</span>`).join('')}</p>` : ''}
      <figcaption><span>${position(high)}</span><span class="muted">plus haut</span></figcaption>
      <div class="plot">
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Évolution du rang, de ${position(low)} à ${position(high)}">
          ${series.map((s) => `<polyline class="s${s.i}" points="${s.points.map((p) => `${x(p.t).toFixed(1)},${y(p.l).toFixed(1)}`).join(' ')}" />`).join('')}
        </svg>
        <i class="cross" hidden></i><div class="tip" hidden></div>
      </div>
      <figcaption><span>${position(low)}</span><span class="muted">${dateOnly.format(t0)} → ${dateOnly.format(t1)}</span></figcaption>
    </figure>`;
}

const position = (s) => `${esc(rankLabel(s))} ${s.leaguePoints} LP`;

/** Infobulle de la courbe : le rang de chacun à la date survolée. */
function hoverCurve(event) {
  const plot = event.target.closest?.('.plot');
  for (const el of document.querySelectorAll('.cross, .tip')) if (el.parentNode !== plot) el.hidden = true;
  const data = curves[plot?.parentNode.dataset.curve];
  if (!data) return;
  const box = plot.getBoundingClientRect();
  const at = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
  const ratio = Math.min(1, Math.max(0, (at - data.pad) / (1 - 2 * data.pad)));
  const t = data.t0 + ratio * (data.t1 - data.t0);
  const [cross, tip] = plot.querySelectorAll('.cross, .tip');
  cross.style.left = `${at * 100}%`;
  tip.style.left = `${at * 100}%`;
  tip.style.transform = `translateX(${-at * 100}%)`;
  tip.innerHTML = `<span class="muted">${dateTime.format(t)}</span>${data.series.map((s) => {
    // Le rang tient jusqu'au relevé suivant : c'est le dernier connu qui compte.
    const known = s.points.findLast((p) => p.t <= t);
    return `<span><i class="key s${s.i}"></i>${known ? position(known) : '–'}</span>`;
  }).join('')}`;
  cross.hidden = tip.hidden = false;
}

/** Bilans par poste, seul ou en duo, et par moment de la journée. */
function habits(games) {
  const groups = [
    ['Poste', (g) => POSTES[g.role]],
    // duo null = partie archivée avant ce suivi : on ne sait pas.
    ['Équipe', (g) => (g.duo == null ? null : g.duo ? 'En duo' : 'Seul')],
    ['Moment', (g) => MOMENTS[Math.floor(Number(parisHour.format(g.t)) / 6)]],
  ];
  return groups.map(([title, keyOf]) => breakdown(games, keyOf).map((s, i) => `
    <tr${i ? '' : ' class="first"'}><td class="left muted">${i ? '' : title}</td><td class="left">${s.key}</td><td>${s.games}</td><td>${winrate(s)}</td><td>${fr(s.kda, 2)}</td></tr>`).join('')).join('');
}

function openPlayer(key) {
  const r = state.rows.find((row) => row.key === key);
  if (!r) return;
  const [name, tag] = riotId(key);
  const next = lpToNextTier(r.current);
  const rival = state.rows.find((row) => row !== r);
  const tiles = [
    ['Parties', r.games, `${r.wins} V – ${r.losses} D`],
    ['Winrate', pct(r.winrate), ''],
    ['KDA', fr(r.kda, 2), r.games ? `${fr(r.kills / r.games)} / ${fr(r.deaths / r.games)} / ${fr(r.assists / r.games)}` : ''],
    ['CS / min', fr(r.csMin), ''],
    ['Note moyenne', fr(r.mvp), 'sur 10'],
    ['± LP', r.games ? signed(r.lp) : '–', 'sur la période'],
    ['Meilleure série', r.bestWin ? `${r.bestWin} V` : '–', r.bestLoss ? `pire : ${r.bestLoss} D` : ''],
    ['Temps de jeu', `${Math.round(r.seconds / 3600)} h`, ''],
  ];

  $('#fiche-body').innerHTML = `
    <header class="fiche-head">
      ${art(r.main, 'splash')}
      <div>
        <h2>${esc(name)}<small>#${esc(tag)}</small></h2>
        <p>${rank(r.current)}</p>
        <p class="muted">${r.peak ? `Pic : ${esc(rankLabel(r.peak))} ${r.peak.leaguePoints} LP · ` : ''}<a href="${OPGG}${encodeURIComponent(name)}-${encodeURIComponent(tag)}" target="_blank" rel="noopener noreferrer">Profil op.gg</a></p>
        ${next ? `<p class="muted">Encore <b class="goal">${next.lp} LP</b> avant ${next.tier}</p>` : ''}
        <p class="actions">
          ${rival ? `<a href="${esc(link({ vue: 'duel', a: key, b: '', joueur: '' }))}">Comparer</a>` : ''}
          <a href="${esc(link({ vue: 'historique', fj: key, fc: '', fr: '', joueur: '' }))}">Toutes ses parties</a>
          <button data-copy>Copier le lien</button>
        </p>
      </div>
    </header>
    <div class="tiles">${tiles.map(([label, value, detail]) => `<div><span class="card-title">${label}</span><b>${value}</b><span class="muted">${detail}</span></div>`).join('')}</div>
    ${curve('fiche', [r])}
    ${r.champions.length ? `
      <h3>Champions</h3>
      <div class="scroll"><table>
        <thead><tr><th class="left">Champion</th><th>Parties</th><th>Winrate</th><th>KDA</th></tr></thead>
        <tbody>${r.champions.slice(0, 8).map((c) => `
          <tr><td class="left">${champ(c.id, true)}</td><td>${c.games}</td><td>${winrate({ games: c.games, winrate: c.wins / c.games })}</td><td>${fr(c.kda, 2)}</td></tr>`).join('')}
        </tbody>
      </table></div>
      <h3>Habitudes</h3>
      <div class="scroll"><table>
        <thead><tr><th class="left"></th><th class="left"></th><th>Parties</th><th>Winrate</th><th>KDA</th></tr></thead>
        <tbody>${habits(r.list)}</tbody>
      </table></div>
      <h3>Dernières parties</h3>
      <div class="scroll"><table>${gameHead(false)}<tbody>${r.list.slice(-15).reverse().map((g) => gameRow(g, false)).join('')}</tbody></table></div>` : ''}`;
  const dialog = $('#fiche');
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}

function render() {
  build();
  const { data } = state;
  const hours = Math.round(state.games.reduce((sum, g) => sum + (g.dur ?? 0), 0) / 3600);
  $('#chips').innerHTML = [
    `<b>${state.rows.length}</b> joueurs`,
    `<b>${state.games.length}</b> parties`,
    `<b>${hours}</b> h de jeu`,
    data.seasonStart ? `depuis le <b>${dateOnly.format(data.seasonStart)}</b>` : '',
    `mis à jour à <b>${dateTime.format(data.generatedAt).slice(-5)}</b>`,
  ].filter(Boolean).map((chip) => `<span>${chip}</span>`).join('');
  $('[data-period="0"]').textContent = data.seasonStart ? 'Saison' : 'Tout';
  renderPodium();
  renderBoard();
  renderHistory();
  renderChampions();
  renderDuel();
  renderRecords();
}

/** Applique l'URL à la page. Tout y est modifiable à la main : rien n'est cru sur parole. */
function route() {
  if (!state.data) return;
  const q = params();
  const tabs = [...document.querySelectorAll('[data-tab]')];
  const tab = tabs.find((b) => b.dataset.tab === q.get('vue')) ?? tabs[0];
  const periods = [...document.querySelectorAll('[data-period]')];
  const period = periods.find((b) => b.dataset.period === q.get('periode')) ?? periods[0];
  for (const b of [...tabs, ...periods]) b.setAttribute('aria-pressed', b === tab || b === period);
  for (const section of document.querySelectorAll('main > section')) section.hidden = section.id !== tab.dataset.tab;
  $('#podium').hidden = tab !== tabs[0];

  const known = (name, ok) => (ok(q.get(name)) ? q.get(name) : '');
  const isPlayer = (key) => state.data.players.some((p) => p.key === key);
  state.period = Number(period.dataset.period);
  state.shown = 100;
  state.filters = {
    fj: known('fj', isPlayer),
    fc: known('fc', (id) => Object.hasOwn(state.data.champions, id ?? '')),
    fr: known('fr', (v) => v === 'v' || v === 'd'),
  };
  state.duel = [q.get('a'), q.get('b')];
  render();

  if (state.rows.some((r) => r.key === q.get('joueur'))) openPlayer(q.get('joueur'));
  else $('#fiche').close();
}

async function load() {
  try {
    const res = await fetch('api/data');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const first = !state.data;
    state.data = await res.json();
    // Au rafraîchissement, la fiche ouverte et la pagination ne bougent pas.
    if (first) route();
    else render();
  } catch {
    if (!state.data) $('#chips').textContent = 'Données indisponibles pour le moment, nouvelle tentative dans 2 minutes.';
  }
}

document.addEventListener('click', (event) => {
  const el = event.target.closest('[data-tab],[data-period],[data-sort],[data-more],[data-copy],[data-p]');
  if (!el || !state.data) return;
  const { tab, period, sort, p } = el.dataset;

  if (tab) {
    go({ vue: tab === 'classement' ? '' : tab });
  } else if (period !== undefined) {
    go({ periode: period === '0' ? '' : period });
  } else if (sort) {
    state.dir = state.sort === sort ? -state.dir : -1;
    state.sort = sort;
    renderBoard();
  } else if ('more' in el.dataset) {
    state.shown += 100;
    renderHistory();
  } else if ('copy' in el.dataset) {
    // Le presse-papiers n'existe qu'en HTTPS : à défaut, le lien s'affiche.
    Promise.resolve(navigator.clipboard?.writeText(location.href) ?? Promise.reject())
      .then(() => { el.textContent = 'Lien copié'; })
      .catch(() => prompt('Lien de la fiche', location.href));
  } else if (p) {
    go({ joueur: p });
  }
});

document.addEventListener('change', (event) => {
  const { name, value } = event.target;
  if (!event.target.matches('select') || !state.data) return;
  // Choisir le joueur d'en face échange les deux côtés du duel.
  const [a, b] = ['a', 'b'].map((n) => $(`select[name="${n}"]`));
  if (event.target === a || event.target === b) {
    const other = event.target === a ? b : a;
    return go({ [name]: value, [other.name]: other.value === value ? event.target.before : other.value });
  }
  go({ [name]: value });
});
document.addEventListener('pointermove', hoverCurve);
document.addEventListener('pointerdown', hoverCurve);
window.addEventListener('popstate', route);
// Échap et la croix ferment la fiche : l'URL suit.
$('#fiche').addEventListener('close', () => {
  if (params().has('joueur')) go({ joueur: '' });
});

load();
setInterval(load, 120_000);
