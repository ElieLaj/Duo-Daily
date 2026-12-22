import { rankLabel, tierColor } from './rank.js';
import { duos, summarize } from './stats.js';

// En dessous, un ratio ne veut rien dire : 2 victoires sur 2 ne font pas un
// joueur à 100 % de winrate. Ces joueurs passent sous les autres au tri.
const MIN_GAMES = 10;
const RATIOS = new Set(['winrate', 'kda', 'mvp']);
const OPGG = 'https://op.gg/fr/lol/summoners/euw/';

const state = { data: null, period: 0, since: 0, sort: 'ladder', dir: -1, shown: 100, rows: [], games: [] };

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
const hex = (entry) => `#${tierColor(entry).toString(16).padStart(6, '0')}`;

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

function rank(entry) {
  if (!entry) return '<span class="muted">Non classé</span>';
  return `<span class="rank"><i class="dot" style="background:${hex(entry)}"></i>${esc(rankLabel(entry))} <small>${entry.leaguePoints} LP</small></span>`;
}

function winrate(r) {
  if (!r.games) return '–';
  const width = Math.round(r.winrate * 100);
  return `<span class="wr">${pct(r.winrate)}<span class="bar"><i class="${r.winrate >= 0.5 ? 'w' : 'l'}" style="width:${width}%"></i></span></span>`;
}

function group(list) {
  const map = new Map();
  for (const item of list) {
    if (!map.has(item.p)) map.set(item.p, []);
    map.get(item.p).push(item);
  }
  return map;
}

function build() {
  const { data, period } = state;
  state.since = period ? Date.now() - period * 864e5 : 0;
  state.games = data.matches.filter((g) => g.t >= state.since);
  const games = group(state.games);
  const samples = group(data.samples);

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
        samples: auto,
        current,
        ladder: current?.l ?? null,
        peak: all.reduce((best, s) => (!best || s.l > best.l ? s : best), null),
      };
    })
    .filter((r) => r.games || r.current);
}

const COLUMNS = [
  ['ladder', 'Rang', ''],
  ['lp', '± LP', ''],
  ['games', 'Parties', ''],
  ['winrate', 'Winrate', ''],
  ['kda', 'KDA', 'opt'],
  ['mvp', 'Note', 'opt'],
  ['streak', 'Série', 'opt'],
];

function renderBoard() {
  const { sort, dir } = state;
  const bucket = (r) => (r[sort] == null ? 2 : RATIOS.has(sort) && r.games < MIN_GAMES ? 1 : 0);
  const rows = [...state.rows].sort(
    (a, b) => bucket(a) - bucket(b) || dir * (a[sort] - b[sort]) || (b.ladder ?? -1) - (a.ladder ?? -1),
  );

  const head = COLUMNS.map(([key, label, cls]) => {
    const arrow = key === sort ? (dir < 0 ? ' ▾' : ' ▴') : '';
    return `<th class="${cls}"><button data-sort="${key}" class="${key === sort ? 'on' : ''}">${label}${arrow}</button></th>`;
  }).join('');

  const body = rows.map((r, i) => `
    <tr data-p="${esc(r.key)}" class="${bucket(r) ? 'dim' : ''}">
      <td class="pos">${i + 1}</td>
      <td class="left"><button class="player">${r.champions[0] ? champ(r.champions[0].id) : '<span class="champ"></span>'}<span>${playerName(r.key)}</span></button></td>
      <td>${rank(r.current)}</td>
      <td class="${tone(r.lp)}">${r.games ? signed(r.lp) : '–'}</td>
      <td>${r.games}<small> ${r.wins}V ${r.losses}D</small></td>
      <td>${winrate(r)}</td>
      <td class="opt">${fr(r.kda, 2)}</td>
      <td class="opt">${fr(r.mvp)}</td>
      <td class="opt ${tone(r.streak)}">${r.streak ? `${Math.abs(r.streak)} ${r.streak > 0 ? 'V' : 'D'}` : '–'}</td>
      <td class="opt form">${r.form.map((w) => `<i class="${w ? 'w' : 'l'}"></i>`).join('')}</td>
    </tr>`).join('');

  $('#board').innerHTML = rows.length
    ? `<thead><tr><th>#</th><th class="left">Joueur</th>${head}<th class="opt">Forme</th></tr></thead><tbody>${body}</tbody>`
    : '<caption class="empty">Aucune partie sur cette période. Le classement se remplira dès les premières games.</caption>';
}

function gameRow(g, withPlayer) {
  return `
    <tr>
      <td class="muted">${dateTime.format(g.t)}</td>
      ${withPlayer ? `<td class="left"><button class="player" data-p="${esc(g.p)}"><span>${playerName(g.p)}</span></button></td>` : ''}
      <td class="left">${champ(g.c, true)}</td>
      <td><span class="pill ${g.w ? 'w' : 'l'}">${g.w ? 'Victoire' : 'Défaite'}</span></td>
      <td>${g.k}/${g.d}/${g.a}</td>
      <td class="opt">${g.cs ?? '–'}<small> ${g.dur ? fr(g.cs / (g.dur / 60)) : '–'}/min</small></td>
      <td class="opt">${g.dur ? clock(g.dur) : '–'}</td>
      <td class="${g.lpn === 1 && g.lp != null ? tone(g.lp) : 'muted'}">${g.lpn === 1 && g.lp != null ? `${signed(g.lp)} LP` : '–'}</td>
      <td class="opt">${fr(g.mvp)}</td>
    </tr>`;
}

