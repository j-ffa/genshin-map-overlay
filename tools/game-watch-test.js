// Prüft die Entscheidungslogik für „Genshin wurde beendet“ (src/game-watch.js) ohne Electron und ohne Spiel.
const assert = require('assert');
const { GameWatch } = require('../src/game-watch');

const SEC = 1000;
let count = 0;
function test(name, fn) {
  fn();
  count++;
  console.log(`ok - ${name}`);
}

// Zeitverlauf in Sekunden: [Sekunde, läuft (true/false/null)] → Aktionen je Abfrage
function run(watch, mode, steps) {
  return steps.map(([second, running]) => watch.update(running, second * SEC, mode));
}

test('ohne vorher gesehenes Spiel wird nie gefragt', () => {
  const watch = new GameWatch();
  assert.deepStrictEqual(run(watch, 'ask', [[0, false], [10, false], [60, false], [600, false]]), [null, null, null, null]);
});

test('fragt erst, wenn das Spiel 10 s weg ist', () => {
  const watch = new GameWatch();
  assert.deepStrictEqual(
    run(watch, 'ask', [[0, true], [5, true], [10, false], [15, false], [19, false], [20, false], [25, false]]),
    [null, null, null, null, null, 'prompt', null],
  );
});

test('kurze Pause (Neustart) fragt nicht', () => {
  const watch = new GameWatch();
  assert.deepStrictEqual(run(watch, 'ask', [[0, true], [5, false], [10, false], [14, true], [30, true]]), [null, null, null, null, null]);
  assert.strictEqual(watch.prompting, false);
});

test('Spiel kommt zurück: Abfrage verschwindet, nächstes Ende fragt wieder', () => {
  const watch = new GameWatch();
  assert.deepStrictEqual(run(watch, 'ask', [[0, true], [5, false], [15, false], [20, false]]), [null, null, 'prompt', null]);
  assert.strictEqual(watch.update(true, 30 * SEC, 'ask'), 'dismiss');
  assert.strictEqual(watch.update(true, 35 * SEC, 'ask'), null);
  assert.deepStrictEqual(run(watch, 'ask', [[40, false], [50, false]]), [null, 'prompt']);
});

test('nach einer Antwort wird erst beim nächsten Spielstart wieder gefragt', () => {
  const watch = new GameWatch();
  run(watch, 'ask', [[0, true], [5, false], [15, false]]);
  assert.strictEqual(watch.prompting, true);
  watch.answered();
  assert.deepStrictEqual(run(watch, 'ask', [[20, false], [60, false], [600, false]]), [null, null, null]);
  assert.deepStrictEqual(run(watch, 'ask', [[700, true], [705, false], [715, false]]), [null, null, 'prompt']);
});

test('nicht feststellbar (null) ändert nichts, auch nicht die Zeit seit dem Ende', () => {
  const watch = new GameWatch();
  assert.deepStrictEqual(run(watch, 'ask', [[0, true], [5, null], [10, null], [60, null]]), [null, null, null, null]);
  assert.strictEqual(watch.seen, true);
  assert.deepStrictEqual(run(watch, 'ask', [[65, false], [70, null], [76, false]]), [null, null, 'prompt']);
});

test('gemerkt „beenden“: beendet erst nach 60 s ohne Spiel, nie ohne vorher gesehenes Spiel', () => {
  const watch = new GameWatch();
  assert.deepStrictEqual(run(watch, 'quit', [[0, false], [120, false]]), [null, null]);
  assert.deepStrictEqual(run(watch, 'quit', [[200, true], [205, false], [240, false], [264, false], [265, false]]), [null, null, null, null, 'quit']);
});

test('gemerkt „beenden“: Neustart nach Absturz innerhalb einer Minute behält das Overlay', () => {
  const watch = new GameWatch();
  assert.deepStrictEqual(run(watch, 'quit', [[0, true], [5, false], [40, false], [50, true], [100, true]]), [null, null, null, null, null]);
});

test('gemerkt „im Tray lassen“: nie Abfrage, nie beenden', () => {
  const watch = new GameWatch();
  assert.deepStrictEqual(run(watch, 'tray', [[0, true], [5, false], [30, false], [600, false]]), [null, null, null, null]);
});

test('Einstellung wechselt bei offener Abfrage: Abfrage geht weg', () => {
  const toTray = new GameWatch();
  run(toTray, 'ask', [[0, true], [5, false], [15, false]]);
  assert.strictEqual(toTray.update(false, 20 * SEC, 'tray'), 'dismiss');
  assert.strictEqual(toTray.update(false, 25 * SEC, 'tray'), null);

  const toQuit = new GameWatch();
  run(toQuit, 'ask', [[0, true], [5, false], [15, false]]);
  assert.strictEqual(toQuit.update(false, 20 * SEC, 'quit'), 'dismiss');
  assert.strictEqual(toQuit.update(false, 70 * SEC, 'quit'), 'quit');
});

test('Wechsel von „im Tray lassen“ auf „fragen“ fragt nicht sofort', () => {
  const watch = new GameWatch();
  run(watch, 'tray', [[0, true], [5, false], [60, false]]);
  assert.deepStrictEqual(run(watch, 'ask', [[65, false], [120, false]]), [null, null]);
});

console.log(`${count} Tests bestanden`);
