// Prüft den Import einer Questliste (src/data/quest-import.js) und die Sammelfunktionen der Fundliste ohne Electron.
//   node tools/quest-import-test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const QI = require('../src/data/quest-import');
const { FoundStore } = require('../src/data/found');
const backup = require('../src/data/backup');
const real = require('../src/data/quest-links.json');

let count = 0;
function test(name, fn) {
  fn();
  count++;
  console.log(`ok - ${name}`);
}

const file = (quests, extra = {}) => JSON.stringify({ format: 'genshin-quest-list', version: 1, quests, ...extra });
const parse = (quests, extra) => {
  const parsed = QI.parseQuestFile(file(quests, extra));
  assert.strictEqual(parsed.ok, true, JSON.stringify(parsed));
  return parsed;
};

// kleine Beispieldaten: Marker 1 hoch, 2 mittel, 3 hängt an zwei Quests, 4 an einer anderen
const links = {
  quests: {
    'mondstadt/windrise-windfall': { name: 'Windrise, Windfall', region: 'mondstadt', rep: true },
    'liyue/pressing-deadlines': { name: 'Pressing Deadlines', region: 'liyue', rep: true },
    'fontaine/another-horizon': { name: 'Another Horizon of Adventure', region: 'fontaine', rep: true },
    'snezhnaya/another-horizon': { name: 'Another Horizon of Adventure', region: 'snezhnaya', rep: false },
    'natlan/part-a': { name: 'Part A', region: 'natlan', rep: false },
    'natlan/part-b': { name: 'Part B', region: 'natlan', rep: false },
    'sumeru/hey-pumpkin': { name: '"Hey, this isn\'t Pumpkin Soup..."', region: 'sumeru', rep: true },
  },
  markers: {
    1: { q: ['mondstadt/windrise-windfall'], c: 'high', s: 'map' },
    2: { q: ['liyue/pressing-deadlines'], c: 'medium', s: 'notes' },
    3: { q: ['natlan/part-a', 'natlan/part-b'], c: 'high', s: 'map', hub: true },
    4: { q: ['natlan/part-a'], c: 'high', s: 'map' },
    5: { q: ['fontaine/another-horizon'], c: 'high', s: 'map' },
    6: { q: ['snezhnaya/another-horizon'], c: 'high', s: 'map' },
    7: { q: ['sumeru/hey-pumpkin'], c: 'medium', s: 'notes' },
    8: { q: ['mondstadt/windrise-windfall'], c: 'medium', s: 'map' },
  },
};

test('Datei: gültig, BOM, unbekannte Felder und ungültige Zeilen', () => {
  const parsed = QI.parseQuestFile(`\uFEFF${file([
    { name: ' Windrise, Windfall ', region: 'Mondstadt', status: 'done', extra: 1 },
    { name: 'Equivalent Exchange', region: 'nowhere', status: 'finished' },
    { name: '' },
    'nonsense',
  ], { whatever: true, tool: { name: 'scanner', version: '1' }, source: 'reputation-list' })}`);
  assert.strictEqual(parsed.ok, true);
  assert.strictEqual(parsed.skipped, 2);
  assert.deepStrictEqual(parsed.quests.map((q) => [q.name, q.region, q.status]), [['Windrise, Windfall', 'mondstadt', 'done'], ['Equivalent Exchange', '', 'unknown']]);
  assert.strictEqual(parsed.meta.source, 'reputation-list');
  assert.deepStrictEqual(parsed.meta.tool, { name: 'scanner', version: '1' });
});

test('Datei: Fehlerfälle', () => {
  assert.strictEqual(QI.parseQuestFile('{ not json').error, 'json');
  assert.strictEqual(QI.parseQuestFile('[]').error, 'format');
  assert.strictEqual(QI.parseQuestFile(JSON.stringify({ format: 'other', version: 1, quests: [] })).error, 'format');
  assert.strictEqual(QI.parseQuestFile(JSON.stringify({ format: 'genshin-quest-list', quests: [] })).error, 'format');
  const newer = QI.parseQuestFile(JSON.stringify({ format: 'genshin-quest-list', version: 2, quests: [] }));
  assert.deepStrictEqual([newer.error, newer.detail], ['version', 2]);
  assert.strictEqual(QI.parseQuestFile(file([])).error, 'empty');
  assert.strictEqual(QI.parseQuestFile(file([{ status: 'done' }])).error, 'empty');
  assert.strictEqual(QI.parseQuestFile('x'.repeat(QI.MAX_BYTES + 1)).error, 'size');
  assert.strictEqual(QI.parseQuestFile(null).error, 'size');
});

