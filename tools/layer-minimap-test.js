// Testet den Ebenenwechsel der Minimap mit künstlichen Minimap-Bildern (Tauchen, Stockwerk).
//   node tools/layer-minimap-test.js [--floor 78] [--cache dir] [--start-on-floor]
// --start-on-floor: Die Minimap startet auf dem Stockwerk (Anker der großen Karte), zeigt aber die Oberfläche
//   (Höhle, in der das Spiel die Minimap nicht umschaltet): sie soll schnell auf die Oberfläche wechseln.
// Die Minimap zeigt erst die Oberfläche, dann das Stockwerk an derselben Stelle (und zurück);
// der Tracker soll die Ebene wechseln und die Figur nicht verlieren.
const path = require('path');
const jpeg = require('jpeg-js');
const { PNG } = require('pngjs');
const { DataStore } = require('../src/data/store');
const TILESET = require('../src/data/tileset');
const MinimapCore = require('../src/tracker/minimap-core');
const { createRenderer, renderFloorView } = require('./synth');

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const cacheDir = opt('cache', path.join(process.env.APPDATA || '.', 'Genshin Map Overlay', 'cache'));
const floorId = Number(opt('floor', 78));
const store = new DataStore(cacheDir, TILESET, opt('server', 'https://genshin-map-overlay.pages.dev'));
const registry = store.layers;
const G = MinimapCore.GEOMETRY;

async function loadCv() {
  const mod = require('@techstark/opencv-js');
  if (typeof mod.then === 'function') return mod;
  if (mod.Mat) return mod;
  return new Promise((resolve) => { mod.onRuntimeInitialized = () => resolve(mod); });
}

(async () => {
  const cv = await loadCv();
  const floorIndex = registry.indexOfKey(`floor:${floorId}`);
  const floor = registry.layers[floorIndex];
  const png = PNG.sync.read(Buffer.from(await store.floorImage(floorIndex)));
  const floorImage = { data: png.data, width: png.width, height: png.height };
  const surface = createRenderer(store);

  // Ansicht für die Minimap-Ecke: Spielfigur bei (cx, cy) der Ecke, scale Bildpixel je Kartenpixel
  async function cornerView(layer, x, y, scale) {
    const cx = x + (G.corner.w / 2 - G.cx) / scale;
    const cy = y + (G.corner.h / 2 - G.cy) / scale;
    const view = layer === 0
      ? await surface.renderView(cv, cx, cy, scale, G.corner.w, G.corner.h)
      : renderFloorView(cv, registry.layers[layer], floorImage, cx, cy, scale, G.corner.w, G.corner.h);
    const out = { data: Uint8ClampedArray.from(view.mat.data), width: G.corner.w, height: G.corner.h };
    view.mat.delete();
    return out;
  }

  const render = async (layer, cx, cy, scale, size) => {
    const view = layer === 0
      ? await surface.renderView(cv, cx, cy, scale, size, size)
      : renderFloorView(cv, registry.layers[layer], floorImage, cx, cy, scale, size, size);
    const img = { data: Uint8ClampedArray.from(view.mat.data), width: size, height: size };
    view.mat.delete();
    return img;
  };

  const log = [];
  const tracker = new MinimapCore.MinimapTracker(cv, render, { layers: registry, waitRender: true, log: (t) => log.push(t) });
  // Start: Mitte des Stockwerk-Bildes, Spielfigur geht langsam nach rechts
  const start = { x: floor.rect.x + floor.rect.w * 0.45, y: floor.rect.y + floor.rect.h * 0.5 };
  const scale = 1.2;
  let now = 0;
  const onFloor = args.includes('--start-on-floor');
  tracker.start(start.x, start.y, now, false, onFloor ? floorIndex : 0);
  const phases = onFloor ? [
    { name: 'Oberfläche (Start Stockwerk)', layer: 0, frames: 30 },
  ] : [
    { name: 'Oberfläche', layer: 0, frames: 20 },
    { name: 'Unterwasser/Stockwerk', layer: floorIndex, frames: 30 },
    { name: 'Oberfläche', layer: 0, frames: 30 },
  ];
  let step = 0;
  let failed = 0;
  for (const phase of phases) {
    let first = null;
    let lastOk = null;
    for (let f = 0; f < phase.frames; f++) {
      const truth = { x: start.x + step * 0.4, y: start.y };
      const corner = await cornerView(phase.layer, truth.x, truth.y, scale);
      now += 66;
      step++;
      const res = await tracker.step(corner, now);
      if (res.ok) {
        const err = Math.hypot(res.x - truth.x, res.y - truth.y) * scale;
        if (res.layer === phase.layer && first === null) first = f;
        lastOk = { f, err, layer: res.layer, corr: res.corr };
      }
    }
    const ok = lastOk && lastOk.layer === phase.layer && lastOk.err < 6;
    if (!ok) failed++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${phase.name.padEnd(22)} richtige Ebene ab Bild ${first === null ? '–' : first}/${phase.frames}, zuletzt: ${lastOk ? `Ebene ${registry.layers[lastOk.layer].key}, Fehler ${lastOk.err.toFixed(1)} px, Korrelation ${lastOk.corr.toFixed(2)}` : 'verloren'}`);
  }
  console.log(log.join('\n'));
  console.log(failed ? `\n${failed} Phase(n) fehlgeschlagen` : '\nalle Phasen ok');
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
