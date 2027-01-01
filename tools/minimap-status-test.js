// Checks the decision logic behind the hint next to the minimap (src/tracker/minimap-status.js) without Electron and without
// the game: made-up timelines of what the minimap tracker is doing → what the player is told.
const assert = require('assert');
const { MinimapStatus, SHOW_DELAY_MS, LOST_AFTER_MS, UNRECOGNISED_AFTER_MS, UNRECOGNISED_LONG_MS, WORLD_UI_AFTER_MS } = require('../src/tracker/minimap-status');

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
const WORLD = WORLD_UI_AFTER_MS / SEC;

const IDLE = { enabled: true, mapOpen: false, mapUi: false, worldUi: false, worldGone: false, loading: false, tracking: false, searching: false, area: null };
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
      const shown = out ? out.kind + (out.area ? `:${out.area}` : '') + (out.long ? '+' : '') + (out.quiet ? '~' : '') : 'none';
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
    [[3, 'needs-map'], [8, 'none'], [10, 'locating~'], [10 + DELAY, 'locating'], [11.5, 'none']],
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
    [[8, 'locating~'], [8 + DELAY, 'locating'], [10, 'none']],
  );
});

test('the arrival check fails and the tracker stops: the advice follows and stays', () => {
  assert.deepStrictEqual(
    timeline([[5, tracking], [3, loading], [5, searching], [600, {}]]),
    [[8, 'locating~'], [8 + DELAY, 'locating'], [13, 'needs-map']],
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
      [36, 'locating~'], [36 + DELAY, 'locating'], [38, 'none']],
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

test('the ring starts the moment the map closes (before the words), and only then', () => {
  // the "~" stage is what the overlay shows as a ring alone: no gap between closing the map and the first sign of work
  assert.deepStrictEqual(
    timeline([[2, mapOpen], [3, searching], [3, tracking]]),
    [[2, 'locating~'], [2 + DELAY, 'locating'], [5, 'none']],
  );
});

test('markers show within the first moment: the ring goes without the words ever coming', () => {
  assert.deepStrictEqual(
    timeline([[2, mapOpen], [0.3, searching], [3, tracking]]),
    [[2, 'locating~'], [2.3, 'none']],
  );
});

test('the map closes with no starting point: no ring (nothing is being worked on)', () => {
  assert.deepStrictEqual(timeline([[2, { mapOpen: true, mapUi: true }], [5, {}]]), []);
});

test('a lost position while walking gets no ring before the words: a weak frame must not flicker', () => {
  assert.deepStrictEqual(
    timeline([[5, tracking], [0.3, searching], [0.2, tracking], [0.3, searching], [0.2, tracking]]),
    [],
  );
});

test('the ring starts again at every close, also when the words were already there before', () => {
  assert.deepStrictEqual(
    timeline([[2, mapOpen], [3, searching], [2, mapOpen], [2, searching], [2, tracking]]),
    [[2, 'locating~'], [2 + DELAY, 'locating'], [5, 'none'], [7, 'locating~'], [7 + DELAY, 'locating'], [9, 'none']],
  );
});

test('the big map on screen but unread: no ring, the map hint as before', () => {
  assert.deepStrictEqual(
    timeline([[2, mapOpen], [10, { ...searching, ...mapUnread }]]),
    [[2 + UNREAD, 'map-unrecognised']],
  );
});

// the interface of the game world (Paimon and the icons beside the minimap) is on screen
const world = { worldUi: true };

test('first start of the game: no loading screen was seen, the world is on screen: "open the map" after a moment', () => {
  assert.deepStrictEqual(timeline([[60, world]]), [[WORLD, 'needs-map']]);
});

test('the world flashes by for a moment (loading in, a menu closing): nothing is said', () => {
  assert.deepStrictEqual(timeline([[1.5, world], [3, {}], [1.5, world], [3, {}]]), []);
});

test('first start: opening a menu takes the hint away, closing it brings it back after the same moment', () => {
  assert.deepStrictEqual(
    timeline([[5, world], [10, {}], [5, world]]),
    [[WORLD, 'needs-map'], [5, 'none'], [15 + WORLD, 'needs-map']],
  );
});

test('first start: the map opened, read and closed: "determining", then the markers, and no hint on the way', () => {
  assert.deepStrictEqual(
    timeline([[5, world], [3, mapOpen], [1.5, { ...searching, ...world }], [10, { ...tracking, ...world }]]),
    [[WORLD, 'needs-map'], [5, 'none'], [8, 'locating~'], [8 + DELAY, 'locating'], [9.5, 'none']],
  );
});

test('markers showing: the world interface says nothing', () => {
  assert.deepStrictEqual(timeline([[30, { ...tracking, ...world }]]), []);
});

test('the big map on screen but unread: the map hint, not the world one, and no world hint at the edges', () => {
  assert.deepStrictEqual(
    timeline([[3, world], [10, { ...mapUnread }]]),
    [[WORLD, 'needs-map'], [3, 'none'], [3 + UNREAD, 'map-unrecognised']],
  );
});

test('loading screen with the world interface still in the last frames: nothing while loading', () => {
  assert.deepStrictEqual(timeline([[5, { ...loading, ...world }]]), []);
});

test('minimap switched off: the world interface says nothing', () => {
  assert.deepStrictEqual(timeline([[30, { enabled: false, ...world }]]), []);
});

// the interface of the game world is positively gone: a menu, a dialogue or the opening map covers the minimap
const gone = { worldGone: true };

test('a menu opens while markers show: no ring, no words, however long it stays open', () => {
  assert.deepStrictEqual(timeline([[5, tracking], [60, { ...searching, ...gone }]]), []);
});

test('the menu closes again and the markers do not come back: the ring follows after its moment, not at once', () => {
  assert.deepStrictEqual(
    timeline([[5, tracking], [30, { ...searching, ...gone }], [10, searching]]),
    [[35 + DELAY, 'locating'], [35 + LOST, 'lost']],
  );
});

test('the waiting time starts again when the interface is back: a long menu does not turn into "not found" the moment it closes', () => {
  const changes = timeline([[5, searching], [LOST + 2, { ...searching, ...gone }], [2, searching]]);
  assert.deepStrictEqual(changes, [[DELAY, 'locating'], [5, 'none'], [5 + LOST + 2 + DELAY, 'locating']]);
});

test('the advice "open the map" (after a loading screen) hides in menus and comes back with the interface', () => {
  assert.deepStrictEqual(
    timeline([[5, tracking], [4, loading], [5, {}], [20, gone], [5, {}]]),
    [[9, 'needs-map'], [14, 'none'], [34, 'needs-map']],
  );
});

test('the map hint is about the map screen: the interface being gone (it always is there) changes nothing', () => {
  assert.deepStrictEqual(
    timeline([[3, { ...mapUnread, ...gone }], [10, { ...mapUnread, ...gone }]]),
    [[UNREAD, 'map-unrecognised']],
  );
});

test('the map just closed: the ring is there at once, the tracker has not called the interface gone (it fades back in)', () => {
  assert.deepStrictEqual(
    timeline([[2, mapOpen], [1, searching]]),
    [[2, 'locating~'], [2 + DELAY, 'locating']],
  );
});

test('the interface goes while the ring is up (a menu opens during the search): the ring goes with it', () => {
  assert.deepStrictEqual(
    timeline([[3, searching], [3, { ...searching, ...gone }]]),
    [[DELAY, 'locating'], [3, 'none']],
  );
});

console.log(`${count} tests passed`);
