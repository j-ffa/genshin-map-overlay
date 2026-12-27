// Ebenen der Karte: Oberfläche (Teyvat), Stockwerke/Unterwasser (Bilder über Teyvat), Zusatzkarten (Enkanomiya …).
// Gemeinsam für Hauptprozess, Overlay, Tracker und Tools; Rohdaten in src/data/layers.json (tools/import-layers.js).
//
// - Ebene 0 = Oberfläche: Teyvat-Kacheln (src/data/tileset.js)
// - Stockwerk: ein Bild mit lng/lat-Rahmen, liegt in den Kartenpixeln seiner Karte (gleiche Koordinaten wie die Karte darunter),
//   z. B. Fontaine unter Wasser, Verliese, Gebirge, auch Stockwerke einer Zusatzkarte (Ancient Sacred Mountain B1).
//   Name B1…B6 / L1…L5, Gruppe = Stockwerke desselben Orts, parent = Ebene der Karte darunter (0 = Oberfläche)
// - Zusatzkarte: eigene Kacheln und eigene Koordinaten (frame ≠ 0), Marker mit anderer Karten-Id (mid)
// Kartenpixel wie überall: Pixel einer z13-Kachel (geo.js).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./geo'));
  else root.Layers = factory(root.Geo);
})(typeof self !== 'undefined' ? self : this, function (Geo) {
  const SURFACE = 0;
  const TEYVAT_MID = 2;

  // raw = Inhalt von layers.json
  function create(raw) {
    const layers = [{ index: 0, key: 'teyvat', kind: 'surface', frame: 0, name: 'Teyvat' }];
    const byKey = new Map([['teyvat', 0]]);
    const byMid = new Map([[TEYVAT_MID, 0]]);
    const byFloor = new Map();
    const floorsByGroup = new Map();

    for (const m of raw.maps) {
      const layer = { index: layers.length, key: m.key, kind: 'map', frame: layers.length, name: m.name, mid: m.mid, map: m };
      byKey.set(m.key, layer.index);
      byMid.set(m.mid, layer.index);
      layers.push(layer);
    }
    for (const o of raw.overlays) {
      // Stockwerk einer Zusatzkarte teilt deren Kartenpixel (frame); ohne Karte liegt es auf der Oberfläche
      const parent = o.map && byKey.has(o.map) ? layers[byKey.get(o.map)] : layers[0];
      const x0 = Geo.lngToMapX(o.west);
      const x1 = Geo.lngToMapX(o.east);
      const y0 = Geo.latToMapY(o.north);
      const y1 = Geo.latToMapY(o.south);
      const layer = {
        index: layers.length,
        key: `floor:${o.id}`,
        kind: 'floor',
        frame: parent.frame,
        parent: parent.index,
        name: o.name,
        id: o.id,
        group: o.group,
        url: o.url,
        // Rechteck des Bildes in Kartenpixeln
        rect: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 },
      };
      byKey.set(layer.key, layer.index);
      byFloor.set(o.id, layer.index);
      if (!floorsByGroup.has(o.group)) floorsByGroup.set(o.group, []);
      floorsByGroup.get(o.group).push(layer.index);
      layers.push(layer);
    }

    // Marker-Eintrag der Quelle: meta "l=<Eingänge>|<Gruppe>|<Stockwerk>" (auch mit "i;" davor)
    function floorOfMeta(meta) {
      if (!meta || meta.indexOf('l=') < 0) return 0;
      for (const part of String(meta).split(';')) {
        if (!part.startsWith('l=')) continue;
        const floor = Number(part.slice(2).split('|')[2]) || 0;
        return byFloor.get(floor) || 0;
      }
      return 0;
    }

    // Stockwerk, das der Marker meint, falls es zur Karte `parent` gehört (sonst -1)
    function floorOn(meta, parent) {
      const index = floorOfMeta(meta);
      return index && layers[index].parent === parent ? index : -1;
    }

    return {
      layers,
      count: layers.length,
      byKey,
      indexOfKey: (key) => (byKey.has(key) ? byKey.get(key) : -1),
      // Ebene eines Markers: Stockwerk laut meta (auch auf Zusatzkarten), sonst Zusatzkarte nach mid, sonst Oberfläche
      markerLayer(mid, meta) {
        const m = Number(mid);
        if (m !== TEYVAT_MID) {
          if (!byMid.has(m)) return -1;
          const map = byMid.get(m);
          const floor = floorOn(meta, map);
          return floor >= 0 ? floor : map;
        }
        return floorOfMeta(meta);
      },
      // Stockwerke der Karte `parent` (0 = Oberfläche), deren Bild näher als radius (Kartenpixel) am Punkt liegt
      // (radius 0: das Bild überdeckt den Punkt)
      floorsNear(x, y, radius = 0, parent = 0) {
        const hit = [];
        for (const l of layers) {
          if (l.kind !== 'floor' || l.parent !== parent) continue;
          const r = l.rect;
          if (x >= r.x - radius && x <= r.x + r.w + radius && y >= r.y - radius && y <= r.y + r.h + radius) hit.push(l.index);
        }
        return hit;
      },
      // Name for the player of a map of its own or a floor of one ("Enkanomiya", "Ancient Sacred Mountain B1"); null on Teyvat
      // and its floors, whose names ("B1") say nothing without the area
      areaName(index) {
        const l = layers[index];
        if (!l || l.kind === 'surface') return null;
        if (l.kind === 'map') return l.name;
        return l.parent ? `${layers[l.parent].name} ${l.name}` : null;
      },
      siblings: (index) => (layers[index] && layers[index].kind === 'floor' ? floorsByGroup.get(layers[index].group) : []),
    };
  }

  // Marker der Ebene `marker` auf der angezeigten Ebene `current` zeigen?
  // - Oberfläche oder Zusatzkarte: alle ihre Marker, auch die ihrer Stockwerke (Zusatzkarten nicht auf der Oberfläche)
  // - Stockwerk: nur die Marker des Stockwerks selbst
  // layers = Array mit kind und parent je Ebene (Registry.layers oder Nutzlast der Markerdaten)
  function visible(layers, current, marker) {
    if (current === marker) return true;
    const m = layers[marker];
    return !!m && m.kind === 'floor' && (m.parent || 0) === current;
  }

  // Kachelbereich einer Zusatzkarte bei Stufe z, in URL-Koordinaten (wie tileset.tileBounds)
  function tileBounds(map, z) {
    if (map.tileBounds && map.tileBounds[z]) return map.tileBounds[z];
    const ext = map.extent || { zoom: 10, halfTiles: 2 };
    const half = ext.halfTiles * 2 ** (z - ext.zoom);
    return { minX: -half, maxX: half - 1, minY: -half, maxY: half - 1 };
  }

  // Kacheln einer Zusatzkarte wie ein Kachelsatz für ReferenceBuilder/DataStore
  function tileset(map) {
    const bounds = {};
    for (let z = map.minZoom; z <= map.maxZoom; z++) bounds[z] = tileBounds(map, z);
    return { version: map.key, url: map.url, minZoom: map.minZoom, maxZoom: map.maxZoom, tileBounds: bounds };
  }

  // ---------- Referenz der Zusatzebenen (Erkennungsdaten) ----------
  // Aus Teilen gebaut und einzeln gespeichert: je Zusatzkarte ein Teil, je FLOOR_CHUNK Stockwerke ein Teil.
  // So bleibt Fertiges erhalten, wenn die App währenddessen geschlossen wird.

  // Zoomstufen der Referenz; BUILD_VERSION hoch, wenn sich die Merkmale ändern (Dichte, Stufen, Verfahren)
  const MAP_LEVELS = [10, 11, 12, 13];
  const FLOOR_LEVELS = [11, 12, 13, 14];
  const BUILD_VERSION = 4;
  const FLOOR_CHUNK = 16;

  function hashText(text) {
    let hash = 0;
    for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) >>> 0;
    return hash.toString(16);
  }

  // Schlüssel der ganzen Referenz (Datei im Cache oder im Installer); ändert sich mit layers.json
  function referenceKey(raw) {
    return `refdb-layers-v${BUILD_VERSION}-${hashText(JSON.stringify(raw))}-${MAP_LEVELS.join('_')}-${FLOOR_LEVELS.join('_')}`;
  }

  // Kacheln einer Karte über alle Stufen (obere Grenze: Kinder schwarzer Kacheln fallen weg)
  function tileSlots(map, levels = MAP_LEVELS) {
    let sum = 0;
    for (const z of levels) {
      const b = tileBounds(map, z);
      if (b) sum += (b.maxX - b.minX + 1) * (b.maxY - b.minY + 1);
    }
    return sum;
  }

  // Teile der Referenz in fester Reihenfolge: Zusatzkarten, dann Stockwerke in Gruppen.
  // → [{ id, kind: 'map'|'floors', layers: [Ebenen], tileset?, key (Cache), weight (Aufwand, grob) }]
  function pieces(registry, raw) {
    const out = [];
    const mapsRaw = new Map((raw.maps || []).map((m) => [m.key, m]));
    for (const layer of registry.layers.filter((l) => l.kind === 'map')) {
      out.push({
        id: `map-${layer.key}`,
        kind: 'map',
        layers: [layer],
        tileset: tileset(layer.map),
        key: `refpart-v${BUILD_VERSION}-${hashText(JSON.stringify(mapsRaw.get(layer.key) || layer.key))}-${MAP_LEVELS.join('_')}-${layer.key}`,
        weight: 5,
      });
    }
    const floors = registry.layers.filter((l) => l.kind === 'floor');
    const overlays = new Map((raw.overlays || []).map((o) => [o.id, o]));
    for (let i = 0; i < floors.length; i += FLOOR_CHUNK) {
      const group = floors.slice(i, i + FLOOR_CHUNK);
      const text = JSON.stringify(group.map((l) => overlays.get(Number(String(l.key).replace('floor:', ''))) || l.key));
      out.push({
        id: `floors-${i / FLOOR_CHUNK}`,
        kind: 'floors',
        layers: group,
        key: `refpart-v${BUILD_VERSION}-${hashText(text)}-${FLOOR_LEVELS.join('_')}-floors-${i / FLOOR_CHUNK}`,
        weight: 0.5,
      });
    }
    return out;
  }

  return { SURFACE, TEYVAT_MID, MAP_LEVELS, FLOOR_LEVELS, BUILD_VERSION, FLOOR_CHUNK, create, visible, tileBounds, tileset, tileSlots, referenceKey, pieces };
});
