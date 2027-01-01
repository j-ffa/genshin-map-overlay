// Checks the main-process half of the test build's corner pictures (src/hud-sample-main.js): reading the foreground answer, the
// "game in front" decision and the file rules. The PowerShell call itself only runs on Windows.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseForeground, isGameInFront, save } = require('../src/hud-sample-main');

let count = 0;
function test(name, fn) {
  fn();
  count++;
  console.log(`ok - ${name}`);
}

const screen = { x: 0, y: 0, width: 2560, height: 1440 };

test('parseForeground reads the line and refuses anything else', () => {
  assert.deepStrictEqual(parseForeground('GenshinImpact|0|0|2560|1440\r\n'), { name: 'GenshinImpact', left: 0, top: 0, right: 2560, bottom: 1440 });
  assert.deepStrictEqual(parseForeground('chrome|-8|-8|2568|1448'), { name: 'chrome', left: -8, top: -8, right: 2568, bottom: 1448 });
  for (const bad of ['', null, undefined, 'GenshinImpact', 'Exception: boom', 'a|b|c|d|e', 'x|1|2|3']) assert.strictEqual(parseForeground(bad), null);
});

test('only the game, filling the captured screen, counts as in front', () => {
  assert.strictEqual(isGameInFront(parseForeground('GenshinImpact|0|0|2560|1440'), screen), true);
  assert.strictEqual(isGameInFront(parseForeground('YuanShen|0|0|2560|1440'), screen), true);
  assert.strictEqual(isGameInFront(parseForeground('chrome|0|0|2560|1440'), screen), false);
  assert.strictEqual(isGameInFront(parseForeground('GenshinImpactX|0|0|2560|1440'), screen), false);
  assert.strictEqual(isGameInFront(null, screen), false);
  assert.strictEqual(isGameInFront(parseForeground('GenshinImpact|0|0|2560|1440'), null), false);
});

test('a windowed game, or the game on another screen, says no', () => {
  assert.strictEqual(isGameInFront(parseForeground('GenshinImpact|300|200|1580|920'), screen), false);
  assert.strictEqual(isGameInFront(parseForeground('GenshinImpact|2560|0|5120|1440'), screen), false);
  assert.strictEqual(isGameInFront(parseForeground('GenshinImpact|2560|0|5120|1440'), { x: 2560, y: 0, width: 2560, height: 1440 }), true);
});

test('a scaled screen: the window comes in either unit', () => {
  const scaled = { x: 0, y: 0, width: 1280, height: 720 };
  assert.strictEqual(isGameInFront(parseForeground('GenshinImpact|0|0|2560|1440'), scaled, 2), true);
  assert.strictEqual(isGameInFront(parseForeground('GenshinImpact|0|0|1280|720'), scaled, 2), true);
});

test('save keeps only hud-*.png names, never more than 80 files, drops the oldest', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hud-sample-'));
  try {
    assert.strictEqual(save(dir, '../evil.png', new Uint8Array(4)), false);
    assert.strictEqual(save(dir, 'hud-idle-1798000000000.exe', new Uint8Array(4)), false);
    assert.strictEqual(save(dir, 'hud-idle-1798000000000.png', new Uint8Array(3e6)), false);
    for (let i = 0; i < 85; i++) assert.strictEqual(save(dir, `hud-idle-${1798000000000 + i}.png`, new Uint8Array(4)), true);
    const files = fs.readdirSync(dir).sort();
    assert.strictEqual(files.length, 80);
    assert.strictEqual(files[0], 'hud-idle-1798000000005.png');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

console.log(`${count} tests passed`);
