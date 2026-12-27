// Prüft den Ausweg der Daten (src/data/store.js), wenn der eigene Server fehlt oder eine Quelle verschwindet:
//  - 404 darf eine brauchbare Kopie im Cache nicht durch eine leere Datei ersetzen (Marker, Namen, Manifest)
//  - die Namen kommen aus /api/marker-names.json (Liste je Typ, wie der Suchindex der Website), nicht mehr aus markerNames.json
//  - fehlen die Namen ganz, laden die Marker trotzdem (Typen heißen dann wie ihr Schlüssel)
// Alles gegen eine Attrappe von fetch, ohne Netz.
//   node tools/store-fallback-test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DataStore, namesFromIndex } = require('../src/data/store');
const TILESET = require('../src/data/tileset');

const MARKERS_URL = 'https://game-data.lemonapi.com/gim/markers_all.v5.compressed.json';
const NAMES_URL = 'https://genshin-impact-map.appsample.com/api/marker-names.json';
const SERVER = 'https://example.invalid';

// zwei Marker auf Teyvat (mid 2), IDs als Differenzen: 100 und 105
const MARKERS = {
  encoding: { sort: ['type', 'id'], delta: ['id'] },
  data: { id: [100, 5], type: ['o58', 'o58'], mid: [2, 2], level: [0, 0], lng: [0.5, 0.51], lat: [0.5, 0.52], meta: ['', ''] },
};
const INDEX = {
  o58: ['Treasure Hoarder', '盗宝团', '보물 사냥단', '宝盗団', 'Похитители сокровищ', 'Ladrões de Tesouro', 'Ladrones de Tesoros', 'Pilleur de trésors', 'Schatzräuber'],
};
const LEGACY = { en: { o58: 'Treasure Hoarder (alt)' }, de: { o58: 'Schatzräuber (alt)' } };

