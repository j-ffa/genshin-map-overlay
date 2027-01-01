// Checks the detector for the game world's interface (src/tracker/world-ui.js) against top-left strips of real pictures
// (tools/samples/worldui, from shay's game) and against frames that must not count: map, login, white and dark screens, noise,
// the strips at the wrong place.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');
const WorldUi = require('../src/tracker/world-ui');

let count = 0;
function test(name, fn) {
  fn();
  count++;
  console.log(`ok - ${name}`);
}

const dir = path.join(__dirname, 'samples', 'worldui');
const strips = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).map((f) => ({ name: f, png: PNG.sync.read(fs.readFileSync(path.join(dir, f))) }));
const worlds = strips.filter((s) => s.name.startsWith('world-'));
const others = strips.filter((s) => s.name.startsWith('not-'));
assert(worlds.length >= 8 && others.length >= 5, 'sample strips missing');

let seed = 11;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

// Bilinear resize of an RGBA picture (the game's window is not always 720 high: the frame scales with it)
function resize(png, k) {
  const w = Math.round(png.width * k);
  const h = Math.round(png.height * k);
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = Math.min(png.width - 1.001, Math.max(0, (x + 0.5) / k - 0.5));
      const sy = Math.min(png.height - 1.001, Math.max(0, (y + 0.5) / k - 0.5));
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;
      for (let c = 0; c < 4; c++) {
        const at = (xx, yy) => png.data[(yy * png.width + xx) * 4 + c];
        data[(y * w + x) * 4 + c] = Math.round(at(x0, y0) * (1 - fx) * (1 - fy) + at(x0 + 1, y0) * fx * (1 - fy) + at(x0, y0 + 1) * (1 - fx) * fy + at(x0 + 1, y0 + 1) * fx * fy);
      }
    }
  }
  return { width: w, height: h, data };
}

// A frame of the given size with the strip pasted at (x, y) (in frame px); the rest is dark noise
function frame(strip, width, height, x = 0, y = 0) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const v = 20 + Math.floor(rand() * 30);
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  if (!strip) return data;
  for (let yy = 0; yy < strip.height; yy++) {
    for (let xx = 0; xx < strip.width; xx++) {
      const px = x + xx;
      const py = y + yy;
      if (px < 0 || py < 0 || px >= width || py >= height) continue;
      const s = (yy * strip.width + xx) * 4;
      const d = (py * width + px) * 4;
      for (let c = 0; c < 4; c++) data[d + c] = strip.data[s + c];
    }
  }
  return data;
}

test('every in-world picture counts: day, night, cave, forest, bright sky, with and without the overlay drawn in', () => {
  for (const s of worlds) {
    const scores = WorldUi.scores(frame(s.png, 1280, 720), 1280, 720);
    assert(WorldUi.detect(frame(s.png, 1280, 720), 1280, 720), `${s.name}: ${scores.map((v) => v.toFixed(2))}`);
    assert(scores.every((v) => v > 0.6), `${s.name} should match all three pieces: ${scores.map((v) => v.toFixed(2))}`);
  }
});

test('nothing else counts: map, login screen, white screen, dialogue with the interface hidden, update notice', () => {
  for (const s of others) {
    const scores = WorldUi.scores(frame(s.png, 1280, 720), 1280, 720);
    assert(!WorldUi.detect(frame(s.png, 1280, 720), 1280, 720), `${s.name}: ${scores.map((v) => v.toFixed(2))}`);
    assert(scores.every((v) => v < 0.35), `${s.name} is too close: ${scores.map((v) => v.toFixed(2))}`);
  }
});

test('empty, noise and flat frames do not count', () => {
  assert(!WorldUi.detect(frame(null, 1280, 720), 1280, 720));
  const flat = new Uint8Array(1280 * 720 * 4).fill(255);
  assert(!WorldUi.detect(flat, 1280, 720));
  assert(!WorldUi.detect(new Uint8Array(1280 * 720 * 4), 1280, 720));
  const noise = new Uint8Array(1280 * 720 * 4);
  for (let i = 0; i < noise.length; i++) noise[i] = Math.floor(rand() * 256);
  assert(!WorldUi.detect(noise, 1280, 720));
  assert(!WorldUi.detect(new Uint8Array(40 * 40 * 4), 40, 40));
});

test('a window that is not 720 high: the interface scales with the height', () => {
  for (const s of worlds) {
    for (const k of [0.8, 1.125, 1.25, 1.5]) {
      const big = resize(s.png, k);
      const height = Math.round(720 * k);
      const width = Math.round(1280 * k * (k > 1 ? 1 : 1));
      assert(WorldUi.detect(frame(big, width, height), width, height), `${s.name} at ${k}: ${WorldUi.scores(frame(big, width, height), width, height).map((v) => v.toFixed(2))}`);
    }
  }
});