test('Gebietszählung: mehrere Listen je Gebiet werden addiert, Unsinn fällt weg', () => {
  const parsed = parse([{ name: 'a' }], { regions: [
    { region: 'mondstadt', list: 'Mondstadt Quests', done: 23, total: 25 },
    { region: 'natlan', list: 'Tribe A', done: 3, total: 5 },
    { region: 'natlan', list: 'Tribe B', done: 2, total: 4 },
    { region: 'x', done: 1 },
    { region: 'liyue', done: -1 },
    { region: 'sumeru', done: 3 },
    { region: 'sumeru', done: 1, total: 6 },
  ] });
  assert.deepStrictEqual(parsed.regions, [
    { region: 'mondstadt', done: 23, total: 25 },
    { region: 'natlan', done: 5, total: 9 },
    { region: 'sumeru', done: 4, total: null },
  ]);
});

test('Datei des Scanners: zusätzliche Felder (list, matched) stören nicht', () => {
  const parsed = parse([
    { region: 'mondstadt', name: 'Windrise, Windfall', status: 'done', matched: true },
    { region: 'mondstadt', name: 'Garbled by OCR', status: 'done', matched: false },
  ], { regions: [{ region: 'mondstadt', list: 'Mondstadt Quests', done: 2, total: 25 }] });
  const result = QI.plan(parsed, links);
  assert.deepStrictEqual(result.notOnMap, ['Garbled by OCR']);
  assert.deepStrictEqual(result.markers.sure, [1]);
  assert.strictEqual(result.regions[0].mismatch, false);
});

test('Zuordnung: Gebiet + Name, Schreibweise egal', () => {
  const quests = [
    { name: 'WINDRISE windfall', region: 'mondstadt', status: 'done' },
    { name: 'Hey this isnt Pumpkin Soup', region: 'sumeru', status: 'done' },
  ];
  assert.strictEqual(QI.resolve({ ...quests[0], id: '' }, links), 'mondstadt/windrise-windfall');
  assert.strictEqual(QI.resolve({ ...quests[1], id: '' }, links), 'sumeru/hey-pumpkin');
  const result = QI.plan(parse(quests), links);
  assert.deepStrictEqual([...result.markers.sure, ...result.markers.probable].sort(), [1, 7, 8]);
});

test('Zuordnung: id zuerst, falsches Gebiet findet nichts, ohne Gebiet nur wenn eindeutig', () => {
  assert.strictEqual(QI.resolve({ id: 'liyue/pressing-deadlines', name: 'whatever', region: '' }, links), 'liyue/pressing-deadlines');
  assert.strictEqual(QI.resolve({ id: 'nope', name: 'Pressing Deadlines', region: 'mondstadt' }, links), null);
  assert.strictEqual(QI.resolve({ id: '', name: 'Pressing Deadlines', region: '' }, links), 'liyue/pressing-deadlines');
  assert.strictEqual(QI.resolve({ id: '', name: 'Another Horizon of Adventure', region: '' }, links), 'ambiguous');
  assert.strictEqual(QI.resolve({ id: '', name: 'Another Horizon of Adventure', region: 'snezhnaya' }, links), 'snezhnaya/another-horizon');
  const result = QI.plan(parse([{ name: 'Another Horizon of Adventure', status: 'done' }]), links);
  assert.deepStrictEqual(result.ambiguous, ['Another Horizon of Adventure']);
  assert.strictEqual(result.markers.sure.length, 0);
});

test('nur „done“ zählt; offen, unbekannt und fehlende Quests ändern nichts', () => {
  const result = QI.plan(parse([
    { name: 'Windrise, Windfall', region: 'mondstadt', status: 'open' },
    { name: 'Pressing Deadlines', region: 'liyue' },
    { name: 'Not a quest of ours', region: 'liyue', status: 'done' },
  ]), links);
  assert.deepStrictEqual(result.rows, { done: 1, open: 1, unknown: 1, skipped: 0 });
  assert.deepStrictEqual(result.notOnMap, ['Not a quest of ours']);
  assert.strictEqual(result.markers.sure.length + result.markers.probable.length, 0);
});

