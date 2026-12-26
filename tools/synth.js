// Künstliche Kartenbilder aus den Kacheln, für match-test.js und bench-track.js.
const jpeg = require('jpeg-js');

// layerKey: Zusatzkarte (Enkanomiya …) statt Teyvat; maxZoom: feinste Kachelstufe der Karte
function createRenderer(store, { layerKey = null, maxZoom = 15 } = {}) {
  const tileCache = new Map();

  async function tileRgba(z, x, y) {
    const key = `${z}/${x}/${y}`;
    if (tileCache.has(key)) return tileCache.get(key);
    const bytes = await store.tile(z, x, y, layerKey);
    const rgba = bytes ? jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true }).data : null;
    if (tileCache.size > 2500) tileCache.delete(tileCache.keys().next().value);
    tileCache.set(key, rgba);
    return rgba;
  }

  // Ausschnitt um Kartenpunkt cx/cy; s = Bildschirmpixel je Kartenpixel
  async function renderView(cv, cx, cy, s, W, H) {
    const x0 = cx - W / (2 * s);
    const y0 = cy - H / (2 * s);
    const zs = Math.min(maxZoom, Math.max(11, 13 + Math.ceil(Math.log2(s) - 0.25)));
    const srcPerMap = 2 ** (zs - 13);
    const sx0 = x0 * srcPerMap;
    const sy0 = y0 * srcPerMap;
    const sx1 = (x0 + W / s) * srcPerMap;
    const sy1 = (y0 + H / s) * srcPerMap;
    const tx0 = Math.floor(sx0 / 256);
    const ty0 = Math.floor(sy0 / 256);
    const tx1 = Math.floor(sx1 / 256);
    const ty1 = Math.floor(sy1 / 256);
    const mw = (tx1 - tx0 + 1) * 256;
    const mh = (ty1 - ty0 + 1) * 256;
    const mosaic = new cv.Mat(mh, mw, cv.CV_8UC4, new cv.Scalar(0, 0, 0, 255));
    const half = 2 ** (zs - 1);
    const needed = [];
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) needed.push([tx, ty]);
    await Promise.all(needed.map(([tx, ty]) => tileRgba(zs, tx - half, half - ty - 1).catch(() => null)));
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const tile = await tileRgba(zs, tx - half, half - ty - 1).catch(() => null);
        if (!tile) continue;
        for (let row = 0; row < 256; row++) {
          mosaic.data.set(tile.subarray(row * 1024, row * 1024 + 1024), (((ty - ty0) * 256 + row) * mw + (tx - tx0) * 256) * 4);
        }
      }
    }
    const roi = mosaic.roi(new cv.Rect(Math.round(sx0 - tx0 * 256), Math.round(sy0 - ty0 * 256), Math.round(sx1 - sx0), Math.round(sy1 - sy0)));
    const out = new cv.Mat();
    cv.resize(roi, out, new cv.Size(W, H), 0, 0, cv.INTER_AREA);
    roi.delete();
    mosaic.delete();
    return { mat: out, truth: { s, tx: -s * x0, ty: -s * y0 } };
  }

  return { tileRgba, renderView };
}

