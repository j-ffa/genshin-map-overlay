// Prüft frischere Marker von der Quelle neben dem eigenen Server (src/data/store.js, loadMarkers mit onLive):
//  - der Server liefert sofort, die Quelle kommt im Hintergrund nach (onLive), höchstens einmal je Tag
//  - nach einem Fehlschlag sechs Stunden Pause, kaputte oder zu kleine Antworten werden ignoriert
//  - Namen des Servers bleiben, die Quelle ergänzt nur neue Typen
//  - die Fundliste (found.json) wird nie angefasst, auch IDs, die es in den Daten nicht mehr gibt, bleiben darin
// Alles gegen eine Attrappe von fetch, ohne Netz.
//   node tools/store-live-test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DataStore } = require('../src/data/store');
const { FoundStore } = require('../src/data/found');
const TILESET = require('../src/data/tileset');

const MARKERS_URL = 'https://game-data.lemonapi.com/gim/markers_all.v5.compressed.json';
const NAMES_URL = 'https://genshin-impact-map.appsample.com/api/marker-names.json';
const SERVER = 'https://example.invalid';
const DAY = 24 * 3600 * 1000;

const col = (ids, types) => ({
  encoding: { sort: ['type', 'id'], delta: ['id'] },
  data: {
    id: ids.map((id, i) => (i ? id - ids[i - 1] : id)),
    type: types,
    mid: ids.map(() => 2),
    level: ids.map(() => 0),
    lng: ids.map((_, i) => 0.5 + i / 100),
    lat: ids.map((_, i) => 0.5 + i / 100),
    meta: ids.map(() => ''),
  },
});
// Server: 100 105 110 120; Quelle: 110 weg, 130 neu (neuer Typ o887)
const SERVER_MARKERS = col([100, 105, 110, 120], ['o58', 'o58', 'o58', 'o58']);
const LIVE_MARKERS = col([100, 105, 120, 130], ['o58', 'o58', 'o58', 'o887']);
const SERVER_NAMES = { de: { o58: 'Schatzräuber (Server)' }, en: { o58: 'Treasure Hoarder (server)' } };
const LIVE_INDEX = {
  o58: ['Treasure Hoarder (live)', '盗宝团', '보물 사냥단', '宝盗団', 'Похитители', 'Ladrões', 'Ladrones', 'Pilleur', 'Schatzräuber (live)'],
  o887: ['New Thing', '新', '새', '新しい', 'Новое', 'Novo', 'Nuevo', 'Nouveau', 'Neues Ding'],
};
const MANIFEST = { generatedAt: '2026-11-06T11:24:09.914Z', markers: 'markers/m.json', names: 'markers/n.json' };

