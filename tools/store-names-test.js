// Prüft die Namenskorrektur in src/data/store.js (NAME_FIXES): Typ o8 (alle Schreine der Tiefe) heißt in den Server-Daten „Mondstadt“.
//  - der falsche Name wird ersetzt (en und de), der Schlüssel o8 und die Marker-IDs bleiben
//  - liefert die Quelle später einen richtigen Namen, gilt der
//  - andere Typen bleiben, wie sie sind
//   node tools/store-names-test.js
const { decodeMarkers, namesFromIndex } = require('../src/data/store');

let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`);
  if (!ok) failed++;
};

// drei Marker auf Teyvat (mid 2), IDs als Differenzen: 7, 20, 21
const MARKERS = {
  encoding: { sort: ['type', 'id'], delta: ['id'] },
  data: { id: [7, 13, 1], type: ['o8', 'o8', 'o58'], mid: [2, 2, 2], level: [0, 0, 0], lng: [0.1, 0.2, 0.3], lat: [0.1, 0.2, 0.3], meta: ['', '', ''] },
};
const nameOf = (data, key) => (data.types.find((t) => t.key === key) || {}).name;

// Stand der Server-Daten (pages.dev, 2026-11-06)
const SERVER = { en: { o8: 'Mondstadt', o58: 'Treasure Hoarder' }, de: { o8: 'Mondstadt', o58: 'Schatzräuber' } };
const en = decodeMarkers(MARKERS, SERVER, 'en');
const de = decodeMarkers(MARKERS, SERVER, 'de');
check('en: o8 heißt Shrine of Depths', nameOf(en, 'o8') === 'Shrine of Depths', nameOf(en, 'o8'));
check('de: o8 heißt Schrein der Tiefe', nameOf(de, 'o8') === 'Schrein der Tiefe', nameOf(de, 'o8'));
check('anderer Typ bleibt (en/de)', nameOf(en, 'o58') === 'Treasure Hoarder' && nameOf(de, 'o58') === 'Schatzräuber');
check('Schlüssel o8 und Zahl der Marker bleiben', en.types.some((t) => t.key === 'o8' && t.count === 2));
check('Marker-IDs bleiben', [...en.markers.id].join() === '7,20,21', [...en.markers.id].join());

// fehlt der deutsche Name, greift der englische (falscher Name) und wird ebenfalls ersetzt
const deMissing = decodeMarkers(MARKERS, { en: SERVER.en, de: {} }, 'de');
check('de ohne eigenen Namen: ebenfalls korrigiert', nameOf(deMissing, 'o8') === 'Schrein der Tiefe', nameOf(deMissing, 'o8'));

// Quelle liefert den Typ richtig (so im Live-Index der Website): deren Name gilt, auch wenn er anders lautet
const fixedAtSource = decodeMarkers(MARKERS, { en: { o8: 'Shrine of Depths (all regions)' }, de: { o8: 'Schrein der Tiefe (alle)' } }, 'en');
check('richtiger Name der Quelle bleibt', nameOf(fixedAtSource, 'o8') === 'Shrine of Depths (all regions)', nameOf(fixedAtSource, 'o8'));

// Live-Index der Website (Liste je Typ): o8 kommt dort schon richtig an
const live = namesFromIndex({
  o8: ['Shrine of Depths', '地灵龛', '지령 감실', '地霊壇', 'Усыпальница глубин', 'Santuário das Profundezas', 'Santuario de las Profundidades', 'Sanctuaire des profondeurs', 'Schrein der Tiefe'],
});
const viaLive = decodeMarkers(MARKERS, live, 'de');
check('Live-Index: de Schrein der Tiefe', nameOf(viaLive, 'o8') === 'Schrein der Tiefe', nameOf(viaLive, 'o8'));

process.exit(failed ? 1 : 0);
