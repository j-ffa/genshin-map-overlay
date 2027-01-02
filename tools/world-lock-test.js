// The big map never shows the game world's own interface (Paimon and the icons top-left). TrackerCore (src/tracker/tracker-core.js)
// is given a detector for it (option worldUi) and must therefore refuse a match on such a frame and let go of a held lock that sees
// it twice in a row. Stub matcher and flow: this checks the decisions, not the recognition (see test:worldui for the detector).
// Background: 2027-01-02 a weak match on the world in Petrichor stood as the big map for a minute (markers over the whole screen).
const assert = require('assert');
const { TrackerCore } = require('../src/tracker/tracker-core');

let count = 0;
function test(name, fn) {
  fn();
  count++;
  console.log(`ok - ${name}`);
}

// What the flow tracker needs of OpenCV to be constructed; the flow itself is replaced below
const fakeCv = { TermCriteria: class {}, TERM_CRITERIA_EPS: 1, TERM_CRITERIA_COUNT: 2 };

const img = () => ({ data: new Uint8ClampedArray(64 * 64 * 4).fill(90), width: 64, height: 64 });

// A core whose search always finds a map (as the weak Petrichor match did) and whose flow keeps following it
function make(options = {}) {
  const calls = { locate: 0, worldUi: 0 };
  const state = { world: false, flowOk: true, found: true };
  const matcher = {
    locate: () => {
      calls.locate++;
      return state.found
        ? { ok: true, mode: 'global', s: 1, tx: 0, ty: 0, inliers: 16, pairs: 20, spread: [0.3, 0.3], ms: 1 }
        : { ok: false, mode: 'global', inliers: 0, spread: [0, 0], ms: 1 };
    },
  };
  const core = new TrackerCore(fakeCv, matcher, { checkMs: 1e9, ...options });
  const flow = {
    active: false,
    anchor() { this.active = true; },
    reset() { this.active = false; },
    track() { return state.flowOk ? { ok: true, mode: 'flow', s: 1, tx: 0, ty: 0, inliers: 40 } : { ok: false }; },
  };
  core.flow = flow;
  if (options.worldUi === undefined) core.o.worldUi = null;
  return { core, calls, state, flow };
}

const withWorld = (state, calls) => (frame) => {
  calls.worldUi++;
  return state.world;
};

function build(options = {}) {
  const parts = make(options);
  parts.core.o.worldUi = withWorld(parts.state, parts.calls);
  return parts;
}

test('without the detector nothing changes: a match on any frame locks and holds', () => {
  const { core, state } = make();
  state.world = true;
  const res = core.step(img(), 0);
  assert(res.ok && core.locked);
  for (let t = 50; t < 3000; t += 50) assert(core.step(img(), t).ok);
});

test('a match on a frame that shows the game interface is refused, again and again, and nothing is left locked', () => {
  const { core, state, calls } = build();
  state.world = true;
  for (let t = 0; t < 10000; t += 500) {
    const res = core.step(img(), t);
    assert(!res.ok && res.refused && res.world && res.scene, `at ${t}`);
    assert(res.mode === 'global' && res.inliers === 16 && res.spread.length === 2, 'the refused match is described for the log');
    assert(!core.locked && !core.flow.active && !core.recovery);
  }
  assert.strictEqual(calls.worldUi, 20);
});

test('a map frame (no interface) locks at once, and the detector is not asked again before worldUiEveryMs', () => {
  const { core, state, calls } = build();
  state.world = false;
  assert(core.step(img(), 0).ok && core.locked);
  assert.strictEqual(calls.worldUi, 1, 'once for the frame that was found');
  for (let t = 20; t < 150; t += 20) assert(core.step(img(), t).ok);
  assert.strictEqual(calls.worldUi, 1);
  assert(core.step(img(), 150).ok);
  assert.strictEqual(calls.worldUi, 2);
});

test('a held lock on a map that stays a map is never let go, however long', () => {
  const { core, state } = build();
  state.world = false;
  for (let t = 0; t < 60000; t += 50) assert(core.step(img(), t).ok, `at ${t}`);
});

test('the map closes onto a world that looks like it (no scene cut): the lock is let go after two sightings of the interface', () => {
  const { core, state } = build();
  state.world = false;
  for (let t = 0; t < 1000; t += 50) assert(core.step(img(), t).ok);
  state.world = true;
  let released = null;
  for (let t = 1000; t < 2000 && released === null; t += 50) {
    const res = core.step(img(), t);
    if (!res.ok) released = { t, res };
  }
  assert(released, 'the lock stayed');
  // asked every 150 ms, two sightings: at most 2 x 150 ms plus a frame after the interface came back
  assert(released.t > 1000 && released.t - 1000 <= 2 * 150 + 50, `let go at ${released.t}`);
  assert(released.res.scene && released.res.world && !released.res.refused, 'reported as a closed map, not as a refused match');
  assert(!core.locked && !core.flow.active && !core.recovery);
});

test('one odd frame does not let go: sighting, no sighting, sighting', () => {
  const { core, state, calls } = build();
  state.world = false;
  assert(core.step(img(), 0).ok);
  // one step per question (the lock was looked at at 0, the next question is due at 150)
  const seen = [true, false, true, false, true, false];
  seen.forEach((v, i) => {
    state.world = v;
    assert(core.step(img(), 150 * (i + 1)).ok, `question ${i}`);
  });
  assert.strictEqual(calls.worldUi, 1 + seen.length, 'every step was a question');
  state.world = true;
  assert(core.step(img(), 150 * 7).ok, 'first sighting after a miss');
  assert(!core.step(img(), 150 * 8).ok, 'second in a row');
});

test('the flow loses the map and the search finds a match on a frame with the interface: refused, lock dropped', () => {
  const { core, state } = build();
  state.world = false;
  for (let t = 0; t < 500; t += 50) assert(core.step(img(), t).ok);
  state.world = true;
  state.flowOk = false;
  const res = core.step(img(), 600);
  assert(!res.ok && res.refused && res.world);
  assert(!core.locked && !core.recovery);
});

test('after a release the next map still locks, and a world frame is refused again', () => {
  const { core, state } = build();
  state.world = false;
  for (let t = 0; t < 500; t += 50) core.step(img(), t);
  state.world = true;
  for (let t = 500; t < 800; t += 50) core.step(img(), t);
  assert(!core.locked);
  assert(core.step(img(), 1000).refused);
  state.world = false;
  assert(core.step(img(), 1500).ok && core.locked);
  for (let t = 1550; t < 4000; t += 50) assert(core.step(img(), t).ok);
});

test('no match, no question: a frame where the search finds nothing never asks the detector', () => {
  const { core, state, calls } = build();
  state.found = false;
  for (let t = 0; t < 3000; t += 500) assert(!core.step(img(), t).ok);
  assert.strictEqual(calls.worldUi, 0);
});

test('reset() forgets the count of sightings', () => {
  const { core, state } = build();
  state.world = false;
  assert(core.step(img(), 0).ok);
  state.world = true;
  assert(core.step(img(), 150).ok, 'one sighting');
  core.reset();
  state.world = false;
  assert(core.step(img(), 300).ok, 'locks again');
  state.world = true;
  assert(core.step(img(), 450).ok, 'the sighting before the reset does not count');
  assert(!core.step(img(), 600).ok);
});

console.log(`${count} tests passed`);
