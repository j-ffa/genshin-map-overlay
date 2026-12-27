// Prüft die Minimap-Verfolgung an echten Minimap-Bildern aus dem Spiel (tools/samples/minimap, aus minimap-debug/).
//   node tools/minimap-real-test.js [--cache dir] [--only teil-des-dateinamens,...]
// Jedes Bild ist der Ausschnitt 200×200 um die Spielfigur; samples.json nennt Ebene und Ankerposition, bei der es entstand.
// Die Minimap startet dort auf der Ebene und soll die Figur finden (richtige Ebene, Korrelation ≥ 0,6).
// iconsFrom: Aufnahme mit Overlay-Symbolen auf der Minimap („In Screenshots sichtbar“); die Stellen der Symbole werden aus dem
// Unterschied zu dieser Aufnahme ohne Symbole gebildet (Kästchen 6×6) und wie vom Overlay an den Tracker übergeben.
// Ohne diese Angabe soll dieselbe Aufnahme scheitern (Symbole verfälschen den Vergleich).
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');
const { DataStore } = require('../src/data/store');
const TILESET = require('../src/data/tileset');
const MinimapCore = require('../src/tracker/minimap-core');
const { createRenderer, renderFloorOver } = require('./synth');

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const cacheDir = opt('cache', path.join(process.env.APPDATA || '.', 'Genshin Map Overlay', 'cache'));
const store = new DataStore(cacheDir, TILESET, opt('server', 'https://genshin-map-overlay.pages.dev'));
const registry = store.layers;
const G = MinimapCore.GEOMETRY;
const dir = path.join(__dirname, 'samples', 'minimap');

async function loadCv() {
  const mod = require('@techstark/opencv-js');
  if (typeof mod.then === 'function') return mod;
  if (mod.Mat) return mod;
  return new Promise((resolve) => { mod.onRuntimeInitialized = () => resolve(mod); });
}