test('a frame of another shape (wider or taller than 16:9) still finds it: everything hangs on the top-left and scales with height', () => {
  const s = worlds[0];
  assert(WorldUi.detect(frame(s.png, 1280, 800), 1280, 800) === false, 'at 800 high the strip is too small: the interface would be 11% bigger');
  const bigger = resize(s.png, 800 / 720);
  assert(WorldUi.detect(frame(bigger, 1280, 800), 1280, 800));
  assert(WorldUi.detect(frame(s.png, 1700, 720), 1700, 720));
});

test('a strip a few pixels off is still found (odd and even), far off it is not', () => {
  const s = worlds.find((w) => w.name === 'world-clean.png');
  for (const [dx, dy] of [[1, 0], [0, 1], [2, 0], [0, 2], [3, 3], [5, 5], [7, 7]]) {
    assert(WorldUi.detect(frame(s.png, 1280, 720, dx, dy), 1280, 720), `${dx},${dy}`);
  }
  for (const [dx, dy] of [[12, 0], [0, 12], [40, 40], [200, 100], [0, 300]]) {
    assert(!WorldUi.detect(frame(s.png, 1280, 720, dx, dy), 1280, 720), `${dx},${dy}`);
  }
});

test('one icon hidden or changed (a game update) does not blind it, two do', () => {
  const s = worlds.find((w) => w.name === 'world-clean.png');
  const copy = () => ({ width: s.png.width, height: s.png.height, data: Uint8Array.from(s.png.data) });
  const wipe = (png, x0, x1) => {
    for (let y = 0; y < png.height; y++) for (let x = x0; x < x1; x++) for (let c = 0; c < 3; c++) png.data[(y * png.width + x) * 4 + c] = 90;
  };
  const noPaimon = copy();
  wipe(noPaimon, 0, 80);
  assert(WorldUi.detect(frame(noPaimon, 1280, 720), 1280, 720));
  const noEye = copy();
  wipe(noEye, 160, 212);
  assert(WorldUi.detect(frame(noEye, 1280, 720), 1280, 720));
  const onlyPaimon = copy();
  wipe(onlyPaimon, 160, 270);
  assert(!WorldUi.detect(frame(onlyPaimon, 1280, 720), 1280, 720));
});

test('nothing else in the pictures counts either: every 16 px shift of every other strip, pasted at the corner', () => {
  let tried = 0;
  for (const s of others) {
    for (let shift = 0; shift < s.png.width - 120; shift += 16) {
      const cut = { width: s.png.width - shift, height: s.png.height, data: new Uint8Array((s.png.width - shift) * s.png.height * 4) };
      for (let y = 0; y < cut.height; y++) for (let x = 0; x < cut.width; x++) for (let c = 0; c < 4; c++) cut.data[(y * cut.width + x) * 4 + c] = s.png.data[(y * s.png.width + x + shift) * 4 + c];
      assert(!WorldUi.detect(frame(cut, 1280, 720), 1280, 720), `${s.name} shifted ${shift}`);
      tried++;
    }
  }
  assert(tried >= 30);
});

// What the tracker grabs for the minimap: the top-left 420 x 330 of the screen, drawn at 1080 units high whatever the screen
// (MinimapCore.GEOMETRY.corner); the interface there is 1.5x a 1280x720 frame
function corner(strip, dx = 0, dy = 0) {
  return frame(strip ? resize(strip, 1.5) : null, 420, 330, dx, dy);
}

test('the minimap corner the tracker grabs anyway is enough: every world picture counts, nothing else does', () => {
  for (const s of worlds) assert(WorldUi.detect(corner(s.png), 420, 330, 1080), `${s.name}: ${WorldUi.scores(corner(s.png), 420, 330, 1080).map((v) => v.toFixed(2))}`);
  let tried = 0;
  for (const s of others) {
    assert(!WorldUi.detect(corner(s.png), 420, 330, 1080), `${s.name}: ${WorldUi.scores(corner(s.png), 420, 330, 1080).map((v) => v.toFixed(2))}`);
    for (let shift = 16; shift < s.png.width - 120; shift += 16) {
      const cut = { width: s.png.width - shift, height: s.png.height, data: new Uint8Array((s.png.width - shift) * s.png.height * 4) };
      for (let y = 0; y < cut.height; y++) for (let x = 0; x < cut.width; x++) for (let c = 0; c < 4; c++) cut.data[(y * cut.width + x) * 4 + c] = s.png.data[(y * s.png.width + x + shift) * 4 + c];
      assert(!WorldUi.detect(corner(cut), 420, 330, 1080), `${s.name} shifted ${shift}`);
      tried++;
    }
  }
  assert(tried >= 30);
  assert(!WorldUi.detect(corner(null), 420, 330, 1080));
  assert(!WorldUi.detect(new Uint8Array(420 * 330 * 4), 420, 330, 1080));
});