let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`);
  if (!ok) failed++;
};

let replies = {};
let calls = [];
global.fetch = async (url) => {
  calls.push(url);
  const r = replies[url];
  if (!r) throw new Error('offline');
  return { ok: r.status >= 200 && r.status < 300, status: r.status, arrayBuffer: async () => Buffer.from(r.body ?? '') };
};
const json = (status, obj) => ({ status, body: JSON.stringify(obj) });
const liveCalls = () => calls.filter((u) => u === MARKERS_URL || u === NAMES_URL).length;
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
const ageFile = (dir, rel, ms) => {
  const t = new Date(Date.now() - ms);
  fs.utimesSync(path.join(dir, ...rel.split('/')), t, t);
};

function setup(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-live-'));
  const put = (rel, content) => {
    const file = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  };
  put('server/manifest.json', MANIFEST);
  put('server/markers/m.json', SERVER_MARKERS);
  put('server/markers/n.json', SERVER_NAMES);
  for (const [rel, content] of Object.entries(files)) put(rel, content);
  calls = [];
  replies = { [`${SERVER}/data/manifest.json`]: json(200, MANIFEST), [MARKERS_URL]: json(200, LIVE_MARKERS), [NAMES_URL]: json(200, LIVE_INDEX) };
  return dir;
}
const store = (dir) => new DataStore(dir, TILESET, SERVER);
const ids = (data) => Array.from(data.markers.id).join();
const nameOf = (data, key) => (data.types.find((t) => t.key === key) || {}).name;
const read = (dir, rel) => fs.readFileSync(path.join(dir, ...rel.split('/')));

(async () => {
  // 1. Server sofort, Quelle im Hintergrund
  let dir = setup();
  let later = null;
  const got = new Promise((resolve) => { later = resolve; });
  let first = await store(dir).loadMarkers({ lang: 'en', onLive: (data) => later(data) });
  check('first call: server data right away', first.source === 'server' && ids(first) === '100,105,110,120', `${first.source} ${ids(first)}`);
  const live = await got;
  check('then the source follows with onLive', live.source === 'live' && ids(live) === '100,105,120,130', `${live.source} ${ids(live)}`);
  check('names of the server stay, the source only adds new types', nameOf(live, 'o58') === 'Treasure Hoarder (server)' && nameOf(live, 'o887') === 'New Thing', JSON.stringify(live.types));
  const de = await store(dir).loadMarkers({ lang: 'de', onLive: () => {} });
  check('german: server name stays, new type from the last entry', nameOf(de, 'o58') === 'Schatzräuber (Server)' && nameOf(de, 'o887') === 'Neues Ding', JSON.stringify(de.types));
  check('one request each for markers and names', calls.filter((u) => u === MARKERS_URL).length === 1 && calls.filter((u) => u === NAMES_URL).length === 1, JSON.stringify(calls));

  // 2. höchstens einmal je Tag: frische Kopie → sofort live, keine Anfrage
  calls = [];
  let called = 0;
  const again = await store(dir).loadMarkers({ lang: 'en', onLive: () => { called++; } });
  await settle();
  check('second start the same day: cached live copy, no request', again.source === 'live' && liveCalls() === 0 && called === 0, `${again.source} ${liveCalls()} ${called}`);

  // 3. Kopie älter als ein Tag, Quelle offline: alte Kopie bleibt, keine Meldung, Pause danach
  ageFile(dir, 'markers.json', 2 * DAY);
  ageFile(dir, 'marker-names.json', 2 * DAY);
  replies = { [`${SERVER}/data/manifest.json`]: json(200, MANIFEST) };
  calls = [];
  called = 0;
  const offline = await store(dir).loadMarkers({ lang: 'en', onLive: () => { called++; } });
  await settle();
  check('source offline: older live copy still used, nothing announced', offline.source === 'live' && called === 0, `${offline.source} ${called}`);
  check('the failed attempt is remembered', fs.existsSync(path.join(dir, 'live-check.json')));
  const askedOnce = liveCalls();
  calls = [];
  await store(dir).loadMarkers({ lang: 'en', onLive: () => { called++; } });
  await settle();
  check('within six hours of a failure the source is not asked again', askedOnce > 0 && liveCalls() === 0, `first ${askedOnce}, then ${liveCalls()}`);
  // Pause vorbei → wieder fragen, Erfolg löscht die Merkdatei
  fs.writeFileSync(path.join(dir, 'live-check.json'), JSON.stringify({ failedAt: Date.now() - 7 * 3600 * 1000 }));
  replies[MARKERS_URL] = json(200, LIVE_MARKERS);
  replies[NAMES_URL] = json(200, LIVE_INDEX);
  calls = [];
  const back = new Promise((resolve) => { later = resolve; });
  await store(dir).loadMarkers({ lang: 'en', onLive: (data) => later(data) });
  await back;
  await settle();
  check('after the pause it asks again; success clears the note', liveCalls() === 2 && !fs.existsSync(path.join(dir, 'live-check.json')), `${liveCalls()}`);

  // 4. kaputte oder zu kleine Antworten werden ignoriert
  for (const [label, reply] of [
    ['html instead of json', { status: 200, body: '<!DOCTYPE html><title>error</title>' }],
    ['too few markers', json(200, col([100], ['o58']))],
    ['404 and no copy', { status: 404, body: '<html>' }],
  ]) {
    dir = setup();
    replies[MARKERS_URL] = reply;
    called = 0;
    const r = await store(dir).loadMarkers({ lang: 'en', onLive: () => { called++; } });
    await settle();
    check(`ignored: ${label}`, r.source === 'server' && called === 0, `${r.source} ${called}`);
  }

  // 5. ohne onLive und ohne force: wie bisher, keine Anfrage an die Quelle
  dir = setup();
  const plain = await store(dir).loadMarkers({ lang: 'en' });
  await settle();
  check('without onLive: server data only, source not asked', plain.source === 'server' && liveCalls() === 0, `${plain.source} ${liveCalls()}`);

  // 6. force wartet auf die Quelle
  dir = setup();
  const forced = await store(dir).loadMarkers({ lang: 'en', force: true });
  check('force waits for the source', forced.source === 'live' && ids(forced) === '100,105,120,130', `${forced.source} ${ids(forced)}`);
  replies[MARKERS_URL] = { status: 500, body: '' };
  ageFile(dir, 'markers.json', 2 * DAY);
  const forcedFail = await store(dir).loadMarkers({ lang: 'en', force: true });
  check('force with the source failing: older live copy', forcedFail.source === 'live', forcedFail.source);

  // 7. eine Kopie, die älter ist als der Stand des Servers, gilt nicht
  dir = setup({ 'markers.json': LIVE_MARKERS, 'marker-names.json': LIVE_INDEX });
  ageFile(dir, 'markers.json', 400 * DAY);
  replies = { [`${SERVER}/data/manifest.json`]: json(200, MANIFEST) };
  const old = await store(dir).loadMarkers({ lang: 'en', onLive: () => {} });
  check('cached copy older than the server snapshot is not used', old.source === 'server', old.source);

  // 8. Fundliste: nie angefasst, unbekannte IDs bleiben
  dir = setup();
  const foundFile = path.join(dir, 'found.json');
  fs.writeFileSync(foundFile, JSON.stringify({ ids: [100, 110, 999999] }));
  const before = read(dir, 'found.json');
  const stamp = fs.statSync(foundFile).mtimeMs;
  const want = new Promise((resolve) => { later = resolve; });
  await store(dir).loadMarkers({ lang: 'en', onLive: (data) => later(data) });
  const fresh = await want;
  check('loading marker data leaves found.json alone', Buffer.compare(before, read(dir, 'found.json')) === 0 && fs.statSync(foundFile).mtimeMs === stamp);
  const known = new Set(fresh.markers.id);
  check('the removed id 110 and an unknown id are not in the live data', !known.has(110) && !known.has(999999));
  const f = new FoundStore(foundFile, { backupDir: path.join(dir, 'backups') });
  f.toggle(130);
  f.flush();
  f.saveNow();
  const saved = JSON.parse(read(dir, 'found.json')).ids.sort((a, b) => a - b);
  check('toggling another marker keeps ids missing from the data in the file', saved.join() === '100,110,130,999999', saved.join());

  console.log(failed ? `\n${failed} FAILED` : '\nall ok');
  process.exit(failed ? 1 : 0);
})();