test('Marker mit mehreren Quests nur, wenn alle erledigt sind', () => {
  const one = QI.plan(parse([{ name: 'Part A', region: 'natlan', status: 'done' }]), links);
  assert.deepStrictEqual(one.markers.sure, [4]);
  assert.strictEqual(one.markers.heldBack, 1);
  const both = QI.plan(parse([{ name: 'Part A', region: 'natlan', status: 'done' }, { name: 'Part B', region: 'natlan', status: 'done' }]), links);
  assert.deepStrictEqual(both.markers.sure.sort(), [3, 4]);
  assert.strictEqual(both.markers.heldBack, 0);
});

test('sicher (high) und wahrscheinlich (medium) getrennt, idsFor wählt', () => {
  const result = QI.plan(parse([
    { name: 'Windrise, Windfall', region: 'mondstadt', status: 'done' },
    { name: 'Pressing Deadlines', region: 'liyue', status: 'done' },
  ]), links);
  assert.deepStrictEqual(result.markers.sure, [1]);
  assert.deepStrictEqual(result.markers.probable.sort(), [2, 8]);
  assert.deepStrictEqual(QI.idsFor(result, 'sure'), [1]);
  assert.deepStrictEqual(QI.idsFor(result, 'all').sort(), [1, 2, 8]);
  const s = QI.summarize(result);
  assert.deepStrictEqual([s.done, s.questsMatched, s.sure, s.probable, s.alreadyFound], [2, 2, 1, 2, 0]);
});

test('schon gefundene und fehlende Marker werden nicht neu markiert', () => {
  const parsed = parse([{ name: 'Windrise, Windfall', region: 'mondstadt', status: 'done' }, { name: 'Pressing Deadlines', region: 'liyue', status: 'done' }]);
  const result = QI.plan(parsed, links, { knownIds: new Set([1, 2]), found: new Set([1]) });
  assert.deepStrictEqual(result.markers.sure, []);
  assert.deepStrictEqual(result.markers.probable, [2]);
  assert.strictEqual(result.markers.alreadyFound, 1);
  assert.strictEqual(result.markers.missingInData, 1);
});

test('Gebiete: Zählung aus der Datei gegen den Kopf der Liste', () => {
  const result = QI.plan(parse([
    { name: 'Windrise, Windfall', region: 'mondstadt', status: 'done' },
    { name: 'Pressing Deadlines', region: 'liyue', status: 'done' },
  ], { regions: [{ region: 'mondstadt', done: 2, total: 25 }, { region: 'liyue', done: 1, total: 57 }, { region: 'sumeru', done: 0, total: 33 }] }), links);
  assert.deepStrictEqual(result.regions.map((r) => [r.region, r.done, r.listDone, r.listTotal, r.mismatch]), [
    ['mondstadt', 1, 2, 25, true],
    ['liyue', 1, 1, 57, false],
    ['sumeru', 0, 0, 33, false],
  ]);
});

test('Titel mehrfach in der Liste: erledigt nur, wenn alle Zeilen erledigt sind', () => {
  const row = (status, extra = {}) => ({ name: 'Windrise, Windfall', region: 'mondstadt', status, ...extra });
  // beide Zeilen „Claimed“: erledigt, beide zählen für die Gebietszahl
  const both = QI.plan(parse([row('done', { occurrence: 1 }), row('done', { occurrence: 2 })], { regions: [{ region: 'mondstadt', done: 2, total: 2 }] }), links);
  assert.deepStrictEqual([both.rows.done, both.partial], [2, 0]);
  assert.deepStrictEqual(both.markers.sure, [1]);
  assert.strictEqual(both.regions[0].mismatch, false);
  // eine Zeile offen, unbekannt oder fehlend gelesen: nicht erledigt, Marker bleiben frei
  for (const other of ['open', 'unknown']) {
    const one = QI.plan(parse([row('done', { occurrence: 1 }), row(other, { occurrence: 2 })], { regions: [{ region: 'mondstadt', done: 1, total: 2 }] }), links);
    assert.deepStrictEqual([one.rows.done, one.rows[other], one.partial], [1, 1, 1], other);
    assert.deepStrictEqual([one.markers.sure, one.markers.probable], [[], []], other);
    assert.strictEqual(one.questsMatched, 0);
    assert.strictEqual(one.regions[0].mismatch, false, 'eine Zeile erledigt = Kopf der Liste 1');
    assert.strictEqual(QI.summarize(one).partial, 1);
  }
  // Reihenfolge der Zeilen spielt keine Rolle
  const reversed = QI.plan(parse([row('open'), row('done')]), links);
  assert.deepStrictEqual([reversed.markers.sure, reversed.partial], [[], 1]);
  // auch ohne Gebiet oder über die id zusammengefasst
  const mixed = QI.plan(parse([{ name: 'Windrise, Windfall', status: 'done' }, { id: 'mondstadt/windrise-windfall', name: 'x', status: 'open' }]), links);
  assert.deepStrictEqual([mixed.markers.sure, mixed.partial], [[], 1]);
  // zwei Zeilen mit dem Namen einer unbekannten Quest: zählt einmal als „nicht auf der Karte“
  const unknown = QI.plan(parse([{ name: 'No such quest', region: 'liyue', status: 'done' }, { name: 'No such quest', region: 'liyue', status: 'done' }]), links);
  assert.deepStrictEqual([unknown.rows.done, unknown.notOnMap], [2, ['No such quest']]);
});

