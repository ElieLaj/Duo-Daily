export const fr = (n, digits = 1) => n == null ? '–' : n.toFixed(digits).replace('.', ',');
export const pct = n => n == null ? '–' : Math.round(n * 100) + ' %';
export const signed = n => n == null ? '–' : (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n);
export const tone = n => n > 0 ? 'win' : n < 0 ? 'loss' : '';
export const clock = s => s ? Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') : '–';
export const kda = g => [g.k, g.d, g.a].map(v => v ?? '–').join(' / ');
export const plural = (n, name) => n + ' ' + name + (n > 1 ? 's' : '');
export const lpText = r => r.lp == null ? '–' : signed(r.lp) + ' LP';
export function coverage(r) {
  if (!r.games || r.measuredGames === r.games) return '';
  if (!r.measuredGames) return r.splitBatch ? 'Relevé incomplet' : 'Non mesuré';
  return r.measuredGames + '/' + r.games + (r.measuredGames > 1 ? ' mesurées' : ' mesurée');
}
export const nameOf = key => key.split('#')[0];
export const dateTime = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
export const dateOnly = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' });
export const dayLong = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
