// Checks the decision logic behind the hint next to the minimap (src/tracker/minimap-status.js) without Electron and without
// the game: made-up timelines of what the minimap tracker is doing → what the player is told.
const assert = require('assert');
const { MinimapStatus, SHOW_DELAY_MS, LOST_AFTER_MS, UNRECOGNISED_AFTER_MS, UNRECOGNISED_LONG_MS } = require('../src/tracker/minimap-status');

let count = 0;
function test(name, fn) {
  fn();
  count++;
  console.log(`ok - ${name}`);
}

const SEC = 1000;
const DELAY = SHOW_DELAY_MS / SEC;
const LOST = LOST_AFTER_MS / SEC;
const UNREAD = UNRECOGNISED_AFTER_MS / SEC;
const UNREAD_LONG = UNRECOGNISED_LONG_MS / SEC;

const IDLE = { enabled: true, mapOpen: false, mapUi: false, loading: false, tracking: false, searching: false, area: null };
const tracking = { tracking: true, searching: true };
const searching = { searching: true };
const loading = { loading: true };
const mapOpen = { mapOpen: true, mapUi: true, searching: true };
// the big map is on screen but the app cannot read it
const mapUnread = { mapUi: true };

// phases: [seconds, state] → [[second, what is shown]] for every change, asked every 100 ms like a tracker loop
function timeline(phases, status = new MinimapStatus()) {
  const changes = [];
  let now = 0;
  let last = 'none';
  for (const [seconds, state] of phases) {
    for (let t = 0; t < seconds * SEC; t += 100) {
      const out = status.update({ ...IDLE, ...state, now });
      const shown = out ? out.kind + (out.area ? `:${out.area}` : '') + (out.long ? '+' : '') : 'none';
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

test('loading screen without a known waypoint: the advice comes with the world and stays', () => {
  assert.deepStrictEqual(
    timeline([[5, tracking], [4, loading], [600, {}]]),
    [[9, 'needs-map']],
  );
});

test('open the map, close it: advice, nothing while the map is read, "determining", then markers', () => {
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

test('lost while walking: "determining", then the advice, which stays until the markers are back', () => {
  assert.deepStrictEqual(
    timeline([[5, tracking], [300, searching], [5, tracking]]),
    [[5 + DELAY, 'locating'], [5 + LOST, 'lost'], [305, 'none']],
  );
});

test('teleport with a known waypoint: nothing while loading, "determining" on arrival, then markers', () => {
  assert.deepStrictEqual(
    timeline([[5, tracking], [3, loading], [2, searching], [5, tracking]]),
    [[8 + DELAY, 'locating'], [10, 'none']],
  );
});

test('the arrival check fails and the tracker stops: the advice follows and stays', () => {
  assert.deepStrictEqual(
    timeline([[5, tracking], [3, loading], [5, searching], [600, {}]]),
    [[8 + DELAY, 'locating'], [13, 'needs-map']],
  );
});

test('a loading screen after a loss: the advice starts over', () => {
  assert.deepStrictEqual(
    timeline([[10, searching], [3, loading], [2, {}]]),
    [[DELAY, 'locating'], [LOST, 'lost'], [10, 'none'], [13, 'needs-map']],
  );
});

test('map on screen but not read: the hint comes after a few seconds, adds a line later, and stays while the map is open', () => {
  assert.deepStrictEqual(
    timeline([[2, loading], [1, {}], [600, mapUnread]]),
    [[2, 'needs-map'], [3, 'none'], [3 + UNREAD, 'map-unrecognised'], [3 + UNREAD_LONG, 'map-unrecognised+']],
  );
});

test('map on screen but not read, then closed: the advice that was there before comes back', () => {
  assert.deepStrictEqual(
    timeline([[2, loading], [1, {}], [10, mapUnread], [30, {}]]),
    [[2, 'needs-map'], [3, 'none'], [3 + UNREAD, 'map-unrecognised'], [13, 'needs-map']],
  );
});

test('opening the map for a moment says nothing about it, whatever came before', () => {
  assert.deepStrictEqual(
    timeline([[2, loading], [3, mapUnread], [60, {}]]),
    [[5, 'needs-map']],
  );
});

test('the map gets read after a while: the hint goes at once, "determining" and the markers follow', () => {
  assert.deepStrictEqual(
    timeline([[2, loading], [1, {}], [30, mapUnread], [3, mapOpen], [2, searching], [3, tracking]]),
    [[2, 'needs-map'], [3, 'none'], [3 + UNREAD, 'map-unrecognised'], [3 + UNREAD_LONG, 'map-unrecognised+'], [33, 'none'],
      [36 + DELAY, 'locating'], [38, 'none']],
  );
});

test('map on screen but not read while the minimap is searching: the hint is about the map, not "determining"', () => {
  assert.deepStrictEqual(
    timeline([[3, searching], [10, { ...searching, ...mapUnread }]]),
    [[DELAY, 'locating'], [3, 'none'], [3 + UNREAD, 'map-unrecognised']],
  );
});

test('minimap switched off: nothing, and nothing kept for later', () => {
  const status = new MinimapStatus();
  assert.deepStrictEqual(timeline([[3, { enabled: false, ...loading }], [3, { enabled: false }], [3, { enabled: false, ...searching }],
    [10, { enabled: false, ...mapUnread }]], status), []);
  assert.deepStrictEqual(timeline([[3, {}]], status), []);
});

test('reset forgets the advice', () => {
  const status = new MinimapStatus();
  assert.deepStrictEqual(timeline([[2, loading], [1, {}]], status), [[2, 'needs-map']]);
  status.reset();
  assert.strictEqual(status.update({ ...IDLE, now: 3500 }), null);
});

console.log(`${count} tests passed`);
