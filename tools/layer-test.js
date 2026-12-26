// Testet die Ebenen-Erkennung mit künstlichen Ansichten (Stockwerke, Zusatzkarten, Oberfläche).
//   node tools/layer-test.js                     je Ebenenart einige Ansichten, global gesucht
//   node tools/layer-test.js --count 6 --seed 3
//   node tools/layer-test.js --only floor:78,enkanomiya
//   node tools/layer-test.js --floors all        jedes Stockwerk einmal, ohne und mit Positionshinweis (wie der Tracker)
//   Optionen: --surface-levels 10,11,12,13,14 (wie die App)  --lsh-bits 15
// Baut dazu eine Referenz aus Teyvat (Stufen 10–12), den Zusatzkarten und allen Stockwerk-Bildern (Cache wie match-test).
const fs = require('fs');
const path = require('path');
const jpeg = require('jpeg-js');
const { PNG } = require('pngjs');
const { DataStore } = require('../src/data/store');
const TILESET = require('../src/data/tileset');
const Layers = require('../src/shared/layers');
const MatcherCore = require('../src/tracker/matcher-core');
const ReferenceBuilder = require('../src/tracker/reference-builder');
const { createRenderer, renderFloorView, distort } = require('./synth');

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const cacheDir = opt('cache', path.join(process.env.APPDATA || '.', 'Genshin Map Overlay', 'cache'));
const serverUrl = opt('server', 'https://genshin-map-overlay.pages.dev');
const surfaceLevels = opt('surface-levels', '10,11,12').split(',').map(Number);
const mapLevels = opt('map-levels', '10,11,12,13').split(',').map(Number);
const floorLevels = opt('floor-levels', '11,12,13,14').split(',').map(Number);
const only = opt('only', '') ? opt('only').split(',') : null;
const count = Number(opt('count', 4));
const W = 1920;
const H = 1080;

let seed = Number(opt('seed', 1));
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

const store = new DataStore(cacheDir, TILESET, serverUrl);
const registry = store.layers;

async function loadCv() {
  const mod = require('@techstark/opencv-js');
  if (typeof mod.then === 'function') return mod;
  if (mod.Mat) return mod;
  return new Promise((resolve) => { mod.onRuntimeInitialized = () => resolve(mod); });
}

const decodeJpeg = (bytes) => (bytes ? jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true }).data : null);
const decodePng = (bytes) => {
  const png = PNG.sync.read(Buffer.from(bytes));
  return { data: png.data, width: png.width, height: png.height };
};

const timer = () => {
  const t = Date.now();
  return () => `${((Date.now() - t) / 1000).toFixed(1)} s`;
};

async function buildReferences(cv) {
  const parts = [];
  let done = timer();
  process.stdout.write('Teyvat laden …');
  await store.prefetchTiles(surfaceLevels, () => {});
  const cache = new Map();
  const surfaceTile = async (z, x, y) => {
    const key = `${z}/${x}/${y}`;
    if (!cache.has(key)) cache.set(key, decodeJpeg(await store.tile(z, x, y)));
    return cache.get(key);
  };
  parts.push(await ReferenceBuilder.build(cv, TILESET, surfaceLevels, surfaceTile, null, null, 0));
  console.log(` ${parts[0].count} Merkmale (${done()})`);

  for (const layer of registry.layers.filter((l) => l.kind === 'map' && !args.includes('--skip-maps'))) {
    done = timer();
    const content = await store.prefetchLayerTiles(layer.key, mapLevels, () => {});
    const set = Layers.tileset(layer.map);
    const mapCache = new Map();
    const tile = async (z, x, y) => {
      const key = `${z}/${x}/${y}`;
      if (!mapCache.has(key)) mapCache.set(key, decodeJpeg(await store.tile(z, x, y, layer.key)));
      return mapCache.get(key);
    };
    const ref = await ReferenceBuilder.build(cv, set, mapLevels, tile, null, null, layer.index);
    parts.push(ref);
    console.log(`${layer.name}: ${content.length} Kacheln, ${ref.count} Merkmale (${done()})`);
  }

  done = timer();
  process.stdout.write('Stockwerk-Bilder laden …');
  await store.prefetchFloorImages();
  console.log(` (${done()})`);
  done = timer();
  const floorBlocks = [];
  const floorImages = new Map();
  for (const layer of registry.layers.filter((l) => l.kind === 'floor')) {
    const bytes = await store.floorImage(layer.index);
    if (!bytes || !bytes.length) continue;
    const img = decodePng(bytes);
    floorImages.set(layer.index, img);
    floorBlocks.push(...ReferenceBuilder.buildFloor(cv, layer, img, floorLevels, null));
  }
  const floorRef = MatcherCore.buildReference(floorBlocks);
  parts.push(floorRef);
  console.log(`${floorImages.size} Stockwerke: ${floorRef.count} Merkmale (${done()})`);
  return { ref: MatcherCore.mergeReferences(parts), floorImages };
}

