import { computed, inject, nextTick, onMounted, onUnmounted, provide, ref, shallowRef } from 'vue';
import { dayOf } from '../stats.js';
import { link, parseRoute, playerRows, seasonData } from './model.js';

const site = Symbol('Duo Daily');
export const useSite = () => inject(site);

export function provideSite() {
  const all = shallowRef(null);
  const hash = ref(location.hash);
  const past = computed(() => new URLSearchParams(hash.value.slice(1)).get('periode') === '2026');
  const data = computed(() => all.value && seasonData(all.value, past.value));
  const now = ref(Date.now());
  const loading = ref(false);
  const error = ref(false);
  const shown = ref(history.state?.shown || 100);
  const route = computed(() => data.value && parseRoute(hash.value, data.value));
  const day = computed(() => route.value.tab === 'daily'
    ? route.value.day || data.value.matches.at(-1)?.day || dayOf(now.value) : '');
  const since = computed(() => route.value.period && !data.value.past ? now.value - route.value.period * 864e5 : 0);
  const games = computed(() => data.value.matches.filter(g => day.value ? g.day === day.value : g.t >= since.value));
  const rows = computed(() => playerRows(data.value, games.value, day.value));
  const player = computed(() => rows.value.find(r => r.key === route.value.player));
  const href = changes => link(changes, hash.value);
  const playerHref = key => link({ joueur: key, periode: route.value.period }, '');

  function savePosition(anchor) {
    history.replaceState({ shown: shown.value, y: scrollY, anchor: anchor?.id }, '');
  }
  async function restore() {
    const saved = history.state;
    shown.value = saved?.shown || 100;
    hash.value = location.hash;
    await nextTick();
    window.scrollTo(0, saved?.y || 0);
    if (saved?.anchor) {
      const target = document.getElementById(saved.anchor);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'nearest' });
    }
  }
  function go(changes, anchor) {
    const url = typeof changes === 'string' ? changes : href(changes);
    if (url === (hash.value || '#')) return;
    savePosition(anchor);
    const previous = route.value.tab;
    history.pushState({}, '', url);
    hash.value = location.hash;
    shown.value = 100;
    if (previous !== route.value.tab) nextTick(() => {
      window.scrollTo(0, 0);
      document.querySelector('main')?.focus({ preventScroll: true });
    });
  }
  // Recliquer sur la colonne déjà triée inverse l'ordre.
  function sortBy(key, current) {
    go({ tri: key, sens: key === current && route.value.dir === -1 ? 'asc' : '' });
  }
  function follow(event) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.defaultPrevented) return;
    const anchor = event.target.closest('a[href^="#"]');
    if (!anchor || !data.value) return;
    event.preventDefault();
    go(anchor.getAttribute('href'), anchor);
  }

  let timer;
  async function load() {
    if (loading.value) return;
    loading.value = true;
    try {
      const res = await fetch('/api/data', { signal: AbortSignal.timeout(45000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const payload = await res.json();
      const first = !all.value;
      now.value = Date.now();
      if (payload.generatedAt !== all.value?.generatedAt) {
        for (const g of payload.matches) g.day = dayOf(g.t);
        all.value = payload;
      }
      error.value = now.value - payload.generatedAt > 240000;
      if (first) await restore();
    } catch {
      error.value = true;
    } finally {
      loading.value = false;
    }
  }
  onMounted(() => {
    history.scrollRestoration = 'manual';
    window.addEventListener('popstate', restore);
    load();
    timer = setInterval(load, 120000);
  });
  onUnmounted(() => {
    window.removeEventListener('popstate', restore);
    clearInterval(timer);
    history.scrollRestoration = 'auto';
  });
  const state = { data, now, day, games, rows, player, since, route, shown, go, sortBy, href, playerHref, follow, load, loading, error };
  provide(site, state);
  return state;
}