// ---- mit den echten Daten ----

test('echte Daten: alle Quests der Reputationslisten werden gefunden', () => {
  const reputation = Object.values(real.quests).filter((q) => q.rep);
  assert(reputation.length > 100);
  const parsed = parse(reputation.map((q) => ({ name: q.name, region: q.region, status: 'done' })));
  const result = QI.plan(parsed, real);
  assert.deepStrictEqual(result.notOnMap, []);
  assert.deepStrictEqual(result.ambiguous, []);
  assert.strictEqual(result.rows.done, reputation.length);
  assert(result.markers.sure.length + result.markers.probable.length > 150);
});

test('echte Daten: jede Quest wird auch über ihre id und ohne Gebiet gefunden, wo der Name eindeutig ist', () => {
  const names = new Map();
  for (const q of Object.values(real.quests)) names.set(QI.normalize(q.name), (names.get(QI.normalize(q.name)) || 0) + 1);
  for (const [slug, q] of Object.entries(real.quests)) {
    assert.strictEqual(QI.resolve({ id: slug, name: '', region: '' }, real), slug);
    assert.strictEqual(QI.resolve({ id: '', name: q.name, region: q.region }, real), slug, slug);
    const unique = names.get(QI.normalize(q.name)) === 1;
    assert.strictEqual(QI.resolve({ id: '', name: q.name, region: '' }, real), unique ? slug : 'ambiguous', slug);
  }
});

test('echte Daten: Mondstadt wie auf shays Bildschirmfotos (23 von 25), ohne die zwei offenen', () => {
  const mondstadt = Object.values(real.quests).filter((q) => q.region === 'mondstadt' && q.rep);
  const open = new Set(['Mondstadt and Its Archon', 'Equivalent Exchange']);
  const parsed = parse(mondstadt.map((q) => ({ name: q.name, region: 'mondstadt', status: open.has(q.name) ? 'open' : 'done' })));
  const result = QI.plan(parsed, real);
  assert(result.markers.sure.length > 5);
  for (const id of QI.idsFor(result, 'all')) {
    const marker = real.markers[id];
    assert(marker.q.every((slug) => !open.has(real.quests[slug].name)), `marker ${id} hängt an einer offenen Quest`);
  }
});

test('Ausgabe des Scanners (shays Mondstadt-Liste, 23 von 25): zählt wie das Spiel', () => {
  const text = fs.readFileSync(path.join(__dirname, 'samples', 'quest-list-mondstadt.json'), 'utf8');
  const parsed = QI.parseQuestFile(text);
  assert.strictEqual(parsed.ok, true);
  const result = QI.plan(parsed, real);
  assert.deepStrictEqual([result.rows.done, result.rows.open], [23, 2]);
  assert.deepStrictEqual(result.notOnMap, ['For a Tomorrow Without Tears', 'Song of the Dragon and Freedom', 'The Outlander Who Caught the Wind']);
  assert.deepStrictEqual(result.regions.map((r) => [r.region, r.done, r.listDone, r.listTotal, r.mismatch]), [['mondstadt', 23, 23, 25, false]]);
  assert.deepStrictEqual([result.markers.sure.length, result.markers.probable.length], [15, 4]);
  assert(!/\buid\b/i.test(text), 'keine Konto-Angaben in der Datei');
});