let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`);
  if (!ok) failed++;
};

// Antworten je URL; fehlt sie, schlägt der Abruf fehl (offline)
let replies = {};
let calls = [];
global.fetch = async (url) => {
  calls.push(url);
  const r = replies[url];
  if (!r) throw new Error('offline');
  return { ok: r.status >= 200 && r.status < 300, status: r.status, arrayBuffer: async () => Buffer.from(r.body ?? '') };
};
const json = (status, obj) => ({ status, body: JSON.stringify(obj) });
const html404 = { status: 404, body: '<!DOCTYPE html><title>404</title>' };

function setup(serverUrl, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-fallback-'));
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    // älter als jede Frist, damit neu geladen wird
    const old = new Date(Date.now() - 3 * 24 * 3600 * 1000);
    fs.utimesSync(file, old, old);
  }
  calls = [];
  return { dir, store: new DataStore(dir, TILESET, serverUrl) };
}
const read = (dir, rel) => fs.readFileSync(path.join(dir, ...rel.split('/')));

(async () => {
  // Namen umrechnen: Englisch = erster Eintrag, Deutsch = letzter bei 9-10 Einträgen (der Index lässt doppelte weg)
  const n = namesFromIndex({
    ...INDEX,
    short: ['Only English', '仅英文', '영어'],
    ten: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'Zehn'],
    broken: 'x',
    empty: [],
  });
  check('names: english is the first entry', n.en.o58 === 'Treasure Hoarder' && n.en.short === 'Only English' && n.en.ten === 'A', JSON.stringify(n.en));
  check('names: german is the last entry with 9 or 10 entries', n.de.o58 === 'Schatzräuber' && n.de.ten === 'Zehn', JSON.stringify(n.de));
  check('names: no german guessed for short lists', n.de.short === undefined);
  check('names: odd entries skipped', !('broken' in n.en) && !('empty' in n.en));

  // 1. markerNames.json gibt es nicht mehr, marker-names.json schon: Namen ankommen, Marker laden
  let t = setup('', {});
  replies = { [MARKERS_URL]: json(200, MARKERS), [NAMES_URL]: json(200, INDEX) };
  let data = await t.store.loadMarkers({ lang: 'de' });
  check('fallback route: markers load, german name from marker-names.json', data.markers.count === 2 && data.types[0].name === 'Schatzräuber', JSON.stringify(data.types));
  check('fallback route: ids intact', data.markers.id[0] === 100 && data.markers.id[1] === 105, Array.from(data.markers.id).join());
  data = await t.store.loadMarkers({ lang: 'en' });
  check('fallback route: english name', data.types[0].name === 'Treasure Hoarder', data.types[0].name);

  // 2. Namen 404, gute Kopie (drei Tage alt) → bleibt liegen und wird benutzt
  t = setup('', { 'markers.json': MARKERS, 'marker-names.json': INDEX });
  replies = { [MARKERS_URL]: json(200, MARKERS), [NAMES_URL]: html404 };
  data = await t.store.loadMarkers({ lang: 'de' });
  check('names 404 with a good copy: copy kept on disk', read(t.dir, 'marker-names.json').length > 100, `${read(t.dir, 'marker-names.json').length} bytes`);
  check('names 404 with a good copy: markers and names load', data.markers.count === 2 && data.types[0].name === 'Schatzräuber', JSON.stringify(data.types));

  // 3. Marker 404 mit guter Kopie → Kopie bleibt
  t = setup('', { 'markers.json': MARKERS, 'marker-names.json': INDEX });
  replies = { [MARKERS_URL]: html404, [NAMES_URL]: json(200, INDEX) };
  data = await t.store.loadMarkers({ lang: 'de' });
  check('markers 404 with a good copy: copy kept, markers load', read(t.dir, 'markers.json').length > 100 && data.markers.count === 2, `${read(t.dir, 'markers.json').length} bytes`);

  // 4. Namen fehlen ganz (404, nichts im Cache): Marker laden trotzdem
  t = setup('', {});
  replies = { [MARKERS_URL]: json(200, MARKERS), [NAMES_URL]: html404 };
  data = await t.store.loadMarkers({ lang: 'de' });
  check('no names at all: markers still load', data.markers.count === 2 && data.types[0].name === 'o58', JSON.stringify(data.types));

  // 5. Namen offline und nie geladen: Marker laden trotzdem
  t = setup('', {});
  replies = { [MARKERS_URL]: json(200, MARKERS) };
  data = await t.store.loadMarkers({ lang: 'de' });
  check('names offline: markers still load', data.markers.count === 2, JSON.stringify(data.types));

  // 6. Ältere App-Versionen legten names.json (je Sprache) an: als Reserve benutzen, neue Namen gehen vor
  t = setup('', { 'markers.json': MARKERS, 'names.json': LEGACY });
  replies = { [MARKERS_URL]: json(200, MARKERS), [NAMES_URL]: html404 };
  data = await t.store.loadMarkers({ lang: 'de' });
  check('old names.json used when the new file is missing', data.types[0].name === 'Schatzräuber (alt)', JSON.stringify(data.types));
  replies[NAMES_URL] = json(200, INDEX);
  data = await t.store.loadMarkers({ lang: 'de', force: true });
  check('new names win over the old file', data.types[0].name === 'Schatzräuber', JSON.stringify(data.types));
  check('old names.json left alone', JSON.stringify(JSON.parse(read(t.dir, 'names.json'))) === JSON.stringify(LEGACY));

  // 7. Leere names.json einer älteren Version (404 hat sie überschrieben) stört nicht
  t = setup('', { 'markers.json': MARKERS, 'names.json': '' });
  replies = { [MARKERS_URL]: json(200, MARKERS), [NAMES_URL]: html404 };
  data = await t.store.loadMarkers({ lang: 'en' });
  check('empty old names.json ignored', data.markers.count === 2 && data.types[0].name === 'o58', JSON.stringify(data.types));

  // 8. Eigener Server: Manifest 404, gute Kopie davon → Kopie bleibt, Marker kommen weiter von dort
  const manifest = { generatedAt: '2026-11-06T11:24:09.914Z', markers: 'markers/m.json', names: 'markers/n.json' };
  const serverNames = { de: { o58: 'Schatzräuber (Server)' }, en: { o58: 'Treasure Hoarder (server)' } };
  t = setup(SERVER, { 'server/manifest.json': manifest, 'server/markers/m.json': MARKERS, 'server/markers/n.json': serverNames });
  replies = { [`${SERVER}/data/manifest.json`]: html404, [MARKERS_URL]: json(200, MARKERS), [NAMES_URL]: json(200, INDEX) };
  data = await t.store.loadMarkers({ lang: 'de' });
  check('server manifest 404 with a good copy: copy kept', read(t.dir, 'server/manifest.json').length > 50, `${read(t.dir, 'server/manifest.json').length} bytes`);
  check('server manifest 404 with a good copy: data from the server files', data.types[0].name === 'Schatzräuber (Server)' && !calls.includes(MARKERS_URL), JSON.stringify(data.types));

  // 9. Kein 404-Merker verloren: ohne Kopie wird 404 weiter als "gibt es nicht" gemerkt (Symbole, Kacheln)
  t = setup('', {});
  replies = { 'https://example.invalid/x.png': html404 };
  const missing = await t.store.fetchCached('https://example.invalid/x.png', path.join(t.dir, 'x.png'));
  check('404 without a copy: null, remembered as empty file', missing === null && fs.statSync(path.join(t.dir, 'x.png')).size === 0);

  console.log(failed ? `\n${failed} FAILED` : '\nall ok');
  process.exit(failed ? 1 : 0);
})();