// Ansicht der Ebene `layer`: Mitte + Zoom zufällig im Inhalt
async function renderLayerView(cv, layer, floorImages, data) {
  const points = [];
  for (let i = 0; i < data.markers.count; i++) {
    if (data.markers.layer[i] === layer.index) points.push([data.markers.x[i], data.markers.y[i]]);
  }
  if (layer.kind === 'floor') {
    const img = floorImages.get(layer.index);
    // Zoom so, dass das Bild 60–100 % der Höhe füllt, höchstens der größte Zoom der Karte
    const s = Math.min(4.5, (H * (0.6 + rand() * 0.4)) / layer.rect.h);
    const cx = layer.rect.x + layer.rect.w * (0.3 + rand() * 0.4);
    const cy = layer.rect.y + layer.rect.h * (0.3 + rand() * 0.4);
    return renderFloorView(cv, layer, img, cx, cy, s, W, H);
  }
  const maxZoom = layer.kind === 'map' ? layer.map.maxZoom : 15;
  const { renderView } = createRenderer(store, { layerKey: layer.kind === 'map' ? layer.key : null, maxZoom });
  const [cx, cy] = points.length ? points[Math.floor(rand() * points.length)] : [0, 0];
  const s = 2 ** (-1.5 + rand() * 2);
  return renderView(cv, cx, cy, s, W, H);
}

// Jedes Stockwerk einmal: Suche über alles (global) und mit Positionshinweis nahe der Mitte (Stockwerke in der Nähe)
async function allFloors(cv, matcher, built, data) {
  const floors = registry.layers.filter((x) => x.kind === 'floor' && built.floorImages.has(x.index));
  const stats = { global: 0, hint: 0, either: 0, total: 0, wrongLayer: 0 };
  const failed = [];
  for (const layer of floors) {
    const view = await renderLayerView(cv, layer, built.floorImages, data);
    distort(cv, view.mat, rand);
    forceGroup(matcher, layer);
    const global = matcher.locate(view.mat.data, W, H, null);
    const globalOk = global.ok && global.layer === layer.index && reprojectionError(global, view.truth) < 15;
    // Hinweis: Mitte des Bildschirms (Karte öffnet sich auf der Spielfigur), versetzt um bis zu 150 Kartenpixel
    const cx = (W / 2 - view.truth.tx) / view.truth.s + (rand() - 0.5) * 300;
    const cy = (H / 2 - view.truth.ty) / view.truth.s + (rand() - 0.5) * 300;
    const near = registry.floorsNear(cx, cy, 400, layer.parent);
    const layerOk = new Uint8Array(registry.count);
    for (const index of near) layerOk[index] = 1;
    const hint = matcher.locate(view.mat.data, W, H, null, false, null, { layerOk, x: cx, y: cy, radius: Infinity, exclude: [[0, 0, 0.23, 0.32]] });
    const hintOk = hint.ok && hint.layer === layer.index && reprojectionError(hint, view.truth) < 15;
    stats.total++;
    if (globalOk) stats.global++;
    if (hintOk) stats.hint++;
    if (globalOk || hintOk) stats.either++;
    if (hint.ok && hint.layer !== layer.index) stats.wrongLayer++;
    if (!hintOk) failed.push(`${layer.key} s=${view.truth.s.toFixed(2)} ${Math.round(layer.rect.w)}x${Math.round(layer.rect.h)} map px, ${near.length} Kandidaten, ${hint.ok ? `falsch: ${registry.layers[hint.layer].key}` : `${hint.inliers}/${hint.pairs} Paare`}`);
    view.mat.delete();
  }
  console.log(`Stockwerke: ${stats.total}; global ${stats.global}, mit Hinweis ${stats.hint}, eines von beiden ${stats.either}, falsche Ebene (Hinweis) ${stats.wrongLayer}`);
  console.log(failed.slice(0, 40).join('\n'));
}

// Der Tracker wechselt die Indizes der Grobsuche ab (jede dritte Suche die Stockwerke der Zusatzkarten); der Test will
// je Ansicht gezielt den richtigen: Stockwerke der Zusatzkarten → zweiter Index, alles andere → erster
function forceGroup(matcher, layer) {
  matcher.o.extraSecondEvery = layer.kind === 'floor' && layer.parent ? 1 : 1e9;
  matcher.extraTurn = 0;
}