test('Ausgabe des Scanners mit doppeltem Titel (Liyue, „Treasure Lost, Treasure Found“ zweimal)', () => {
  const load = (name) => {
    const text = fs.readFileSync(path.join(__dirname, 'samples', `quest-list-liyue-repeated-title-${name}.json`), 'utf8');
    assert(!/\buid\b/i.test(text), 'keine Konto-Angaben in der Datei');
    const parsed = QI.parseQuestFile(text);
    assert.strictEqual(parsed.ok, true);
    return QI.plan(parsed, real);
  };
  const hasMarker = (result, id) => result.markers.probable.map(String).includes(String(id));
  // beide Zeilen erledigt: die Quest zählt, ihr Marker 4520 (wahrscheinlich) wird gesetzt, Gebietszahl 43 = Kopf der Liste
  const both = load('both-done');
  assert.deepStrictEqual([both.rows.done, both.rows.open, both.partial], [43, 17, 0]);
  assert.deepStrictEqual(both.regions.map((r) => [r.region, r.done, r.listDone, r.listTotal, r.mismatch]), [['liyue', 43, 43, 60, false]]);
  assert.strictEqual(hasMarker(both, 4520), true);
  assert.strictEqual(both.markers.probable.length, 38);
  // eine Zeile offen: Quest und Marker 4520 bleiben unberührt, die Datei sagt es, die Gebietszahl 42 stimmt trotzdem
  const one = load('one-open');
  assert.deepStrictEqual([one.rows.done, one.rows.open, one.partial], [42, 18, 1]);
  assert.deepStrictEqual(one.regions.map((r) => [r.region, r.done, r.listDone, r.listTotal, r.mismatch]), [['liyue', 42, 42, 60, false]]);
  assert.strictEqual(hasMarker(one, 4520), false);
  assert.strictEqual(one.markers.probable.length, 37);
  assert.strictEqual(QI.summarize(one).partial, 1);
  // sonst gleich: dieselben sicheren Marker, dieselben Quests ohne Marker
  assert.deepStrictEqual(one.markers.sure, both.markers.sure);
  assert.deepStrictEqual(one.notOnMap, both.notOnMap);
});

// ---- Fundliste ----