test('the corner gives the same verdict as the whole frame for every picture', () => {
  for (const s of strips) assert.strictEqual(WorldUi.detect(corner(s.png), 420, 330, 1080), WorldUi.detect(frame(s.png, 1280, 720), 1280, 720), s.name);
});

test('detect stops early but gives the verdict of the full scores, for every picture, shifted and resized', () => {
  const verdict = (d, w, h, sh) => WorldUi.scores(d, w, h, sh).filter((v) => v >= WorldUi.MIN_SCORE).length >= WorldUi.MIN_PIECES;
  for (const s of strips) {
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [3, 3], [7, 7], [12, 0]]) {
      assert.strictEqual(WorldUi.detect(frame(s.png, 1280, 720, dx, dy), 1280, 720), verdict(frame(s.png, 1280, 720, dx, dy), 1280, 720), `${s.name} at ${dx},${dy}`);
    }
    const big = resize(s.png, 1.125);
    assert.strictEqual(WorldUi.detect(frame(big, 1440, 810), 1440, 810), verdict(frame(big, 1440, 810), 1440, 810), s.name);
  }
});

test('a corner that is too small for the interface says no, and does not read outside the buffer', () => {
  assert(!WorldUi.detect(new Uint8Array(100 * 60 * 4), 100, 60, 1080));
  assert(!WorldUi.detect(new Uint8Array(420 * 30 * 4), 420, 30, 1080));
});

// What it has said over time (Watch): present / gone / neither
const { Watch } = WorldUi;
const feed = (w, samples) => samples.forEach(([hit, t]) => w.sample(hit, t));

test('Watch: nothing said yet, or never seen: not present, and never "gone" (a game whose icons are not found keeps its hints)', () => {
  const w = new Watch();
  assert(!w.present(0) && !w.gone(0));
  feed(w, [[false, 0], [false, 100], [false, 500], [false, 2000]]);
  assert(!w.present(2000));
  assert(!w.gone(2000), 'never seen in this session: no claim that it is gone');
  feed(w, [[true, 2100]]);
  assert(!w.present(2100), 'one hit alone says nothing');
  assert(!w.gone(2100));
});

test('Watch: two hits in a row make it present for 1.5 s; then a run of misses makes it gone', () => {
  const w = new Watch();
  feed(w, [[true, 0], [true, 66]]);
  assert(w.present(66) && !w.gone(66));
  assert(w.present(66 + WorldUi.SEEN_HOLD_MS - 1) && !w.present(66 + WorldUi.SEEN_HOLD_MS));
  feed(w, [[false, 133], [false, 200]]);
  assert(!w.gone(200), 'two misses 67 ms apart are not enough: one dropped frame is not a menu');
  assert(!w.gone(300));
  assert(w.gone(133 + WorldUi.GONE_AFTER_MS), 'misses for 300 ms: gone');
  assert(w.gone(5000));
});

test('Watch: a single hit in a run of misses does not bring it back, two in a row do', () => {
  const w = new Watch();
  feed(w, [[true, 0], [true, 66], [false, 133], [false, 200], [true, 266], [false, 333], [false, 400]]);
  assert(w.gone(450), 'a lone false hit inside a menu');
  feed(w, [[true, 466], [true, 533]]);
  assert(!w.gone(533) && w.present(533));
});

test('Watch: after the map closed or a loading screen ended it is not called gone until the interface had time to fade in', () => {
  const w = new Watch();
  feed(w, [[true, 0], [true, 66], [false, 133], [false, 200], [false, 500]]);
  assert(w.gone(500));
  w.grace(1000);
  assert(!w.gone(1000), 'the map just closed: whatever was said before counts for nothing');
  feed(w, [[false, 1066], [false, 1133], [false, 2000], [false, 2400]]);
  assert(!w.gone(2400), 'still inside the grace time');
  feed(w, [[false, 2600], [false, 2700]]);
  assert(!w.gone(2700));
  assert(w.gone(2600 + WorldUi.GONE_AFTER_MS));
  // and when the interface does come back, all is well
  w.grace(5000);
  feed(w, [[false, 5100], [true, 5200], [true, 5266]]);
  assert(!w.gone(5300) && w.present(5300));
});

test('Watch: reset forgets everything, including that it was ever seen', () => {
  const w = new Watch();
  feed(w, [[true, 0], [true, 66], [false, 133], [false, 500]]);
  assert(w.gone(500));
  w.reset();
  assert(!w.gone(500) && !w.present(500));
  feed(w, [[false, 600], [false, 1200]]);
  assert(!w.gone(1200));
});

console.log(`${count} tests passed`);
