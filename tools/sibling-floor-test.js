// Prüft die Wahl zwischen Stockwerken an derselben Stelle auf der großen Karte (src/tracker/sibling-floor.js) an einem echten Bild:
// "Abandoned Laboratory: Ruin Outskirts" (Fontaine), Ebene B2 = floor:116 im Spiel gewählt; der Abgleich der Karte nennt das
// abgedunkelte B1 (floor:115); in shays Log vom 27.12. wählte er dort floor:78 (Fontaines Tiefe, 12 Inlier). Die Figur steht auf dem
// Bild von floor:116.
//   node tools/sibling-floor-test.js [--cache dir]
const fs = require('fs');
const path = require('path');
const jpeg = require('jpeg-js');
const { PNG } = require('pngjs');
const { DataStore } = require('../src/data/store');
const TILESET = require('../src/data/tileset');
const SiblingFloor = require('../src/tracker/sibling-floor');
const PlayerArrow = require('../src/tracker/player-arrow');
const Hud = require('../src/shared/hud');

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const store = new DataStore(opt('cache', path.join(process.env.APPDATA || '.', 'Genshin Map Overlay', 'cache')), TILESET, 'https://genshin-map-overlay.pages.dev');
const registry = store.layers;
// Abbildung Karte → Bild, wie der Matcher sie auf diesem Bild findet (Vollbild, ganze Auflösung; er wählt dort floor:115)
const VIEW = { s: 5.818122679065485, tx: -6105103.580779362, ty: -6087650.676884787 };

(async () => {
  const sample = jpeg.decode(fs.readFileSync(path.join(__dirname, 'samples', 'bigmap', 'ruin-outskirts-layer.jpg')), { useTArray: true, formatAsRGBA: true });
  const shot = { data: sample.data, width: sample.width, height: sample.height };
  // wie im Tracker: nur die Bedienelemente des Spiels sind ausgenommen (die Leiste rechts ist es nicht)
  const exclude = Hud.trackerRects(shot.width, shot.height);
  const found = PlayerArrow.find(shot.data, shot.width, shot.height, exclude);
  if (!found) throw new Error('Pfeil nicht gefunden');
  const arrow = { x: (found.x - VIEW.tx) / VIEW.s, y: (found.y - VIEW.ty) / VIEW.s };
  const pixels = new Map();
  for (const key of ['floor:115', 'floor:116', 'floor:117', 'floor:78']) {
    const index = registry.indexOfKey(key);
    const png = PNG.sync.read(Buffer.from(await store.floorImage(index)));
    pixels.set(index, { data: png.data, width: png.width, height: png.height });
  }
  const dimmed = { data: Uint8ClampedArray.from(shot.data), width: shot.width, height: shot.height };
  for (let i = 0; i < dimmed.data.length; i += 4) for (let c = 0; c < 3; c++) dimmed.data[i + c] *= 0.65;
  const idx = (key) => registry.indexOfKey(key);
  const cases = [
    { name: 'B1 gewählt, Figur auf B2, B2 hell', voted: 'floor:115', inliers: 25, expect: 'floor:116' },
    { name: 'Abgleich mit 59 Inliern (noch unsicher)', voted: 'floor:115', inliers: 59, expect: 'floor:116' },
    { name: 'Abgleich mit 60 Inliern (sicher genug)', voted: 'floor:115', inliers: 60, expect: null },
    { name: 'B2 gewählt (richtig)', voted: 'floor:116', inliers: 25, expect: null },
    { name: 'sicherer Abgleich (120 Inlier)', voted: 'floor:115', inliers: 120, expect: null },
    { name: 'alles gedimmt (Bild 35 % dunkler)', voted: 'floor:115', inliers: 25, shot: dimmed, expect: null },
    { name: 'Figur 200 Kartenpixel weiter', voted: 'floor:115', inliers: 25, arrow: { x: arrow.x + 200, y: arrow.y }, expect: null },
    { name: 'floor:78 gewählt (wie in shays Log), 12 Inlier', voted: 'floor:78', inliers: 12, expect: 'floor:116' },
    { name: 'floor:78 gewählt, Bild gedimmt', voted: 'floor:78', inliers: 12, shot: dimmed, expect: null },
    { name: 'floor:78 gewählt, Figur 200 Kartenpixel weiter', voted: 'floor:78', inliers: 12, arrow: { x: arrow.x + 200, y: arrow.y }, expect: null },
    { name: 'kein Pfeil', voted: 'floor:115', inliers: 25, arrow: null, expect: null },
  ];
  let failed = 0;
  console.log(`Pfeil bei ${arrow.x.toFixed(1)}, ${arrow.y.toFixed(1)}`);
  for (const c of cases) {
    const res = SiblingFloor.decide({
      layers: registry,
      voted: idx(c.voted),
      inliers: c.inliers,
      view: VIEW,
      shot: c.shot || shot,
      arrow: c.arrow === undefined ? arrow : c.arrow,
      exclude,
      pixels: (i) => pixels.get(i) || null,
    });
    const got = res && res.layer !== null ? registry.layers[res.layer].key : null;
    const ok = got === c.expect;
    if (!ok) failed++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${c.name.padEnd(40)} → ${got || 'bleibt'}${res && res.reason ? ` (${res.reason}${res.ratio !== undefined ? `, hell ${res.ratio.toFixed(2)} gegen ${res.votedRatio === null ? 'nicht im Bild' : res.votedRatio.toFixed(2)}` : ''})` : ''}`);
  }
  console.log(failed ? `\n${failed} Fall/Fälle falsch` : '\nalle Fälle ok');
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