const gameHead = (withPlayer) =>
  `<thead><tr><th>Date</th>${withPlayer ? '<th class="left">Joueur</th>' : ''}<th class="left">Champion</th><th>Résultat</th><th>K/D/A</th><th class="opt">CS</th><th class="opt">Durée</th><th>LP</th><th class="opt">Note</th></tr></thead>`;

function renderHistory() {
  const list = state.games.slice(-state.shown).reverse();
  $('#feed').innerHTML = list.length
    ? `${gameHead(true)}<tbody>${list.map((g) => gameRow(g, true)).join('')}</tbody>`
    : '<caption class="empty">Aucune partie sur cette période.</caption>';
  $('#more').hidden = state.games.length <= state.shown;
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

  $('#cards').innerHTML = cards
    .filter(([, r]) => r)
    .map(([title, r, value, detail]) => `
      <button class="card" data-p="${esc(r.key)}">
        <span class="card-title">${title}</span>
        <span class="card-value">${value(r)}</span>
        <span class="card-player">${playerName(r.key)}</span>
        <span class="muted">${detail(r)}</span>
      </button>`).join('') || '<p class="empty">Pas encore assez de parties pour établir des records.</p>';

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

/** Courbe du rang : un point par changement de position relevé par le bot. */
function curve(samples) {
  const points = samples.filter((s) => s.t >= state.since);
  if (points.length < 2) return '';
  const W = 640;
  const H = 150;
  const pad = 6;
  const t0 = points[0].t;
  const t1 = points.at(-1).t;
  const low = points.reduce((a, b) => (b.l < a.l ? b : a));
  const high = points.reduce((a, b) => (b.l > a.l ? b : a));
  const x = (t) => pad + ((t - t0) / (t1 - t0 || 1)) * (W - 2 * pad);
  const y = (l) => H - pad - ((l - low.l) / (high.l - low.l || 1)) * (H - 2 * pad);
  const label = (s) => `${esc(rankLabel(s))} ${s.leaguePoints} LP`;
  return `
    <figure class="curve">
      <figcaption><span>${label(high)}</span><span class="muted">plus haut</span></figcaption>
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Évolution du rang, de ${label(low)} à ${label(high)}">
        <polyline points="${points.map((s) => `${x(s.t).toFixed(1)},${y(s.l).toFixed(1)}`).join(' ')}" />
      </svg>
      <figcaption><span>${label(low)}</span><span class="muted">${dateOnly.format(t0)} → ${dateOnly.format(t1)}</span></figcaption>
    </figure>`;
}

function openPlayer(key) {
  const r = state.rows.find((row) => row.key === key);
  if (!r) return;
  const [name, tag] = riotId(key);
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
      <div>
        <h2>${esc(name)}<small>#${esc(tag)}</small></h2>
        <p>${rank(r.current)}</p>
        <p class="muted">${r.peak ? `Pic : ${esc(rankLabel(r.peak))} ${r.peak.leaguePoints} LP · ` : ''}<a href="${OPGG}${encodeURIComponent(name)}-${encodeURIComponent(tag)}" target="_blank" rel="noopener noreferrer">Profil op.gg</a></p>
      </div>
    </header>
    <div class="tiles">${tiles.map(([label, value, detail]) => `<div><span class="card-title">${label}</span><b>${value}</b><span class="muted">${detail}</span></div>`).join('')}</div>
    ${curve(r.samples)}
    ${r.champions.length ? `
      <h3>Champions</h3>
      <div class="scroll"><table>
        <thead><tr><th class="left">Champion</th><th>Parties</th><th>Winrate</th><th>KDA</th></tr></thead>
        <tbody>${r.champions.slice(0, 8).map((c) => `
          <tr><td class="left">${champ(c.id, true)}</td><td>${c.games}</td><td>${winrate({ games: c.games, winrate: c.wins / c.games })}</td><td>${fr(c.kda, 2)}</td></tr>`).join('')}
        </tbody>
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
  renderBoard();
  renderHistory();
  renderRecords();
}

async function load() {
  try {
    const res = await fetch('api/data');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.data = await res.json();
    render();
  } catch {
    if (!state.data) $('#chips').textContent = 'Données indisponibles pour le moment, nouvelle tentative dans 2 minutes.';
  }
}

document.addEventListener('click', (event) => {
  const el = event.target.closest('[data-tab],[data-period],[data-sort],[data-more],[data-p]');
  if (!el || !state.data) return;
  const { tab, period, sort, p } = el.dataset;

  if (tab) {
    for (const section of document.querySelectorAll('main > section')) section.hidden = section.id !== tab;
    for (const button of document.querySelectorAll('[data-tab]')) button.setAttribute('aria-pressed', button === el);
  } else if (period !== undefined) {
    state.period = Number(period);
    state.shown = 100;
    for (const button of document.querySelectorAll('[data-period]')) button.setAttribute('aria-pressed', button === el);
    render();
  } else if (sort) {
    state.dir = state.sort === sort ? -state.dir : -1;
    state.sort = sort;
    renderBoard();
  } else if ('more' in el.dataset) {
    state.shown += 100;
    renderHistory();
  } else if (p) {
    openPlayer(p);
  }
});

load();
setInterval(load, 120_000);