(async () => {
  const cv = await loadCv();
  const surface = createRenderer(store);
  // Zusatzkarten haben eigene Kacheln
  const mapRenderers = new Map();
  const rendererFor = (def) => {
    if (def.kind !== 'map') return surface;
    if (!mapRenderers.has(def.key)) mapRenderers.set(def.key, createRenderer(store, { layerKey: def.key, maxZoom: def.map.maxZoom }));
    return mapRenderers.get(def.key);
  };
  const samples = JSON.parse(fs.readFileSync(path.join(dir, 'samples.json'), 'utf8'));
  let failed = 0;
  const only = opt('only', '') ? opt('only').split(',') : null;
  for (const smp of samples) {
    if (only && !only.some((name) => smp.file.includes(name))) continue;
    // layer: Ebene, auf der die Minimap startet; expectLayer: Ebene, die sie finden soll (Standard: dieselbe, sonst Wechsel)
    const startIndex = registry.indexOfKey(smp.layer);
    const index = registry.indexOfKey(smp.expectLayer || smp.layer);
    const def = registry.layers[index];
    // Bilder der Stockwerke, die beim Prüfen gebraucht werden (Start auf einem anderen Stockwerk als dem erwarteten)
    const floorPngs = new Map();
    for (const l of new Set([startIndex, index])) {
      if (registry.layers[l].kind === 'floor') floorPngs.set(l, PNG.sync.read(Buffer.from(await store.floorImage(l))));
    }
    const render = async (layer, cx, cy, scale, size) => {
      const ldef = registry.layers[layer];
      const view = await rendererFor(ldef).renderView(cv, cx, cy, scale, size, size);
      let floorPng = floorPngs.get(layer);
      if (!floorPng && ldef.kind === 'floor') {
        floorPng = PNG.sync.read(Buffer.from(await store.floorImage(layer)));
        floorPngs.set(layer, floorPng);
      }
      if (layer !== 0 && floorPng) {
        // Stockwerk einer Zusatzkarte: allein auf dunklem Grund (wie der Tracker), sonst über der Oberfläche
        if (ldef.parent) view.mat.setTo(new cv.Scalar(0, 0, 0, 255));
        renderFloorOver(cv, ldef, floorPng, cx, cy, scale, view);
      }
      const img = { data: Uint8ClampedArray.from(view.mat.data), width: size, height: size };
      view.mat.delete();
      return img;
    };
    // Minimap-Ecke (420×330): das echte Bild an der Stelle der Minimap, sonst schwarz
    const png = PNG.sync.read(fs.readFileSync(path.join(dir, smp.file)));
    const corner = { data: new Uint8ClampedArray(G.corner.w * G.corner.h * 4), width: G.corner.w, height: G.corner.h };
    for (let i = 3; i < corner.data.length; i += 4) corner.data[i] = 255;
    for (let y = 0; y < 200; y++) {
      for (let x = 0; x < 200; x++) {
        const to = ((G.cy - 100 + y) * G.corner.w + (G.cx - 100 + x)) * 4;
        const from = (y * 200 + x) * 4;
        for (let c = 0; c < 4; c++) corner.data[to + c] = png.data[from + c];
      }
    }
    let icons = null;
    if (smp.iconsFrom) {
      const clean = PNG.sync.read(fs.readFileSync(path.join(dir, smp.iconsFrom)));
      icons = [];
      for (let by = 0; by < 200; by += 6) {
        for (let bx = 0; bx < 200; bx += 6) {
          let hit = false;
          for (let y = by; y < Math.min(200, by + 6) && !hit; y++) {
            for (let x = bx; x < Math.min(200, bx + 6); x++) {
              const p = (y * 200 + x) * 4;
              if (Math.abs(png.data[p] - clean.data[p]) + Math.abs(png.data[p + 1] - clean.data[p + 1]) + Math.abs(png.data[p + 2] - clean.data[p + 2]) > 45) { hit = true; break; }
            }
          }
          if (hit) icons.push(G.cx - 100 + bx, G.cy - 100 + by, 6, 6);
        }
      }
    }
    const log = [];
    const tracker = new MinimapCore.MinimapTracker(cv, render, { layers: registry, waitRender: true, log: (t) => log.push(t) });
    let now = 0;
    // startOffset: Anker neben der Figur (Kartenmitte oder Pfeil liegen oft daneben), Kartenpixel
    const [dx, dy] = smp.startOffset || [0, 0];
    tracker.start(smp.x + dx, smp.y + dy, now, false, startIndex);
    let res = null;
    let first = null;
    for (let f = 0; f < (smp.expectLayer ? 40 : 15); f++) {
      now += 66;
      res = await tracker.step(corner, now, icons);
      if (res.ok && first === null) first = f;
    }
    const ok = res.ok && res.layer === index && res.corr >= 0.6;
    const where = res.ok ? `Ebene ${registry.layers[res.layer].key}, Zoom ${res.scale}, Korrelation ${res.corr.toFixed(2)}, Abstand zum Anker ${Math.hypot(res.x - smp.x, res.y - smp.y).toFixed(1)} Kartenpixel` : `nicht gefunden (Korrelation ${Number.isFinite(res.corr) ? res.corr.toFixed(2) : 'none'})`;
    const expect = smp.expect === 'fail' ? 'bekannt schwach' : '';
    if (!ok && smp.expect !== 'fail') failed++;
    console.log(`${ok ? 'ok  ' : smp.expect === 'fail' ? 'weak' : 'FAIL'} ${(smp.file + (icons ? ' +icons' : '') + (smp.expectLayer ? ` (start ${smp.layer}${smp.startOffset ? ` ${smp.startOffset.join(',')}` : ''})` : '')).padEnd(34)} ${where}${first !== null ? ` ab Bild ${first}` : ''} ${expect}`);
    if (!ok) console.log(log.map((l) => `     ${l}`).join('\n'));
  }
  console.log(failed ? `\n${failed} Bild(er) nicht verfolgt` : '\nalle Bilder verfolgt');
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
