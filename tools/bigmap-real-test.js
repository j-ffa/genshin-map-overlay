// Echte Aufnahmen der großen Karte (tools/samples/bigmap) gegen die Referenz der jeweiligen Zusatzkarte samt ihren Stockwerken.
//   node tools/bigmap-real-test.js [--cache <Ordner>]      (Cache wie layer-test: Kacheln und Stockwerk-Bilder)
//   --full: Referenz wie in der App (Teyvat, alle Zusatzkarten, alle Stockwerke), dauert einige Minuten länger
// Pro Aufnahme: erwartete Ebene, mindestens `minInliers` Inlier. Ohne --full nur die Karte "map" und ihre Stockwerke in der Referenz.
const fs = require('fs');
const path = require('path');
const jpeg = require('jpeg-js');
const { PNG } = require('pngjs');
const { DataStore } = require('../src/data/store');
const TILESET = require('../src/data/tileset');
const Layers = require('../src/shared/layers');
const MatcherCore = require('../src/tracker/matcher-core');
const ReferenceBuilder = require('../src/tracker/reference-builder');

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const cacheDir = opt('cache', path.join(process.env.APPDATA || '.', 'Genshin Map Overlay', 'cache'));
const store = new DataStore(cacheDir, TILESET, 'https://genshin-map-overlay.pages.dev');
const registry = store.layers;
const MAP_LEVELS = [10, 11, 12, 13];
const FLOOR_LEVELS = [11, 12, 13, 14];

async function loadCv() {
  const mod = require('@techstark/opencv-js');
  if (typeof mod.then === 'function') return mod;
  if (mod.Mat) return mod;
  return new Promise((resolve) => { mod.onRuntimeInitialized = () => resolve(mod); });
}

// Referenz einer Zusatzkarte mit ihren Stockwerken (Ebenen-Nummern wie in der Registry); ohne Karte: ganze Referenz wie in der App
async function referenceOf(cv, map) {
  if (!map) return fullReference(cv);
  return mapReference(cv, map, true);
}

const decodeJpeg = (bytes) => (bytes ? jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true }).data : null);

async function mapReference(cv, map, withFloors) {
  await store.prefetchLayerTiles(map.key, MAP_LEVELS, () => {});
  const cache = new Map();
  const tile = async (z, x, y) => {
    const key = `${z}/${x}/${y}`;
    if (!cache.has(key)) {
      const bytes = await store.tile(z, x, y, map.key);
      cache.set(key, bytes ? jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true }).data : null);
    }
    return cache.get(key);
  };
  const parts = [await ReferenceBuilder.build(cv, Layers.tileset(map.map), MAP_LEVELS, tile, null, null, map.index)];
  if (withFloors) {
    const blocks = await floorBlocks(cv, registry.layers.filter((l) => l.kind === 'floor' && l.parent === map.index));
    if (blocks.length) parts.push(MatcherCore.buildReference(blocks));
  }
  return MatcherCore.mergeReferences(parts);
}

async function floorBlocks(cv, floors) {
  const blocks = [];
  for (const floor of floors) {
    const png = PNG.sync.read(Buffer.from(await store.floorImage(floor.index)));
    blocks.push(...ReferenceBuilder.buildFloor(cv, floor, { data: png.data, width: png.width, height: png.height }, FLOOR_LEVELS, null));
  }
  return blocks;
}

async function fullReference(cv) {
  await store.prefetchTiles([10, 11, 12], () => {});
  const cache = new Map();
  const tile = async (z, x, y) => {
    const key = `${z}/${x}/${y}`;
    if (!cache.has(key)) cache.set(key, decodeJpeg(await store.tile(z, x, y)));
    return cache.get(key);
  };
  const parts = [await ReferenceBuilder.build(cv, TILESET, [10, 11, 12], tile, null, null, 0)];
  for (const map of registry.layers.filter((l) => l.kind === 'map')) parts.push(await mapReference(cv, map, false));
  await store.prefetchFloorImages();
  parts.push(MatcherCore.buildReference(await floorBlocks(cv, registry.layers.filter((l) => l.kind === 'floor'))));
  return MatcherCore.mergeReferences(parts);
}

(async () => {
  const cv = await loadCv();
  const dir = path.join(__dirname, 'samples', 'bigmap');
  const samples = JSON.parse(fs.readFileSync(path.join(dir, 'samples.json'), 'utf8'));
  const layerFrames = Uint8Array.from(registry.layers.map((l) => l.frame));
  const layerRelaxed = Uint8Array.from(registry.layers.map((l) => (l.kind === 'floor' ? 1 : 0)));
  const layerExtraGroup = Uint8Array.from(registry.layers.map((l) => (l.kind === 'floor' && l.parent ? 1 : 0)));
  const matchers = new Map();
  let failed = 0;
  for (const sample of samples) {
    const group = args.includes('--full') ? 'all' : sample.map;
    if (!matchers.has(group)) {
      const ref = await referenceOf(cv, group === 'all' ? null : registry.layers[registry.indexOfKey(sample.map)]);
      matchers.set(group, new MatcherCore.Matcher(cv, ref, { globalLevels: MAP_LEVELS, layerFrames, layerRelaxed, layerExtraGroup, lsh: { bits: 15 } }));
    }
    const file = path.join(dir, sample.file);
    const img = /\.png$/i.test(file)
      ? PNG.sync.read(fs.readFileSync(file))
      : jpeg.decode(fs.readFileSync(file), { useTArray: true, formatAsRGBA: true });
    // Wie die App: die Grobsuche wechselt zwischen den Indizes der Zusatzebenen, also bis zu 3 Versuche
    const matcher = matchers.get(args.includes('--full') ? 'all' : sample.map);
    let res = null;
    for (let attempt = 0; attempt < 3 && !(res && res.ok); attempt++) {
      matcher.extraAt = -Infinity;
      res = matcher.locate(img.data, img.width, img.height, null);
    }
    const found = res.ok ? registry.layers[res.layer].key : 'nicht erkannt';
    const good = res.ok && found === sample.layer && res.inliers >= sample.minInliers;
    if (!good) failed++;
    console.log(`${good ? 'ok  ' : 'FAIL'} ${sample.file}: ${found}, ${res.inliers} Inlier, ${res.ms} ms (erwartet ${sample.layer}, mind. ${sample.minInliers})`);
  }
  if (failed) process.exit(1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
