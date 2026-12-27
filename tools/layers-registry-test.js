// Prüft die Ebenen-Registry ohne Netz und ohne Bilder: Stockwerke der Zusatzkarten, Zuordnung der Marker, Sichtbarkeit.
//   node tools/layers-registry-test.js
const assert = require('assert');
const Layers = require('../src/shared/layers');
const raw = require('../src/data/layers.json');

const registry = Layers.create(raw);
const ids = new Set();
for (const o of raw.overlays) {
  assert(!ids.has(o.id), `Stockwerk-Id ${o.id} doppelt`);
  ids.add(o.id);
  if (o.map) assert(registry.indexOfKey(o.map) > 0, `Stockwerk ${o.id}: Karte ${o.map} unbekannt`);
}
assert.strictEqual(registry.count, 1 + raw.maps.length + raw.overlays.length);

// Teyvat-Stockwerke behalten ihre Nummern (vor den Stockwerken der Zusatzkarten) und liegen auf der Oberfläche
const teyvatFloors = raw.overlays.filter((o) => !o.map);
teyvatFloors.forEach((o, i) => {
  const layer = registry.layers[registry.indexOfKey(`floor:${o.id}`)];
  assert.strictEqual(layer.index, 1 + raw.maps.length + i, `Reihenfolge von floor:${o.id}`);
  assert.strictEqual(layer.parent, 0);
  assert.strictEqual(layer.frame, 0);
});

// Stockwerk einer Zusatzkarte: teilt deren frame, parent = die Karte
const asm = registry.indexOfKey('ancient_sacred_mountain');
const b1 = registry.indexOfKey('floor:221');
assert(asm > 0 && b1 > 0);
assert.strictEqual(registry.layers[b1].parent, asm);
assert.strictEqual(registry.layers[b1].frame, registry.layers[asm].frame);
assert.notStrictEqual(registry.layers[asm].frame, 0);

// Marker: Stockwerk laut meta, auch auf Zusatzkarten; anderes Stockwerk oder fremde Karte → die Karte selbst
assert.strictEqual(registry.markerLayer(36, 'l=83330|164|221'), b1);
assert.strictEqual(registry.markerLayer(36, ''), asm);
assert.strictEqual(registry.markerLayer(36, 'l=1|2|78'), asm, 'Stockwerk einer anderen Karte zählt nicht');
assert.strictEqual(registry.markerLayer(37, 'l=83330|164|221'), registry.indexOfKey('temple_of_space'));
assert.strictEqual(registry.markerLayer(2, 'l=1|2|78'), registry.indexOfKey('floor:78'));
assert.strictEqual(registry.markerLayer(2, ''), 0);
assert.strictEqual(registry.markerLayer(999, ''), -1);

// Sichtbarkeit (wie die Nutzlast der Markerdaten)
const payload = registry.layers.map((l) => ({ key: l.key, kind: l.kind, frame: l.frame, name: l.name, group: l.group, parent: l.parent }));
const visible = (current, marker) => Layers.visible(payload, current, marker);
const f78 = registry.indexOfKey('floor:78');
assert(visible(asm, b1), 'die Karte zeigt auch die Marker ihrer Stockwerke');
assert(!visible(b1, asm), 'ein Stockwerk zeigt nur seine eigenen');
assert(visible(b1, b1));
assert(visible(0, f78), 'Oberfläche zeigt Marker der Stockwerke von Teyvat');
assert(!visible(f78, 0));
assert(!visible(0, asm), 'Oberfläche zeigt keine Zusatzkarten');
assert(!visible(0, b1), 'Oberfläche zeigt keine Stockwerke von Zusatzkarten');
assert(!visible(registry.indexOfKey('temple_of_space'), b1));

// Stockwerke in der Nähe: nur die der eigenen Karte
const rect = registry.layers[b1].rect;
const cx = rect.x + rect.w / 2;
const cy = rect.y + rect.h / 2;
assert(registry.floorsNear(cx, cy, 0, asm).includes(b1));
assert(!registry.floorsNear(cx, cy, 0, 0).includes(b1));
assert(!registry.floorsNear(cx, cy, 0, registry.indexOfKey('temple_of_space')).includes(b1));
// Name of the area for the minimap hint: maps of their own and their floors, nothing for Teyvat and its floors
assert.strictEqual(registry.areaName(0), null);
assert.strictEqual(registry.areaName(asm), registry.layers[asm].name);
assert.strictEqual(registry.areaName(b1), `${registry.layers[asm].name} ${registry.layers[b1].name}`);
assert.strictEqual(registry.areaName(registry.indexOfKey('floor:78')), null);
assert.strictEqual(registry.areaName(-1), null);

console.log(`ok: ${registry.count} Ebenen, ${raw.overlays.filter((o) => o.map).length} Stockwerke auf Zusatzkarten`);
