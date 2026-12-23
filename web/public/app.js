import { APEX_TIERS, TIERS, entryAt, lpToNextTier, rankLabel, tierColor } from './rank.js';
import { breakdown, dayOf, duos, groupBy, smoothPath, summarize } from './stats.js';

// En dessous, un ratio ne veut rien dire : 2 victoires sur 2 ne font pas un
// joueur à 100 % de winrate. Ces joueurs passent sous les autres au tri.
const MIN_GAMES = 10;
const RATIOS = new Set(['winrate', 'kda', 'mvp']);
const OPGG = 'https://op.gg/fr/lol/summoners/euw/';

const POSTES = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', BOTTOM: 'ADC', UTILITY: 'Support' };
const MOMENTS = ['Nuit <small>0 h – 6 h</small>', 'Matin <small>6 h – 12 h</small>', 'Après-midi <small>12 h – 18 h</small>', 'Soir <small>18 h – 0 h</small>'];

const TITLE = document.title;
const state = { data: null, day: '', period: 0, since: 0, sort: 'ladder', dir: -1, shown: 100, rows: [], games: [], filters: {}, duel: [] };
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
// Un jour choisi est une date, pas un instant : il se lit en UTC, sans décalage.
const dayLong = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const parisHour = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Paris' });
// Éclaircie : les paliers sombres (Fer, Bronze) se perdraient sur le fond nuit.
// Le Platine tire vers le bleu : celui des encarts Discord se confond ici avec l'Émeraude.
const tint = (entry) => (entry?.tier === 'PLATINUM' ? '#5cc3dc' : `color-mix(in srgb, #${tierColor(entry).toString(16).padStart(6, '0')} 78%, white)`);

// L'état de navigation vit dans l'URL : la page d'un joueur ou un duel se partage par
// simple copier-coller, et le bouton Précédent fonctionne.
const params = () => new URLSearchParams(location.hash.slice(1));

function link(changes) {
  const q = params();
  for (const [name, value] of Object.entries(changes)) value ? q.set(name, value) : q.delete(name);
  return `#${q}`;
}

function go(hash) {
  history.pushState(null, '', hash);
  route();
}

// La page d'un joueur ne garde de l'URL que la période.
const toPlayer = (key) => link({ joueur: key, vue: '', jour: '', fj: '', fc: '', fr: '', a: '', b: '' });
const playerHref = (key) => esc(toPlayer(key));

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

