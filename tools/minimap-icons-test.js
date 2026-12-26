// Minimap-Verfolgung mit Overlay-Symbolen im Bild („In Screenshots sichtbar“) und bewegter Spielfigur.
//   node tools/minimap-icons-test.js [--icons 40] [--speed 0.5] [--latency 2] [--frames 150] [--cache dir]
// Die Spielfigur läuft über die Oberfläche. Das „Overlay“ zeichnet feste Weltmarker auf die Minimap, und zwar an der
// zuletzt gemeldeten Position des Trackers (um --latency Bilder verzögert, wie in der App). Verglichen werden:
//   ohne Symbole (Einstellung aus) · Symbole im Bild, nicht ausgeblendet · Symbole im Bild, ausgeblendet (wie die App meldet)
// Ausgabe je Fall: Anteil verfolgter Bilder, mittlerer und größter Fehler in Bildschirmpixeln der Minimap.
const path = require('path');
const { DataStore } = require('../src/data/store');
const TILESET = require('../src/data/tileset');
const MinimapCore = require('../src/tracker/minimap-core');
const { createRenderer } = require('./synth');

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const cacheDir = opt('cache', path.join(process.env.APPDATA || '.', 'Genshin Map Overlay', 'cache'));
const iconCount = Number(opt('icons', 40));
const speed = Number(opt('speed', 0.5));
const latency = Number(opt('latency', 2));
const frames = Number(opt('frames', 150));
const store = new DataStore(cacheDir, TILESET, opt('server', 'https://genshin-map-overlay.pages.dev'));
const registry = store.layers;
const G = MinimapCore.GEOMETRY;
const SCALE = 1.2;
const ICON = 16;

async function loadCv() {
  const mod = require('@techstark/opencv-js');
  if (typeof mod.then === 'function') return mod;
  if (mod.Mat) return mod;
  return new Promise((resolve) => { mod.onRuntimeInitialized = () => resolve(mod); });
}

(async () => {
  const cv = await loadCv();
  const surface = createRenderer(store);
  const start = { x: 1048900, y: 1046300 };
  // Weltmarker im Umkreis des Wegs
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const markers = [];
  for (let i = 0; i < iconCount; i++) markers.push({ x: start.x - 100 + rnd() * (200 + frames * speed), y: start.y - 100 + rnd() * 200 });

  const render = async (layer, cx, cy, scale, size) => {
    const view = await surface.renderView(cv, cx, cy, scale, size, size);
    const img = { data: Uint8ClampedArray.from(view.mat.data), width: size, height: size };
    view.mat.delete();
    return img;
  };
  async function cornerView(x, y) {
    const cx = x + (G.corner.w / 2 - G.cx) / SCALE;
    const cy = y + (G.corner.h / 2 - G.cy) / SCALE;
    const view = await surface.renderView(cv, cx, cy, SCALE, G.corner.w, G.corner.h);
    const out = { data: Uint8ClampedArray.from(view.mat.data), width: G.corner.w, height: G.corner.h };
    view.mat.delete();
    return out;
  }
  // Overlay zeichnet Symbole an der Position pos (unten Mitte am Markerpunkt, wie overlay.js) in die Ecke
  function drawIcons(corner, pos) {
    const rects = [];
    for (const m of markers) {
      const x = G.cx + (m.x - pos.x) * SCALE;
      const y = G.cy + (m.y - pos.y) * SCALE;
      if (Math.hypot(x - G.cx, y - G.cy) > 98 + ICON / 2) continue;
      const x0 = Math.round(x - ICON / 2);
      const y0 = Math.round(y - ICON);
      for (let yy = 0; yy < ICON; yy++) {
        for (let xx = 0; xx < ICON; xx++) {
          const px = x0 + xx;
          const py = y0 + yy;
          if (px < 0 || py < 0 || px >= corner.width || py >= corner.height) continue;
          const edge = xx === 0 || yy === 0 || xx === ICON - 1 || yy === ICON - 1;
          const o = (py * corner.width + px) * 4;
          corner.data[o] = edge ? 250 : 235;
          corner.data[o + 1] = edge ? 245 : 140;
          corner.data[o + 2] = edge ? 235 : 40;
        }
      }
      rects.push(x0, y0, ICON, ICON);
    }
    return rects;
  }

  async function run(mode) {
    const tracker = new MinimapCore.MinimapTracker(cv, render, { layers: registry, waitRender: true });
    tracker.start(start.x, start.y, 0, false, 0);
    const reported = []; // gemeldete Positionen je Bild
    let shown = { x: start.x, y: start.y };
    let ok = 0;
    let sum = 0;
    let worst = 0;
    let wrongScale = 0;
    let now = 0;
    const drift = [];
    for (let f = 0; f < frames; f++) {
      const truth = { x: start.x + f * speed, y: start.y + Math.sin(f / 25) * 0.3 * speed * 10 };
      const corner = await cornerView(truth.x, truth.y);
      const lagged = reported.length > latency ? reported[reported.length - 1 - latency] : null;
      const at = lagged || shown;
      let rects = null;
      if (mode !== 'none') rects = drawIcons(corner, at);
      now += 66;
      const res = await tracker.step(corner, now, mode === 'masked' ? rects : null);
      reported.push(res.ok ? { x: res.x, y: res.y } : null);
      if (res.ok) shown = { x: res.x, y: res.y };
      if (!reported[reported.length - 1] && lagged === null) shown = at;
      // Overlay zeigt nichts, solange der Tracker nichts meldet: dann sind auch keine Symbole im Bild
      if (!res.ok) reported[reported.length - 1] = null;
      if (res.ok && f >= 10) {
        const err = Math.hypot(res.x - truth.x, res.y - truth.y) * SCALE;
        ok++;
        if (Math.abs(res.scale - SCALE) > 0.01) wrongScale++;
        sum += err;
        worst = Math.max(worst, err);
        drift.push(err);
      }
    }
    const n = frames - 10;
    const p90 = drift.sort((a, b) => a - b)[Math.floor(drift.length * 0.9)] || 0;
    console.log(`${mode.padEnd(8)} verfolgt ${(100 * ok / n).toFixed(0).padStart(3)} % der Bilder, Fehler mittel ${(ok ? sum / ok : NaN).toFixed(1)} px, 90 % unter ${p90.toFixed(1)} px, größter ${worst.toFixed(1)} px, falscher Zoom in ${wrongScale} Bildern`);
  }
  console.log(`${iconCount} Symbole, Geschwindigkeit ${speed} Kartenpixel/Bild, Verzögerung ${latency} Bilder, ${frames} Bilder`);
  for (const mode of ['none', 'plain', 'masked']) await run(mode);
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
