// Checks the schedule behind the test build's corner pictures (src/tracker/hud-sample.js) without Electron and without the game.
const assert = require('assert');
const { Schedule, cropCorner, MAX_PER_SESSION, FAST_COUNT, FAST_MS, SLOW_MS, RETRY_MS, ASK_TIMEOUT_MS, ARMED_MS } = require('../src/tracker/hud-sample');

let count = 0;
function test(name, fn) {
  fn();
  count++;
  console.log(`ok - ${name}`);
}

test('the first question comes at once, a picture only after a yes', () => {
  const s = new Schedule();
  assert.strictEqual(s.step(0), 'ask');
  assert.strictEqual(s.step(100), null);
  s.answered(true, 200);
  assert.strictEqual(s.step(300), 'take');
  s.taken(300);
  assert.strictEqual(s.count, 1);
  assert.strictEqual(s.step(300 + FAST_MS - 1), null);
  assert.strictEqual(s.step(300 + FAST_MS), 'ask');
});

test('game not in front: no picture, asks again after the retry time', () => {
  const s = new Schedule();
  assert.strictEqual(s.step(0), 'ask');
  s.answered(false, 50);
  assert.strictEqual(s.step(RETRY_MS), null);
  assert.strictEqual(s.step(50 + RETRY_MS), 'ask');
  assert.strictEqual(s.count, 0);
});

test('an answer that never comes: gives up after the timeout and asks later', () => {
  const s = new Schedule();
  assert.strictEqual(s.step(0), 'ask');
  assert.strictEqual(s.step(ASK_TIMEOUT_MS), null);
  assert.strictEqual(s.step(ASK_TIMEOUT_MS + 1), null);
  assert.strictEqual(s.step(ASK_TIMEOUT_MS + 1 + RETRY_MS), 'ask');
});

test('a late answer after the timeout is ignored', () => {
  const s = new Schedule();
  s.step(0);
  s.step(ASK_TIMEOUT_MS + 10);
  s.answered(true, ASK_TIMEOUT_MS + 20);
  assert.strictEqual(s.step(ASK_TIMEOUT_MS + 30), null);
});

test('a yes without a frame in time is dropped (the game may have left the front meanwhile)', () => {
  const s = new Schedule();
  s.step(0);
  s.answered(true, 10);
  assert.strictEqual(s.step(10 + ARMED_MS + 1), null);
  assert.strictEqual(s.step(10 + ARMED_MS + 1 + RETRY_MS), 'ask');
  assert.strictEqual(s.count, 0);
});

test('fast at first, then one a minute, and never more than the cap', () => {
  const s = new Schedule();
  let now = 0;
  const times = [];
  while (times.length < MAX_PER_SESSION + 5) {
    const act = s.step(now);
    if (act === 'ask') s.answered(true, now);
    else if (act === 'take') {
      s.taken(now);
      times.push(now);
    }
    now += 100;
    if (now > 1e7) break;
  }
  assert.strictEqual(times.length, MAX_PER_SESSION);
  assert.strictEqual(times[1] - times[0] >= FAST_MS, true);
  assert.strictEqual(times[FAST_COUNT] - times[FAST_COUNT - 1] >= SLOW_MS, true);
  assert.strictEqual(times[FAST_COUNT - 1] - times[FAST_COUNT - 2] < SLOW_MS, true);
});

test('cropCorner: a quarter of the width, a third of the height, taken from the top-left', () => {
  const w = 1280;
  const h = 720;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    data[i] = x % 256;
    data[i + 1] = y % 256;
    data[i + 2] = x < 320 && y < 240 ? 255 : 0;
    data[i + 3] = 255;
  }
  const c = cropCorner({ data, width: w, height: h });
  assert.strictEqual(c.width, 320);
  assert.strictEqual(c.height, 240);
  assert.strictEqual(c.data.length, 320 * 240 * 4);
  // everything in it comes from the corner (blue marks the corner), nothing from further right or lower
  for (let i = 2; i < c.data.length; i += 4) assert.strictEqual(c.data[i], 255);
  assert.strictEqual(c.data[(5 * 320 + 7) * 4], 7);
  assert.strictEqual(c.data[(5 * 320 + 7) * 4 + 1], 5);
  assert.strictEqual(cropCorner({ data: new Uint8ClampedArray(40 * 40 * 4), width: 40, height: 40 }), null);
});

console.log(`${count} tests passed`);