test('Fundliste: addMany/removeMany, speichern, Sicherung', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quest-import-'));
  try {
    const target = path.join(dir, 'found.json');
    fs.writeFileSync(target, JSON.stringify({ ids: [10, 11] }));
    const store = new FoundStore(target, { backupDir: path.join(dir, 'backups') });
    assert.deepStrictEqual(store.addMany([11, 12, '13', 12, 'x', NaN]), [12, 13]);
    assert.deepStrictEqual(store.addMany([10, 12]), []);
    backup.snapshot(target, path.join(dir, 'backups'));
    store.flush();
    assert.deepStrictEqual(backup.readIds(target).sort(), [10, 11, 12, 13]);
    assert.strictEqual(backup.list(path.join(dir, 'backups'), 'found').length >= 1, true);
    assert.deepStrictEqual(store.removeMany([12, 13, 99]), [12, 13]);
    store.flush();
    assert.deepStrictEqual(backup.readIds(target).sort(), [10, 11]);
    // die Sicherung hat den Stand vor dem Import
    const saved = backup.latest(path.join(dir, 'backups'), 'found');
    assert.deepStrictEqual(saved.ids.sort(), [10, 11]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- Ablauf (ImportSession) mit echten Fundlisten in einem Temp-Ordner ----

function sessionFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quest-session-'));
  const files = { 1: path.join(dir, 'found.json'), 2: path.join(dir, 'found-2.json') };
  fs.writeFileSync(files[1], JSON.stringify({ ids: [1, 500] }));
  const calls = [];
  const state = { known: new Set([1, 2, 3, 4, 5, 6, 7, 8, 500]) };
  const session = new QI.ImportSession({
    links,
    knownIds: () => state.known,
    foundIds: (profile) => {
      const ids = backup.readIds(files[profile]);
      return ids ? new Set(ids) : null;
    },
    change: (profile, ids, mode) => {
      calls.push([profile, mode, [...ids].sort()]);
      const store = new FoundStore(files[profile], { backupDir: path.join(dir, 'backups') });
      const changed = mode === 'add' ? store.addMany(ids) : store.removeMany(ids);
      store.flush();
      return changed;
    },
  });
  return { dir, files, calls, state, session, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const doneFile = file([
  { name: 'Windrise, Windfall', region: 'mondstadt', status: 'done' },
  { name: 'Pressing Deadlines', region: 'liyue', status: 'done' },
]);

test('Ablauf: prüfen, nur die sicheren markieren, Rückgängig', () => {
  const fx = sessionFixture();
  try {
    const prepared = fx.session.prepare('2', doneFile);
    assert.deepStrictEqual([prepared.summary.sure, prepared.summary.probable, prepared.summary.alreadyFound], [1, 2, 0]);
    assert.strictEqual(prepared.summary.questsMatched, 2);
    assert.strictEqual('result' in prepared.summary, false);
    assert.strictEqual(fx.session.apply('bogus'), null, 'ungültiger Modus tut nichts');
    assert.deepStrictEqual(fx.session.apply('sure'), { profile: '2', added: 1 });
    assert.deepStrictEqual(backup.readIds(fx.files[2]), [1]);
    assert.strictEqual(fx.session.apply('sure'), null, 'zweimal geht nicht');
    assert.deepStrictEqual(fx.session.undo(), { profile: '2', removed: 1 });
    assert.deepStrictEqual(backup.readIds(fx.files[2]), []);
    assert.strictEqual(fx.session.undo(), null);
  } finally {
    fx.cleanup();
  }
});

test('Ablauf: schon gefundene Marker werden nicht angefasst', () => {
  const fx = sessionFixture();
  try {
    const prepared = fx.session.prepare('1', doneFile);
    assert.deepStrictEqual([prepared.summary.sure, prepared.summary.probable, prepared.summary.alreadyFound], [0, 2, 1]);
    assert.deepStrictEqual(fx.session.apply('sure'), { profile: '1', added: 0 });
    assert.deepStrictEqual(fx.session.undo(), { profile: '1', removed: 0 });
  } finally {
    fx.cleanup();
  }
});

test('Ablauf: alle markieren, anderes Profil ohne Datei, Rückgängig nimmt nur Neues zurück', () => {
  const fx = sessionFixture();
  try {
    fx.session.prepare('2', doneFile);
    assert.deepStrictEqual(fx.session.apply('all'), { profile: '2', added: 3 });
    assert.deepStrictEqual(backup.readIds(fx.files[2]).sort((a, b) => a - b), [1, 2, 8]);
    // Profil 1 blieb unberührt
    assert.deepStrictEqual(backup.readIds(fx.files[1]).sort((a, b) => a - b), [1, 500]);
    assert.deepStrictEqual(fx.session.undo(), { profile: '2', removed: 3 });
    assert.deepStrictEqual(backup.readIds(fx.files[2]), []);

    fx.session.prepare('1', doneFile);
    assert.deepStrictEqual(fx.session.apply('all'), { profile: '1', added: 2 });
    assert.deepStrictEqual(backup.readIds(fx.files[1]).sort((a, b) => a - b), [1, 2, 8, 500]);
    assert.deepStrictEqual(fx.session.undo(), { profile: '1', removed: 2 });
    assert.deepStrictEqual(backup.readIds(fx.files[1]).sort((a, b) => a - b), [1, 500], 'Marker 1 war schon vorher gefunden und bleibt');
  } finally {
    fx.cleanup();
  }
});

test('Ablauf: Fehler ändern nichts, Abbrechen verwirft die Vorbereitung', () => {
  const fx = sessionFixture();
  try {
    assert.strictEqual(fx.session.prepare('1', 'not json').error, 'json');
    assert.strictEqual(fx.session.apply('all'), null);
    fx.state.known = null;
    assert.strictEqual(fx.session.prepare('1', doneFile).error, 'data');
    fx.state.known = new Set([1, 2, 8]);
    fs.writeFileSync(fx.files[2], '{ kaputt');
    assert.strictEqual(fx.session.prepare('2', doneFile).error, 'profile');
    assert.strictEqual(fx.session.prepare('1', doneFile).summary.sure, 0, 'Marker 1 ist schon gefunden');
    fx.session.cancel();
    assert.strictEqual(fx.session.apply('all'), null);
    assert.deepStrictEqual(fx.calls, []);
    // eine neue Datei ersetzt die alte Vorbereitung
    fx.session.prepare('1', doneFile);
    fx.session.prepare('1', file([{ name: 'Part A', region: 'natlan', status: 'done' }]));
    assert.deepStrictEqual(fx.session.apply('all'), { profile: '1', added: 0 }, 'Marker 4 ist nicht in den Daten');
    fx.session.reset();
    assert.strictEqual(fx.session.undo(), null);
  } finally {
    fx.cleanup();
  }
});

console.log(`${count} Tests ok`);
