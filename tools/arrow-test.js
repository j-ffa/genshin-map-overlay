// Testet die Pfeil-Erkennung (src/tracker/player-arrow.js).
//   node tools/arrow-test.js                  künstliche Pfeile auf Kartenbildern + Gegenprobe ohne Pfeil
//   node tools/arrow-test.js a.png b.png      echte Screenshots der großen Karte: gefundene Position
// Optionen: --count 40  --seed 1  --cache <Ordner mit den Kacheln>
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');
const { DataStore } = require('../src/data/store');
const TILESET = require('../src/data/tileset');
const PlayerArrow = require('../src/tracker/player-arrow');
const Hud = require('../src/shared/hud');
const { createRenderer } = require('./synth');

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const files = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
const cacheDir = opt('cache', path.join(process.env.APPDATA || '.', 'Genshin Map Overlay', 'cache'));

async function loadCv() {
  const mod = require('@techstark/opencv-js');
  if (typeof mod.then === 'function') return mod;
  if (mod.Mat) return mod;
  return new Promise((resolve) => { mod.onRuntimeInitialized = () => resolve(mod); });
}

// Pfeilkopf wie im Spiel: türkis, innen ein dunklerer Winkel; angle in Radiant, size ≈ halbe Länge
function drawArrow(cv, mat, cx, cy, angle, size) {
  const rot = ([x, y]) => [cx + (x * Math.cos(angle) - y * Math.sin(angle)) * size, cy + (x * Math.sin(angle) + y * Math.cos(angle)) * size];
  const poly = (pts, color) => {
    const flat = pts.map(rot).flatMap(([x, y]) => [Math.round(x), Math.round(y)]);
    const m = cv.matFromArray(pts.length, 1, cv.CV_32SC2, flat);
    const v = new cv.MatVector();
    v.push_back(m);
    cv.fillPoly(mat, v, color);
    v.delete();
    m.delete();
  };
  poly([[1, 0], [-0.9, -1], [-0.5, 0], [-0.9, 1]], new cv.Scalar(0, 236, 255, 255));
  poly([[0.45, 0], [-0.4, -0.35], [-0.15, 0], [-0.4, 0.35]], new cv.Scalar(0, 170, 250, 255));
}

// Teleporter-Kern: kleine türkise Raute (gemessen ≈ 18×10 px bei 720 p, 120 Pixel bei 857 p)
function drawGem(cv, mat, cx, cy, size) {
  const pts = [[0, -0.55], [1, 0], [0, 0.55], [-1, 0]].flatMap(([x, y]) => [Math.round(cx + x * size), Math.round(cy + y * size)]);
  const m = cv.matFromArray(4, 1, cv.CV_32SC2, pts);
  const v = new cv.MatVector();
  v.push_back(m);
  cv.fillPoly(mat, v, new cv.Scalar(0, 230, 255, 255));
  v.delete();
  m.delete();
}

async function realImages() {
  for (const file of files) {
    const png = PNG.sync.read(fs.readFileSync(file));
    const found = PlayerArrow.find(png.data, png.width, png.height, Hud.trackerRects(png.width, png.height));
    console.log(`${path.basename(file)} (${png.width}×${png.height}): ${found ? `Pfeil bei ${found.x.toFixed(1)}, ${found.y.toFixed(1)} (${found.area} Pixel, ${found.w}×${found.h})` : 'kein Pfeil'}`);
  }
}

async function synthetic() {
  const cv = await loadCv();
  const store = new DataStore(cacheDir, TILESET, opt('server', 'https://genshin-map-overlay.pages.dev'));
  const { renderView } = createRenderer(store);
  const data = await store.loadMarkers();
  let seed = Number(opt('seed', 1));
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const W = 1280;
  const H = 720;
  const count = Number(opt('count', 40));
  let hit = 0;
  let maxErr = 0;
  let falseHits = 0;
  let missed = 0;
  for (let k = 0; k < count; k++) {
    const i = Math.floor(rand() * data.markers.count);
    const s = 2 ** (-1.5 + rand() * 2.5);
    const view = await renderView(cv, data.markers.x[i], data.markers.y[i], s, W, H);
    const exclude = Hud.trackerRects(W, H);
    // Gegenprobe: nur Karte (mit ein paar Teleporter-Kernen), darf nichts finden
    const plain = view.mat.clone();
    for (let g = 0; g < 8; g++) drawGem(cv, plain, rand() * W, rand() * H, 8 + rand() * 1.5);
    const none = PlayerArrow.find(plain.data, W, H, exclude);
    if (none) falseHits++;
    plain.delete();
    // Pfeil an zufälliger Stelle außerhalb der Bedienelemente, beliebig gedreht
    let ax;
    let ay;
    do {
      ax = 80 + rand() * (W - 160);
      ay = 80 + rand() * (H - 160);
    } while (exclude.some(([x0, y0, x1, y1]) => ax > x0 - 40 && ax < x1 + 40 && ay > y0 - 40 && ay < y1 + 40));
    const size = 16 + rand() * 10;
    drawArrow(cv, view.mat, ax, ay, rand() * Math.PI * 2, size);
    for (let g = 0; g < 6; g++) drawGem(cv, view.mat, rand() * W, rand() * H, 8 + rand() * 1.5);
    const found = PlayerArrow.find(view.mat.data, W, H, exclude);
    view.mat.delete();
    if (!found) {
      missed++;
      console.log(`#${k}: Pfeil nicht gefunden (Größe ${size.toFixed(1)})`);
      continue;
    }
    const err = Math.hypot(found.x - ax, found.y - ay);
    maxErr = Math.max(maxErr, err);
    if (err <= size * 0.5) hit++;
    else console.log(`#${k}: falsche Stelle, Fehler ${err.toFixed(1)} px (Größe ${size.toFixed(1)})`);
  }
  console.log(`\nErgebnis: ${hit}/${count} richtig, ${missed} nicht gefunden, größter Fehler ${maxErr.toFixed(1)} px, ${falseHits} Fehlfunde ohne Pfeil`);
  if (hit < count || falseHits) process.exitCode = 1;
}

(files.length ? realImages() : synthetic()).catch((err) => {
  console.error(err);
  process.exit(1);
});