/** Emblème officiel du palier, pris dans ranks.png : les dix côte à côte, du Fer au Challenger. */
const crest = (entry) => `<i class="crest" aria-hidden="true" style="background-position-x:${([...TIERS, ...APEX_TIERS].indexOf(entry.tier) / 9) * 100}%"></i>`;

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
  // Page Daily : le jour demandé, sinon le dernier joué. Il remplace la période.
  const day = state.tab === 'daily' ? state.wantedDay || data.matches.at(-1)?.day || dayOf(Date.now()) : '';
  state.day = day;
  state.games = data.matches.filter((g) => (day ? g.day === day : g.t >= state.since));
  const games = groupBy(state.games, (g) => g.p);
  const samples = groupBy(data.samples, (s) => s.p);
  const ever = groupBy(data.matches, (g) => g.p);

  state.rows = data.players
    .map((player) => {
      const all = samples.get(player.key) ?? [];
      // Un jour passé montre le rang de ce soir-là, pas celui d'aujourd'hui.
      const auto = all.filter((s) => !s.m && (!day || dayOf(s.t) <= day));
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
    <a class="step" href="${playerHref(r.key)}">
      ${art(r.main)}
      <span class="step-pos">${i + 1}</span>
      <span class="step-name">${playerName(r.key)}</span>
      ${rank(r.current)}
      <small>${r.games ? `${pct(r.winrate)} de victoires en ${r.games} partie${r.games > 1 ? 's' : ''}` : 'Aucune partie sur la période'}</small>
    </a>`).join('');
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

  $('#board').innerHTML = rows.length
    ? boardTable(head, rows, bucket)
    : '<caption class="empty">Aucune partie sur cette période. Le classement se remplira dès les premières games.</caption>';
}

/** Une ligne par joueur, dans l'ordre reçu. `dim` : ratios à prendre avec des pincettes. */
function boardTable(head, rows, dim = () => false) {
  const body = rows.map((r, i) => `
    <tr data-p="${esc(r.key)}" class="${dim(r) ? 'dim' : ''}">
      <td class="c-pos">${i + 1}</td>
      <td class="left c-player"><a class="player" href="${playerHref(r.key)}">${r.main ? champ(r.main) : '<span class="champ"></span>'}<span>${playerName(r.key)}</span></a></td>
      <td class="left c-ladder">${rank(r.current)}</td>
      <td class="c-lp ${tone(r.lp)}">${r.games ? signed(r.lp) : '–'}</td>
      <td class="c-games">${r.games}<small> ${r.wins}V ${r.losses}D</small></td>
      <td class="c-winrate">${winrate(r)}</td>
      <td class="opt">${fr(r.kda, 2)}</td>
      <td class="opt">${fr(r.mvp)}</td>
      <td class="opt ${tone(r.streak)}">${r.streak ? `${Math.abs(r.streak)} ${r.streak > 0 ? 'V' : 'D'}` : '–'}</td>
      <td class="c-last">${lastGames(r.list)}</td>
    </tr>`).join('');

  return `<thead><tr><th>#</th><th class="left">Joueur</th>${head}<th>10 dernières parties</th></tr></thead><tbody>${body}</tbody>`;
}

function gameRow(g) {
  return `
    <tr>
      <td class="muted">${dateTime.format(g.t)}</td>
      <td class="left"><a class="player" href="${playerHref(g.p)}"><span>${playerName(g.p)}</span></a></td>
      <td class="left">${champ(g.c, true)}</td>
      <td><span class="result ${g.w ? 'win' : 'loss'}">${g.w ? 'Victoire' : 'Défaite'}</span></td>
      <td>${g.k}/${g.d}/${g.a}</td>
      <td class="opt">${g.cs ?? '–'}<small> ${g.dur ? fr(g.cs / (g.dur / 60)) : '–'}/min</small></td>
      <td class="opt">${g.dur ? clock(g.dur) : '–'}</td>
      <td class="${g.lpn === 1 && g.lp != null ? tone(g.lp) : 'muted'}">${g.lpn === 1 && g.lp != null ? `${signed(g.lp)} LP` : '–'}</td>
      <td class="opt">${fr(g.mvp)}</td>
    </tr>`;
}

const GAME_HEAD = '<thead><tr><th>Date</th><th class="left">Joueur</th><th class="left">Champion</th><th>Résultat</th><th>K/D/A</th><th class="opt">CS</th><th class="opt">Durée</th><th>LP</th><th class="opt">Note</th></tr></thead>';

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
    ? `${GAME_HEAD}<tbody>${list.map(gameRow).join('')}</tbody>`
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
          <td class="left"><a class="player" href="${playerHref(main.key)}"><span>${playerName(main.key)}</span></a><small> ${main.games} partie${main.games > 1 ? 's' : ''}, ${pct(main.winrate)}</small></td>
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
    <thead><tr><th class="left"></th>${[a, b].map((r, i) => `<th><a class="player" href="${playerHref(r.key)}">${r.main ? champ(r.main) : ''}<span>${playerName(r.key)}</span></a></th>`).join('')}</tr></thead>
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

const best = (list, value) => list.reduce((a, b) => (a && value(a) >= value(b) ? a : b), null);

const card = (title, key, value, detail, champion) => `
      <a class="card" href="${playerHref(key)}">
        ${art(champion)}
        <span class="card-title">${title}</span>
        <span class="card-value">${value}</span>
        <span class="card-player">${playerName(key)}</span>
        <span class="muted">${detail}</span>
      </a>`;

/** Records de joueurs : [titre, joueur ou null, valeur, détail]. */
const playerCards = (cards) => cards
  .filter(([, r]) => r)
  .map(([title, r, value, detail]) => card(title, r.key, value(r), detail(r), r.main)).join('');

/** Records sur une seule partie, parmi celles affichées. */
function gameCards() {
  const top = (key) => best(state.games.filter((g) => g[key] != null), (g) => g[key]);
  return [
    ['Le plus de kills', top('k'), (g) => g.k],
    ['Le plus d\'assists', top('a'), (g) => g.a],
    ['Le plus de morts', top('d'), (g) => g.d],
    ['Meilleure note', top('mvp'), (g) => `${fr(g.mvp)} / 10`],
    ['Le plus de CS', top('cs'), (g) => g.cs],
    ['Partie la plus longue', top('dur'), (g) => clock(g.dur)],
  ]
    .filter(([, g]) => g)
    .map(([title, g, value]) => card(title, g.p, value(g), `${esc(state.data.champions[g.c]?.name ?? g.c)}, ${g.k}/${g.d}/${g.a}, ${g.w ? 'victoire' : 'défaite'}${state.day ? '' : ` le ${dateOnly.format(g.t)}`}`, g.c))
    .join('');
}

const duoTable = (pairs) => `<thead><tr><th class="left">Duo</th><th>Parties</th><th>Bilan</th><th>Winrate</th></tr></thead><tbody>${pairs.map((d) => `
        <tr>
          <td class="left duo">${d.players.map((key) => `<a class="player" href="${playerHref(key)}"><span>${playerName(key)}</span></a>`).join('<span class="muted">+</span>')}</td>
          <td>${d.games}</td>
          <td>${d.wins}V ${d.games - d.wins}D</td>
          <td>${winrate({ games: d.games, winrate: d.wins / d.games })}</td>
        </tr>`).join('')}</tbody>`;

function renderDaily() {
  const { day, data } = state;
  const today = dayOf(Date.now());
  // Les flèches sautent les jours sans partie.
  const days = data.matches.map((g) => g.day);
  for (const [name, target] of [['prev', days.findLast((d) => d < day)], ['next', days.find((d) => d > day)]]) {
    const button = $(`#day-${name}`);
    button.dataset.day = target ?? '';
    button.disabled = !target;
  }
  const input = $('input[name="jour"]');
  input.min = days[0] ?? today;
  input.max = today;
  if (input.value !== day) input.value = day;

  const played = state.rows.filter((r) => r.games).sort((a, b) => b.lp - a.lp || b.wins - a.wins);
  const pairs = duos(state.games);
  const streak = (key) => best(played.filter((r) => r[key] > 1), (r) => r[key]);
  const table = (id, content) => `<div class="scroll"><table${id}>${content}</table></div>`;
  $('#day-title').textContent = `${day === today ? 'Aujourd\'hui, ' : ''}${dayLong.format(new Date(day))}`;
  $('#day-body').innerHTML = !played.length ? '<p class="empty">Aucune partie ce jour-là.</p>' : `
    ${table(' class="board"', boardTable(COLUMNS.map(([, label, cls]) => `<th class="${cls}">${label}</th>`).join(''), played))}
    <h3>Records du jour</h3>
    <div class="cards">${playerCards([
      ['Plus forte progression', best(played.filter((r) => r.lp > 0), (r) => r.lp), (r) => `${signed(r.lp)} LP`, (r) => `${r.wins} V – ${r.losses} D`],
      ['Plus grosse chute', best(played.filter((r) => r.lp < 0), (r) => -r.lp), (r) => `${signed(r.lp)} LP`, (r) => `${r.wins} V – ${r.losses} D`],
      ['Plus longue série de victoires', streak('bestWin'), (r) => `${r.bestWin} d'affilée`, () => ''],
      ['Plus longue série de défaites', streak('bestLoss'), (r) => `${r.bestLoss} d'affilée`, () => ''],
      ['Le plus de parties', best(played, (r) => r.games), (r) => r.games, (r) => `${clock(Math.round(r.seconds / 60)).replace(':', ' h ')} en jeu`],
      ['Meilleur KDA', best(played, (r) => r.kda), (r) => fr(r.kda, 2), (r) => `${r.kills}/${r.deaths}/${r.assists} en ${r.games} partie${r.games > 1 ? 's' : ''}`],
    ])}${gameCards()}</div>
    ${pairs.length ? `<h3>Duos du jour</h3>${table('', duoTable(pairs))}` : ''}
    <h3>Toutes les parties</h3>
    ${table('', `${GAME_HEAD}<tbody>${[...state.games].reverse().map(gameRow).join('')}</tbody>`)}`;
}

function renderRecords() {
  const qualified = state.rows.filter((r) => r.games >= MIN_GAMES);
  const played = state.rows.filter((r) => r.games);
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

  $('#game-cards').innerHTML = gameCards() || '<p class="empty">Aucune partie sur cette période.</p>';
  $('#cards').innerHTML = playerCards(cards) || '<p class="empty">Pas encore assez de parties pour établir des records.</p>';

  const pairs = duos(state.games).filter((d) => d.games >= 3).slice(0, 10);
  $('#duos').innerHTML = pairs.length
    ? duoTable(pairs)
    : '<caption class="empty">Aucun duo avec au moins 3 parties sur cette période.</caption>';
}

const SERIES = ['var(--blue)', 'var(--red)'];

/**
 * Courbe du rang, un point par changement de position relevé par le bot.
 * Seul, un joueur prend la couleur des paliers qu'il traverse ; à deux, chacun
 * garde la sienne, sinon on ne saurait plus qui est qui. Seul, on avance d'un
 * relevé à l'autre, sans étirer les pauses ; à deux, il faut un temps commun.
 * @param rows un joueur (fiche) ou deux (duel), sur la même échelle.
 */
function curve(id, rows) {
  const series = rows
    .map((r, i) => ({ i, key: r.key, points: r.samples.filter((s) => s.t >= state.since) }))
    .filter((s) => s.points.length > 1);
  delete curves[id];
  if (!series.length) return '';
  const W = 640;
  const H = 200;
  const duel = rows.length > 1;
  const t0 = Math.min(...series.map((s) => s.points[0].t));
  const t1 = Math.max(...series.map((s) => s.points.at(-1).t));
  for (const s of series) s.points = s.points.map((p, n, { length }) => ({ ...p, x: duel ? (p.t - t0) / (t1 - t0 || 1) : n / (length - 1) }));
  const all = series.flatMap((s) => s.points);
  const low = all.reduce((a, b) => (b.l < a.l ? b : a));
  const high = all.reduce((a, b) => (b.l > a.l ? b : a));

  const margin = Math.max(15, (high.l - low.l) * 0.08);
  let [lo, hi] = [low.l - margin, high.l + margin];
  // Moins de deux divisions à l'écran : on cadre sur des divisions entières.
  if (hi - lo < 200) [lo, hi] = [Math.floor(lo / 100) * 100, Math.ceil(hi / 100) * 100];
  // Une ligne par palier si l'écart le permet, sinon toutes les deux divisions, ou chacune.
  const step = [400, 200].find((s) => Math.floor(hi / s) - Math.ceil(lo / s) >= 2) ?? 100;
  const ticks = [];
  for (let l = Math.max(0, Math.ceil(lo / step) * step); l <= hi; l += step) ticks.push(l);

  // Hauteur de 0 à 1 dans le cadre, depuis le haut, comme `x` depuis la gauche.
  const y = (l) => (hi - l) / (hi - lo);
  curves[id] = { series, y };

  const tickLabel = (l) => {
    const entry = entryAt(l);
    if (l > MASTER) return `${l - MASTER} LP`;
    return l % 400 ? entry.rank : `<span class="tier">${rankLabel({ ...entry, rank: '' })}</span>`;
  };
  const stop = (offset, color, opacity) => `<stop offset="${offset.toFixed(4)}" style="stop-color:${color};stop-opacity:${opacity.toFixed(3)}"/>`;
  // Dégradé vertical : une bande nette par palier, ou la couleur du joueur en duel.
  const stops = (s, opacity) => {
    if (duel) return stop(0, SERIES[s.i], opacity(0)) + stop(1, SERIES[s.i], opacity(1));
    const edges = [hi, ...[...Array(8).keys()].map((n) => n * 400).filter((l) => l > lo && l < hi).reverse(), lo];
    return edges.slice(1).map((bottom, n) => {
      const color = tint(entryAt((edges[n] + bottom) / 2));
      return stop(y(edges[n]), color, opacity(y(edges[n]))) + stop(y(bottom), color, opacity(y(bottom)));
    }).join('');
  };
  const gradient = (name, content) => `<linearGradient id="${id}-${name}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${H}">${content}</linearGradient>`;
  const paths = series.map((s) => ({
    ...s,
    d: smoothPath(s.points.flatMap((p, n) => {
      const before = s.points[n - 1];
      const here = [p.x * W, y(p.l) * H];
      // Après une pause, le rang n'a pas glissé : il a tenu, puis changé d'un coup.
      return duel && before && p.x - before.x > 0.01 ? [[here[0] - 2, y(before.l) * H], here] : [here];
    })),
  }));

  const dateAt = (f) => (duel ? t0 + f * (t1 - t0) : all[Math.round(f * (all.length - 1))].t);
  const times = [0, 1 / 3, 2 / 3, 1].map((f) => [f, dateTime.format(dateAt(f))]);
  const short = t1 - t0 < 4 * 864e5;
  return `
    <figure class="curve" data-curve="${id}">
      <figcaption>Évolution du rang</figcaption>
      <div class="chart">
        <div class="ticks${step === 400 ? ' names' : ''}${ticks.at(-1) > MASTER ? ' lp' : ''}" aria-hidden="true">${ticks.map((l) => `<span style="top:${(y(l) * 100).toFixed(2)}%">${crest(entryAt(l))}${tickLabel(l)}</span>`).join('')}</div>
        <div class="plot">
          <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Évolution du rang, de ${position(low)} à ${position(high)}">
            <defs>${series.map((s) => gradient(`line${s.i}`, stops(s, () => 1)) + gradient(`area${s.i}`, stops(s, (f) => (duel ? 0.2 : 0.32) * (1 - f)))).join('')}</defs>
            <g class="grid">${ticks.map((l) => `<path d="M0,${(y(l) * H).toFixed(1)}H${W}"/>`).join('')}${times.map(([f]) => `<path class="time" d="M${(f * W).toFixed(1)},0V${H}"/>`).join('')}</g>
            ${paths.map((s) => `<path fill="url(#${id}-area${s.i})" d="${s.d}V${H}H${(s.points[0].x * W).toFixed(2)}Z"/>`).join('')}
            ${paths.map((s) => `<path class="line" stroke="url(#${id}-line${s.i})" d="${s.d}"/>`).join('')}
          </svg>
          ${series.map((s) => dot(s, s.points.at(-1), y, duel)).join('')}
          <i class="cross" hidden></i><div class="tip" hidden></div>
        </div>
        <div class="times" aria-hidden="true">${times.map(([, label]) => `<span>${short ? label : label.slice(0, 5)}</span>`).join('')}</div>
      </div>
      ${duel ? `<p class="legend">${series.map((s) => `<span><i class="key s${s.i}"></i>${playerName(s.key)}</span>`).join('')}</p>` : `<dl><div><dt>Pic</dt><dd>${rank(high)}</dd></div><div><dt>Plus bas</dt><dd>${rank(low)}</dd></div></dl>`}
    </figure>`;
}

const MASTER = 2800;
const position = (s) => `${esc(rankLabel(s))} ${s.leaguePoints} LP`;
const dot = (s, p, y, duel) => `<i class="dot" style="left:${p.x * 100}%;top:${y(p.l) * 100}%;background:${duel ? SERIES[s.i] : tint(p)}"></i>`;

/** Infobulle de la courbe : le rang de chacun au relevé le plus proche du curseur. */
function hoverCurve(event) {
  const plot = event.target.closest?.('.plot');
  const data = curves[plot?.closest('.curve').dataset.curve];
  for (const el of document.querySelectorAll('.cross, .tip')) if (el.parentNode !== plot) el.hidden = true;
  // Hors de la courbe, les pastilles reviennent sur le dernier relevé.
  for (const other of document.querySelectorAll('.plot')) if (other !== plot) moveDots(other, curves[other.closest('.curve').dataset.curve], Infinity);
  if (!data) return;
  const box = plot.getBoundingClientRect();
  const wanted = (event.clientX - box.left) / box.width;
  const { t, x: at } = data.series.flatMap((s) => s.points).reduce((a, b) => (Math.abs(b.x - wanted) < Math.abs(a.x - wanted) ? b : a));
  const [cross, tip] = plot.querySelectorAll('.cross, .tip');
  cross.style.left = `${at * 100}%`;
  tip.style.left = `${at * 100}%`;
  tip.style.transform = `translateX(${-at * 100}%)`;
  tip.innerHTML = `<span class="muted">${dateTime.format(t)}</span>${data.series.map((s) => {
    // Le rang tient jusqu'au relevé suivant : c'est le dernier connu qui compte.
    const known = s.points.findLast((p) => p.t <= t);
    const mark = data.series.length > 1 ? `<i class="key s${s.i}"></i>` : '';
    return `<span>${mark}${known ? rank(known) : '–'}</span>`;
  }).join('')}`;
  moveDots(plot, data, t);
  cross.hidden = tip.hidden = false;
}

function moveDots(plot, data, t) {
  if (!data || plot.at === t) return;
  plot.at = t;
  plot.querySelectorAll('.dot').forEach((el, n) => {
    const s = data.series[n];
    const known = s.points.findLast((p) => p.t <= t);
    el.hidden = !known;
    if (known) el.outerHTML = dot(s, known, data.y, plot.closest('.curve').querySelector('.legend'));
  });
}

/** Un bilan par ligne. Mêmes colonnes d'un tableau à l'autre : ils se lisent d'une traite. */
const statTable = (title, rows) => `
  <div class="scroll"><table class="stats">
    <thead><tr><th class="left">${title}</th><th>Parties</th><th>Winrate</th><th>KDA</th></tr></thead>
    <tbody>${rows.map((s) => `
      <tr><td class="left">${s.label}</td><td>${s.games}</td><td>${winrate(s)}</td><td>${fr(s.kda, 2)}</td></tr>`).join('')}</tbody>
  </table></div>`;

/** Bilans par poste, seul ou en duo, et par moment de la journée. */
function habits(games) {
  const groups = [
    ['Poste', (g) => POSTES[g.role]],
    // duo null = partie archivée avant ce suivi : on ne sait pas.
    ['Équipe', (g) => (g.duo == null ? null : g.duo ? 'En duo' : 'Seul')],
    ['Moment', (g) => MOMENTS[Math.floor(Number(parisHour.format(g.t)) / 6)]],
  ];
  return groups
    .map(([title, keyOf]) => [title, breakdown(games, keyOf).map((s) => ({ ...s, label: s.key }))])
    .filter(([, rows]) => rows.length)
    .map(([title, rows]) => statTable(title, rows)).join('');
}

/** Une partie sur la page de son joueur : l'essentiel en tête de cellule, le détail dessous. */
function playerGameRow(g) {
  const lp = g.lpn === 1 && g.lp != null ? `${signed(g.lp)} LP` : '';
  return `
    <tr class="${g.w ? 'won' : 'lost'}">
      <td class="left"><span class="champ-cell">${champ(g.c)}<span>${esc(state.data.champions[g.c]?.name ?? g.c)}<small>${dateTime.format(g.t)}</small></span></span></td>
      <td class="left ${g.w ? 'win' : 'loss'}"><b>${g.w ? 'Victoire' : 'Défaite'}</b><small>${lp}</small></td>
      <td><b>${g.k} / ${g.d} / ${g.a}</b><small>${fr((g.k + g.a) / Math.max(1, g.d), 2)} KDA</small></td>
      <td class="opt">${g.cs ?? '–'}<small>${g.dur ? `${fr(g.cs / (g.dur / 60))} / min` : ''}</small></td>
      <td class="opt">${g.dur ? clock(g.dur) : '–'}</td>
      <td class="opt"><b>${fr(g.mvp)}</b></td>
    </tr>`;
}

function renderPlayer(r) {
  const { key } = r;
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

  $('#joueur').innerHTML = `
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
    <div class="fiche-grid">
      <div>
        ${curve('fiche', [r])}
        ${r.games ? `
        <h3>Dernières parties</h3>
        <div class="scroll"><table class="games">
          <thead><tr><th class="left">Champion</th><th class="left">Résultat</th><th>K / D / A</th><th class="opt">CS</th><th class="opt">Durée</th><th class="opt">Note</th></tr></thead>
          <tbody>${r.list.slice(-15).reverse().map(playerGameRow).join('')}</tbody>
        </table></div>` : '<p class="empty">Aucune partie sur cette période.</p>'}
      </div>
      ${r.games ? `<div>
        <h3>Champions</h3>
        ${statTable('Champion', r.champions.slice(0, 8).map((c) => ({ ...c, winrate: c.wins / c.games, label: champ(c.id, true) })))}
        <h3>Habitudes</h3>
        ${habits(r.list)}
      </div>` : ''}
    </div>`;
}

function render() {
  build();
  const { data } = state;
  const players = state.day ? state.rows.filter((r) => r.games).length : state.rows.length;
  const hours = Math.round(state.games.reduce((sum, g) => sum + (g.dur ?? 0), 0) / 3600);
  $('#chips').innerHTML = [
    `<b>${players}</b> joueur${players > 1 ? 's' : ''}`,
    `<b>${state.games.length}</b> partie${state.games.length > 1 ? 's' : ''}`,
    `<b>${hours}</b> h de jeu`,
    data.seasonStart && !state.day ? `depuis le <b>${dateOnly.format(data.seasonStart)}</b>` : '',
    `mis à jour à <b>${dateTime.format(data.generatedAt).slice(-5)}</b>`,
  ].filter(Boolean).map((chip) => `<span>${chip}</span>`).join('');
  $('[data-period="0"]').textContent = data.seasonStart ? 'Saison' : 'Tout';
  renderPodium();
  renderBoard();
  renderHistory();
  renderChampions();
  renderDuel();
  renderRecords();
  if (state.day) renderDaily();

  // Un joueur demandé dans l'URL prend la place de l'onglet.
  const player = state.rows.find((r) => r.key === params().get('joueur'));
  const view = player ? 'joueur' : state.tab;
  if (player) renderPlayer(player);
  for (const section of document.querySelectorAll('main > section')) section.hidden = section.id !== view;
  for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-pressed', b.dataset.tab === view);
  $('#podium').hidden = view !== 'classement';
  $('.periods').hidden = view === 'daily';
  $('.day-pick').hidden = view !== 'daily';
  document.title = player ? `${riotId(player.key)[0]} – Duo Daily` : TITLE;
}

/** Applique l'URL à la page. Tout y est modifiable à la main : rien n'est cru sur parole. */
function route() {
  if (!state.data) return;
  const q = params();
  const tabs = [...document.querySelectorAll('[data-tab]')];
  const tab = tabs.find((b) => b.dataset.tab === q.get('vue')) ?? tabs[0];
  const periods = [...document.querySelectorAll('[data-period]')];
  const period = periods.find((b) => b.dataset.period === q.get('periode')) ?? periods[0];
  for (const b of periods) b.setAttribute('aria-pressed', b === period);
  state.tab = tab.dataset.tab;

  const known = (name, ok) => (ok(q.get(name)) ? q.get(name) : '');
  const isPlayer = (key) => state.data.players.some((p) => p.key === key);
  // Aller-retour par Date : une date impossible n'en revient pas identique.
  state.wantedDay = known('jour', (v) => new Date(v).toJSON()?.slice(0, 10) === v);
  state.period = Number(period.dataset.period);
  state.shown = 100;
  state.filters = {
    fj: known('fj', isPlayer),
    fc: known('fc', (id) => Object.hasOwn(state.data.champions, id ?? '')),
    fr: known('fr', (v) => v === 'v' || v === 'd'),
  };
  state.duel = [q.get('a'), q.get('b')];
  render();
}

async function load() {
  try {
    const res = await fetch('api/data');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const first = !state.data;
    const data = await res.json();
    for (const g of data.matches) g.day = dayOf(g.t);
    state.data = data;
    // Au rafraîchissement, la pagination ne bouge pas.
    if (first) route();
    else render();
  } catch {
    if (!state.data) $('#chips').textContent = 'Données indisponibles pour le moment, nouvelle tentative dans 2 minutes.';
  }
}

document.addEventListener('click', (event) => {
  const el = event.target.closest('a[href^="#"],[data-tab],[data-period],[data-sort],[data-more],[data-copy],[data-day],[data-p]');
  if (!el || !state.data) return;
  const { tab, period, sort, day, p } = el.dataset;

  if (el.matches('a')) {
    // Ctrl, Maj ou molette : le navigateur ouvre l'onglet lui-même.
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    go(el.getAttribute('href'));
    scrollTo(0, 0);
  } else if (tab) {
    go(link({ vue: tab === 'classement' ? '' : tab, joueur: '' }));
  } else if (period !== undefined) {
    go(link({ periode: period === '0' ? '' : period }));
  } else if (day) {
    go(link({ jour: day }));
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
      .catch(() => prompt('Lien de la page', location.href));
  } else if (p) {
    go(toPlayer(p));
    scrollTo(0, 0);
  }
});

document.addEventListener('change', (event) => {
  const { name, value } = event.target;
  if (!event.target.matches('select, input') || !state.data) return;
  // Date en cours de frappe (année 0002…) : attendre qu'elle soit complète.
  if (!event.target.validity.valid) return;
  // Choisir le joueur d'en face échange les deux côtés du duel.
  const [a, b] = ['a', 'b'].map((n) => $(`select[name="${n}"]`));
  if (event.target === a || event.target === b) {
    const other = event.target === a ? b : a;
    return go(link({ [name]: value, [other.name]: other.value === value ? event.target.before : other.value }));
  }
  go(link({ [name]: value }));
});
document.addEventListener('pointermove', hoverCurve);
document.addEventListener('pointerdown', hoverCurve);
window.addEventListener('popstate', route);

load();
setInterval(load, 120_000);
