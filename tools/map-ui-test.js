// Checks the detector for the big map's zoom slider (src/tracker/map-ui.js) against left-edge strips of real pictures of the
// map (tools/samples/mapui, from shay's game: Ancient Sacred Mountain, Enkanomiya, Fontaine, Fortress of Meropide) and against
// frames that must not count: no map, the strips at the wrong place, noise.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');
const MapUi = require('../src/tracker/map-ui');

let count = 0;
function test(name, fn) {
  fn();
  count++;
  console.log(`ok - ${name}`);
}

const dir = path.join(__dirname, 'samples', 'mapui');
const strips = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).map((f) => ({ name: f, png: PNG.sync.read(fs.readFileSync(path.join(dir, f))) }));
assert(strips.length >= 8, 'sample strips missing');

let seed = 5;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

// An RGBA frame of the given size with the strip pasted at (x, y); the rest is dark noise (dark: the world at night, a menu)
function frame(strip, width, height, x = 0, y = 0, scale = 1) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const v = 20 + Math.floor(rand() * 30);
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  if (!strip) return data;
  const w = Math.round(strip.width * scale);
  const h = Math.round(strip.height * scale);
  for (let yy = 0; yy < h; yy++) {
    for (let xx = 0; xx < w; xx++) {
      const px = x + xx;
      const py = y + yy;
      if (px < 0 || py < 0 || px >= width || py >= height) continue;
      const sx = Math.min(strip.width - 1, Math.floor(xx / scale));
      const sy = Math.min(strip.height - 1, Math.floor(yy / scale));
      const s = (sy * strip.width + sx) * 4;
      const d = (py * width + px) * 4;
      data[d] = strip.data[s];
      data[d + 1] = strip.data[s + 1];
      data[d + 2] = strip.data[s + 2];
    }
  }
  return data;
}

test('every real map picture is seen, with both diamonds', () => {
  for (const { name, png } of strips) {
    const data = frame(png, 1280, 720);
    assert.strictEqual(MapUi.diamonds(data, 1280, 720), 2, name);
    assert(MapUi.detect(data, 1280, 720), name);
  }
});

test('also at the picture sizes of other window shapes (16:10, ultrawide, small window)', () => {
  // the interface scales with the height of the window and hangs on the left edge
  for (const height of [540, 549, 600, 800]) {
    const scale = height / 720;
    for (const { name, png } of strips) {
      const data = frame(png, 1280, height, 0, 0, scale);
      assert(MapUi.detect(data, 1280, height), `${name} at ${height}`);
    }
  }
});

test('no map: noise, flat colours, dark and bright frames', () => {
  assert(!MapUi.detect(frame(null, 1280, 720), 1280, 720));
  for (const v of [0, 40, 128, 230, 255]) {
    const data = new Uint8Array(1280 * 720 * 4).fill(v);
    assert(!MapUi.detect(data, 1280, 720), `flat ${v}`);
  }
});

test('the strips at the wrong place do not count (icons of the map itself must not fool it)', () => {
  let tried = 0;
  for (const { name, png } of strips) {
    for (let n = 0; n < 60; n++) {
      const x = Math.round((rand() - 0.5) * 500);
      const y = Math.round((rand() - 0.5) * 500);
      if (Math.abs(x) < 10 && (Math.abs(y) < 10 || Math.abs(Math.abs(y) - 128) < 10)) continue;
      assert(!MapUi.detect(frame(png, 1280, 720, x, y), 1280, 720), `${name} moved by ${x}, ${y}`);
      tried++;
    }
  }
  assert(tried > 400);
});

test('only one diamond is not the map screen', () => {
  // the top half of a strip with the lower half blanked
  for (const { name, png } of strips) {
    const half = { width: png.width, height: png.height, data: new Uint8Array(png.data) };
    for (let y = 360; y < half.height; y++) for (let x = 0; x < half.width; x++) half.data.fill(30, (y * half.width + x) * 4, (y * half.width + x) * 4 + 3);
    const data = frame(half, 1280, 720);
    assert.strictEqual(MapUi.diamonds(data, 1280, 720), 1, name);
    assert(!MapUi.detect(data, 1280, 720), name);
  }
});

test('too small a picture says no, and does not read outside the frame', () => {
  assert(!MapUi.detect(new Uint8Array(64 * 36 * 4), 64, 36));
  assert(!MapUi.detect(new Uint8Array(0), 0, 0));
});

console.log(`${count} tests passed`);
