// Baut die fertige Referenz der Zusatzebenen (Zusatzkarten + Stockwerke) und packt sie für den Installer:
//   node tools/build-layer-ref.js [--cache <Ordner>] [--out src/data/layers.ref.gz]
// Die App fände sie sonst erst beim ersten Start selbst, das dauert einige Minuten. Gleiche Teile und Verfahren wie
// im Tracker (Layers.pieces, ReferenceBuilder.buildPiece); passt der Schlüssel (Hash von layers.json und Stufen) nicht
// mehr, ignoriert die App die Datei und baut selbst. Wird im Windows-Workflow vor dem Paketieren ausgeführt.
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const jpeg = require('jpeg-js');
const { PNG } = require('pngjs');
const { DataStore } = require('../src/data/store');
const TILESET = require('../src/data/tileset');
const Layers = require('../src/shared/layers');
const MatcherCore = require('../src/tracker/matcher-core');
const ReferenceBuilder = require('../src/tracker/reference-builder');
const RAW = require('../src/data/layers.json');

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const cacheDir = opt('cache', path.join(os.tmpdir(), 'genshin-map-overlay-layer-cache'));
const out = opt('out', path.join(__dirname, '..', 'src', 'data', 'layers.ref.gz'));
const serverUrl = opt('server', 'https://genshin-map-overlay.pages.dev');

async function loadCv() {
  const mod = require('@techstark/opencv-js');
  if (typeof mod.then === 'function') return mod;
  if (mod.Mat) return mod;
  return new Promise((resolve) => { mod.onRuntimeInitialized = () => resolve(mod); });
}

(async () => {
  const t0 = Date.now();
  const since = () => `${((Date.now() - t0) / 1000).toFixed(0)} s`;
  const cv = await loadCv();
  const store = new DataStore(cacheDir, TILESET, serverUrl);
  const registry = store.layers;
  const pieces = Layers.pieces(registry, RAW);

  console.log(`Kacheln und Stockwerk-Bilder laden (${cacheDir}) …`);
  for (const piece of pieces.filter((p) => p.kind === 'map')) {
    const key = piece.layers[0].key;
    const content = await store.prefetchLayerTiles(key, Layers.MAP_LEVELS, () => {});
    console.log(`  ${key}: ${content.length} Kacheln (${since()})`);
  }
  await store.prefetchFloorImages(() => {});
  console.log(`  Stockwerk-Bilder (${since()})`);

  const io = {
    tile: async (z, x, y, layerKey) => {
      const bytes = await store.tile(z, x, y, layerKey);
      return bytes ? jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true }).data : null;
    },
    floorImage: async (index) => {
      const bytes = await store.floorImage(index);
      if (!bytes || !bytes.length) return null;
      const png = PNG.sync.read(Buffer.from(bytes));
      return { data: png.data, width: png.width, height: png.height };
    },
  };

  const parts = [];
  for (const piece of pieces) {
    const t = Date.now();
    const ref = await ReferenceBuilder.buildPiece(cv, piece, io, { maps: Layers.MAP_LEVELS, floors: Layers.FLOOR_LEVELS }, null, null);
    parts.push(ref);
    console.log(`  ${piece.id}: ${ref.count} Merkmale (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  }
  const merged = MatcherCore.mergeReferences(parts);
  const key = Layers.referenceKey(RAW);
  const bytes = MatcherCore.serializeReference(merged, { layers: true, layersKey: key, levels: { maps: Layers.MAP_LEVELS, floors: Layers.FLOOR_LEVELS } });
  const packed = zlib.gzipSync(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length), { level: 9 });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, packed);
  console.log(`${merged.count} Merkmale, ${(bytes.length / 1048576).toFixed(1)} MB → ${out} (${(packed.length / 1048576).toFixed(1)} MB gepackt, Schlüssel ${key}, ${since()})`);
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