function reprojectionError(res, truth) {
  let worst = 0;
  for (const [px, py] of [[0, 0], [W, 0], [0, H], [W, H], [W / 2, H / 2]]) {
    const mx = (px - truth.tx) / truth.s;
    const my = (py - truth.ty) / truth.s;
    worst = Math.max(worst, Math.hypot(res.s * mx + res.tx - px, res.s * my + res.ty - py));
  }
  return worst;
}

(async () => {
  const cv = await loadCv();
  const data = await store.loadMarkers({ lang: 'en' });
  const built = await buildReferences(cv);
  const layerFrames = Uint8Array.from(registry.layers.map((l) => l.frame));
  const layerRelaxed = Uint8Array.from(registry.layers.map((l) => (l.kind === 'floor' ? 1 : 0)));
  const lsh = { bits: Number(opt('lsh-bits', 15)) }; // wie der Tracker (tracker.js installMatcher)
  const layerExtraGroup = Uint8Array.from(registry.layers.map((l) => (l.kind === 'floor' && l.parent ? 1 : 0)));
  const matcher = new MatcherCore.Matcher(cv, built.ref, { globalLevels: [10, 11, 12, 13], layerFrames, layerRelaxed, layerExtraGroup, lsh });

  const picks = [];
  const want = (key) => !only || only.includes(key);
  if (want('teyvat')) picks.push(registry.layers[0]);
  for (const l of registry.layers.filter((x) => x.kind === 'map')) if (want(l.key)) picks.push(l);
  const floors = registry.layers.filter((x) => x.kind === 'floor' && built.floorImages.has(x.index));
  const floorKeys = only ? floors.filter((l) => only.includes(l.key)) : [];
  if (only) picks.push(...floorKeys);
  else {
    // Fontaine unter Wasser immer, dazu zufällige Stockwerke
    picks.push(registry.layers[registry.indexOfKey('floor:78')]);
    for (let k = 0; k < count * 2; k++) picks.push(floors[Math.floor(rand() * floors.length)]);
  }

  const outDir = opt('out', '');
  if (opt('floors', '') === 'all') {
    await allFloors(cv, matcher, built, data);
    return;
  }
  let ok = 0;
  let total = 0;
  for (const layer of picks) {
    for (let k = 0; k < (layer.kind === 'floor' ? 1 : count); k++) {
      const view = await renderLayerView(cv, layer, built.floorImages, data);
      distort(cv, view.mat, rand);
      forceGroup(matcher, layer);
      const res = matcher.locate(view.mat.data, W, H, null);
      const err = res.s ? reprojectionError(res, view.truth) : Infinity;
      const layerOk = res.ok && res.layer === layer.index;
      const good = layerOk && err < 15;
      total++;
      if (good) ok++;
      const found = registry.layers[res.layer];
      if (args.includes('--hint') && layer.kind === 'floor') {
        const cx = (W / 2 - view.truth.tx) / view.truth.s;
        const cy = (H / 2 - view.truth.ty) / view.truth.s;
        const layerOk = new Uint8Array(registry.count);
        for (const index of registry.floorsNear(cx, cy, 400, layer.parent)) layerOk[index] = 1;
        const hint = matcher.locate(view.mat.data, W, H, null, false, null, { layerOk, x: cx, y: cy, radius: Infinity, exclude: [[0, 0, 0.23, 0.32]] });
        console.log(`     Hinweis: ok=${hint.ok} Ebene ${registry.layers[hint.layer].key} mode=${hint.mode} inliers=${hint.inliers}/${hint.pairs} spread=${hint.spread.map((v) => v.toFixed(2))} s=${hint.s.toFixed(2)} Fehler ${hint.s ? reprojectionError(hint, view.truth).toFixed(1) : '-'} Stimmen ${JSON.stringify(hint.layerInliers)}`);
      }
      console.log(`${good ? 'ok  ' : 'FAIL'} ${layer.key.padEnd(24)} zoom ${view.truth.s.toFixed(2)}  → ${res.ok ? found.key : 'nicht erkannt'}  Fehler ${err.toFixed(1)} px, ${res.inliers}/${res.pairs} Paare, ${res.ms} ms  Stimmen ${JSON.stringify(res.layerInliers)}`);
      if (outDir && !good) {
        fs.mkdirSync(outDir, { recursive: true });
        const png = new PNG({ width: W, height: H });
        png.data.set(view.mat.data);
        fs.writeFileSync(path.join(outDir, `${layer.key.replace(':', '-')}-${k}.png`), PNG.sync.write(png));
      }
      view.mat.delete();
    }
  }
  console.log(`\nErgebnis: ${ok}/${total} richtig erkannt (Ebene und Lage)`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
