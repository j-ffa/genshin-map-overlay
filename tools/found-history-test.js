// Checks the "Recently marked" history (src/data/found-history.js) without Electron.
//   node tools/found-history-test.js
const assert = require('assert');
const { FoundHistory, MAX_ENTRIES } = require('../src/data/found-history');

let count = 0;
function test(name, fn) {
  fn();
  count++;
  console.log(`ok - ${name}`);
}

const clock = () => {
  let t = 1000;
  return { now: () => t, tick: (ms) => { t += ms; } };
};

test('newest first, with the time of marking', () => {
  const c = clock();
  const h = new FoundHistory({ now: c.now });
  h.record('1', 10);
  c.tick(5000);
  h.record('1', 11);
  assert.deepStrictEqual(h.list('1', () => true), [{ id: 11, at: 6000 }, { id: 10, at: 1000 }]);
});

test('marked again later: one entry, newest time, on top', () => {
  const c = clock();
  const h = new FoundHistory({ now: c.now });
  h.record('1', 10);
  h.record('1', 11);
  c.tick(1000);
  h.record('1', 10);
  assert.deepStrictEqual(h.list('1', () => true).map((e) => e.id), [10, 11]);
  assert.strictEqual(h.list('1', () => true)[0].at, 2000);
});

test('keeps only the newest entries', () => {
  const h = new FoundHistory({ max: 3 });
  for (let id = 1; id <= 5; id++) h.record('1', id);
  assert.deepStrictEqual(h.list('1', () => true).map((e) => e.id), [5, 4, 3]);
  assert.strictEqual(new FoundHistory().max, MAX_ENTRIES);
});

test('ids that are no longer found drop out for good (import undo, another unmark)', () => {
  const h = new FoundHistory();
  h.record('1', 10);
  h.record('1', 11);
  h.record('1', 12);
  assert.deepStrictEqual(h.list('1', (id) => id !== 11).map((e) => e.id), [12, 10]);
  // 11 does not come back when it is found again by other means
  assert.deepStrictEqual(h.list('1', () => true).map((e) => e.id), [12, 10]);
});

test('forget removes one id, nothing else, and an unknown id is fine', () => {
  const h = new FoundHistory();
  h.record('1', 10);
  h.record('1', 11);
  h.forget('1', 10);
  h.forget('1', 99);
  assert.deepStrictEqual(h.list('1', () => true).map((e) => e.id), [11]);
});

test('profiles have their own lists; clearing one leaves the other', () => {
  const h = new FoundHistory();
  h.record('a', 10);
  h.record('b', 20);
  assert.deepStrictEqual(h.list('a', () => true).map((e) => e.id), [10]);
  assert.deepStrictEqual(h.list('b', () => true).map((e) => e.id), [20]);
  h.clearProfile('a');
  assert.deepStrictEqual(h.list('a', () => true), []);
  assert.deepStrictEqual(h.list('b', () => true).map((e) => e.id), [20]);
});

test('ids come in as numbers or numeric strings; rubbish is ignored; the returned list is a copy', () => {
  const h = new FoundHistory();
  h.record('1', '42');
  h.record('1', 'abc');
  h.record('1', undefined);
  const list = h.list('1', () => true);
  assert.deepStrictEqual(list.map((e) => e.id), [42]);
  list[0].id = 7;
  assert.deepStrictEqual(h.list('1', () => true).map((e) => e.id), [42]);
});

console.log(`${count} checks passed`);
