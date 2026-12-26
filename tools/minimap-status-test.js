// Checks the decision logic behind the hint next to the minimap (src/tracker/minimap-status.js) without Electron and without
// the game: made-up timelines of what the minimap tracker is doing → what the player is told.
const assert = require('assert');
const { MinimapStatus, SHOW_DELAY_MS, LOST_AFTER_MS, ADVICE_MS } = require('../src/tracker/minimap-status');

let count = 0;
function test(name, fn) {
  fn();
  count++;
  console.log(`ok - ${name}`);
}

const SEC = 1000;
const DELAY = SHOW_DELAY_MS / SEC;
const LOST = LOST_AFTER_MS / SEC;
const ADVICE = ADVICE_MS / SEC;

const IDLE = { enabled: true, mapOpen: false, loading: false, tracking: false, searching: false, area: null };
const tracking = { tracking: true, searching: true };
const searching = { searching: true };
const loading = { loading: true };
const mapOpen = { mapOpen: true, searching: true };

// phases: [seconds, state] → [[second, what is shown]] for every change, asked every 100 ms like a tracker loop
function timeline(phases, status = new MinimapStatus()) {
  const changes = [];
  let now = 0;
  let last = 'none';
  for (const [seconds, state] of phases) {
    for (let t = 0; t < seconds * SEC; t += 100) {
      const out = status.update({ ...IDLE, ...state, now });
      const shown = out ? out.kind + (out.area ? `:${out.area}` : '') : 'none';
      if (shown !== last) {
        changes.push([now / SEC, shown]);
        last = shown;
      }
      now += 100;
    }
  }
  return changes;
}

test('a fresh start says nothing: no loading screen seen, nothing to wait for', () => {
  assert.deepStrictEqual(timeline([[120, {}]]), []);
});

test('markers showing: nothing to say', () => {
  assert.deepStrictEqual(timeline([[30, tracking]]), []);
});

test('loading screen without a known waypoint: the advice comes with the world and goes after 30 s', () => {
  assert.deepStrictEqual(
    timeline([[5, tracking], [4, loading], [60, {}]]),
    [[9, 'needs-map'], [9 + ADVICE, 'none']],
  );
});

test('open the map, close it: advice, nothing while the map is open, "determining", then markers', () => {
  assert.deepStrictEqual(
    timeline([[3, loading], [5, {}], [2, mapOpen], [1.5, searching], [10, tracking]]),
    [[3, 'needs-map'], [8, 'none'], [10 + DELAY, 'locating'], [11.5, 'none']],
  );
});

test('"determining" names the area when it is a map of its own', () => {
  assert.deepStrictEqual(
    timeline([[3, { ...searching, area: 'Enkanomiya' }], [3, tracking]]),
    [[DELAY, 'locating:Enkanomiya'], [3, 'none']],
  );
});

test('a weak frame or two while walking says nothing', () => {
  assert.deepStrictEqual(timeline([[5, tracking], [0.3, searching], [5, tracking]]), []);
});

test('lost while walking: "determining", then the advice, which goes after 30 s', () => {
  assert.deepStrictEqual(
    timeline([[5, tracking], [60, searching], [5, tracking]]),
    [[5 + DELAY, 'locating'], [5 + LOST, 'lost'], [5 + LOST + ADVICE, 'none']],
  );
});

test('teleport with a known waypoint: nothing while loading, "determining" on arrival, then markers', () => {
  assert.deepStrictEqual(
    timeline([[5, tracking], [3, loading], [2, searching], [5, tracking]]),
    [[8 + DELAY, 'locating'], [10, 'none']],
  );
});

test('the arrival check fails and the tracker stops: the advice follows', () => {
  assert.deepStrictEqual(
    timeline([[5, tracking], [3, loading], [5, searching], [60, {}]]),
    [[8 + DELAY, 'locating'], [13, 'needs-map'], [13 + ADVICE, 'none']],
  );
});

test('a loading screen after a loss: the advice starts over', () => {
  assert.deepStrictEqual(
    timeline([[10, searching], [3, loading], [2, {}]]),
    [[DELAY, 'locating'], [LOST, 'lost'], [10, 'none'], [13, 'needs-map']],
  );
});

test('the map opened and closed without being recognised: the advice is still there', () => {
  assert.deepStrictEqual(
    timeline([[2, loading], [3, { mapOpen: true }], [60, {}]]),
    [[2 + 3, 'needs-map'], [2 + ADVICE, 'none']],
  );
});

test('minimap switched off: nothing, and nothing kept for later', () => {
  const status = new MinimapStatus();
  assert.deepStrictEqual(timeline([[3, { enabled: false, ...loading }], [3, { enabled: false }], [3, { enabled: false, ...searching }]], status), []);
  assert.deepStrictEqual(timeline([[3, {}]], status), []);
});

test('reset forgets the advice', () => {
  const status = new MinimapStatus();
  assert.deepStrictEqual(timeline([[2, loading], [1, {}]], status), [[2, 'needs-map']]);
  status.reset();
  assert.strictEqual(status.update({ ...IDLE, now: 3500 }), null);
});

console.log(`${count} tests passed`);
