import assert from 'node:assert/strict';
import test from 'node:test';

const HOUR = 3600 * 1000;
const tick = () => new Promise((resolve) => setImmediate(resolve));

/** Module neuf, horloge simulee et faux CDN dont `cdn.reply` choisit la reponse. */
async function setup(t) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-23T12:00:00Z') });
  t.mock.method(console, 'warn', () => {});
  const catalog = (name) => ({ data: { Ahri: { id: 'Ahri', name, image: { full: 'Ahri.png' } } } });
  const cdn = { calls: 0, reply: async () => catalog('Ahri') };
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).includes('versions.json')) return { ok: true, json: async () => ['16.24.1'] };
    cdn.calls++;
    const body = await cdn.reply();
    return { ok: true, json: async () => body };
  });
  const { getChampion } = await import(`../src/champions.js?test=${encodeURIComponent(t.name)}`);
  return { cdn, catalog, getChampion, advance: (ms) => t.mock.timers.tick(ms) };
}

const down = async () => {
  throw new Error('CDN en panne');
};

test('une panne au demarrage ne coute qu un essai, puis un autre apres cinq minutes', async (t) => {
  const { cdn, catalog, getChampion, advance } = await setup(t);
  cdn.reply = down;

  for (const id of ['Ahri', 'Zed', 'Lux']) {
    assert.deepEqual(await getChampion(id), { id, name: id, iconUrl: null });
  }
  assert.equal(cdn.calls, 1);

  advance(5 * 60 * 1000);
  cdn.reply = async () => catalog('Ahri');
  await getChampion('Ahri');
  await tick();
  assert.equal(cdn.calls, 2);
  assert.match((await getChampion('Ahri')).iconUrl, /Ahri\.png$/);
});

test('sert l ancien catalogue sans attendre pendant la mise a jour', async (t) => {
  const { cdn, catalog, getChampion, advance } = await setup(t);
  cdn.reply = async () => catalog('Ancien');
  assert.equal((await getChampion('Ahri')).name, 'Ancien');

  advance(24 * HOUR);
  let answer;
  cdn.reply = () => new Promise((resolve) => { answer = resolve; });
  // Le CDN n'a pas encore repondu : ces appels aboutissent quand meme.
  assert.equal((await getChampion('Ahri')).name, 'Ancien');
  assert.equal((await getChampion('Ahri')).name, 'Ancien');
  await tick();
  assert.equal(cdn.calls, 2);

  answer(catalog('Nouveau'));
  await tick();
  assert.equal((await getChampion('Ahri')).name, 'Nouveau');
});

test('garde l ancien catalogue si la mise a jour echoue', async (t) => {
  const { cdn, catalog, getChampion, advance } = await setup(t);
  cdn.reply = async () => catalog('Ancien');
  await getChampion('Ahri');

  advance(24 * HOUR);
  cdn.reply = down;
  await getChampion('Ahri');
  await tick();
  assert.equal((await getChampion('Ahri')).name, 'Ancien');
  assert.equal(cdn.calls, 2);
});

test('des appels simultanes au demarrage partagent un seul telechargement', async (t) => {
  const { cdn, getChampion } = await setup(t);
  const champions = await Promise.all(Array.from({ length: 5 }, () => getChampion('Ahri')));
  assert.ok(champions.every((c) => c.iconUrl));
  assert.equal(cdn.calls, 1);
});