// Stockwerk-Bild (PNG-Daten, Transparenz = schwarz) im Rechteck layer.rect, Ansicht wie renderView
function renderFloorView(cv, layer, image, cx, cy, s, W, H) {
  const a = (s * layer.rect.w) / image.width;
  const src = new cv.Mat(image.height, image.width, cv.CV_8UC4);
  for (let i = 0; i < image.data.length; i += 4) {
    const alpha = image.data[i + 3] / 255;
    src.data[i] = image.data[i] * alpha;
    src.data[i + 1] = image.data[i + 1] * alpha;
    src.data[i + 2] = image.data[i + 2] * alpha;
    src.data[i + 3] = 255;
  }
  const w = Math.max(1, Math.round(image.width * a));
  const h = Math.max(1, Math.round(image.height * a));
  const scaled = new cv.Mat();
  cv.resize(src, scaled, new cv.Size(w, h), 0, 0, a < 1 ? cv.INTER_AREA : cv.INTER_CUBIC);
  src.delete();
  const out = new cv.Mat(H, W, cv.CV_8UC4, new cv.Scalar(0, 0, 0, 255));
  // Bildschirm = s * (Karte - c) + Mitte
  const left = Math.round(s * (layer.rect.x - cx) + W / 2);
  const top = Math.round(s * (layer.rect.y - cy) + H / 2);
  const x0 = Math.max(0, left);
  const y0 = Math.max(0, top);
  const x1 = Math.min(W, left + w);
  const y1 = Math.min(H, top + h);
  if (x1 > x0 && y1 > y0) {
    const from = scaled.roi(new cv.Rect(x0 - left, y0 - top, x1 - x0, y1 - y0));
    const to = out.roi(new cv.Rect(x0, y0, x1 - x0, y1 - y0));
    from.copyTo(to);
    from.delete();
    to.delete();
  }
  scaled.delete();
  return { mat: out, truth: { s, tx: -s * cx + W / 2, ty: -s * cy + H / 2 } };
}

// Spielähnlicher machen: Farbstich, Rauschen, UI-Balken, Symbole. rand() → [0, 1)
function distort(cv, mat, rand) {
  const W = mat.cols;
  const H = mat.rows;
  const d = mat.data;
  const gain = [0.8 + rand() * 0.4, 0.8 + rand() * 0.4, 0.8 + rand() * 0.4];
  const offset = -20 + rand() * 40;
  for (let i = 0; i < d.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const v = d[i + c] * gain[c] + offset + (rand() - 0.5) * 18;
      d[i + c] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
  const dark = new cv.Scalar(20, 24, 32, 255);
  cv.rectangle(mat, new cv.Point(0, 0), new cv.Point(Math.round(W * 0.05), H), dark, -1);
  cv.rectangle(mat, new cv.Point(Math.round(W * 0.88), Math.round(H * 0.2)), new cv.Point(W, Math.round(H * 0.8)), dark, -1);
  cv.rectangle(mat, new cv.Point(0, 0), new cv.Point(W, Math.round(H * 0.06)), dark, -1);
  for (let k = 0; k < 60; k++) {
    const p = new cv.Point(Math.round(rand() * W), Math.round(rand() * H));
    const color = new cv.Scalar(150 + rand() * 105, 150 + rand() * 105, 150 + rand() * 105, 255);
    cv.circle(mat, p, 9 + Math.round(rand() * 8), color, -1);
    cv.circle(mat, p, 4, new cv.Scalar(30, 30, 30, 255), -1);
  }
}

// Wie die App (renderRegion): das Stockwerk-Bild mit seiner Transparenz über der Oberfläche (surfaceView = renderView-Ergebnis)
function renderFloorOver(cv, layer, image, cx, cy, s, surfaceView) {
  const out = surfaceView.mat;
  const W = out.cols;
  const H = out.rows;
  const a = (s * layer.rect.w) / image.width;
  const src = new cv.Mat(image.height, image.width, cv.CV_8UC4);
  src.data.set(image.data);
  const w = Math.max(1, Math.round(image.width * a));
  const h = Math.max(1, Math.round(image.height * a));
  const scaled = new cv.Mat();
  cv.resize(src, scaled, new cv.Size(w, h), 0, 0, a < 1 ? cv.INTER_AREA : cv.INTER_CUBIC);
  src.delete();
  const left = Math.round(s * (layer.rect.x - cx) + W / 2);
  const top = Math.round(s * (layer.rect.y - cy) + H / 2);
  const x0 = Math.max(0, left);
  const y0 = Math.max(0, top);
  const x1 = Math.min(W, left + w);
  const y1 = Math.min(H, top + h);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const si = ((y - top) * w + (x - left)) * 4;
      const di = (y * W + x) * 4;
      const al = scaled.data[si + 3] / 255;
      for (let c = 0; c < 3; c++) out.data[di + c] = scaled.data[si + c] * al + out.data[di + c] * (1 - al);
    }
  }
  scaled.delete();
  return surfaceView;
}

module.exports = { createRenderer, renderFloorView, renderFloorOver, distort };
