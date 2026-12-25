// Ebenen der Karte: Oberfläche (Teyvat), Stockwerke/Unterwasser (Bilder über Teyvat), Zusatzkarten (Enkanomiya …).
// Gemeinsam für Hauptprozess, Overlay, Tracker und Tools; Rohdaten in src/data/layers.json (tools/import-layers.js).
//
// - Ebene 0 = Oberfläche: Teyvat-Kacheln (src/data/tileset.js)
// - Stockwerk: ein Bild mit lng/lat-Rahmen, liegt in Teyvats Kartenpixeln (gleiche Koordinaten wie die Oberfläche),
//   z. B. Fontaine unter Wasser, Verliese, Gebirge. Name B1…B6 / L1…L5, Gruppe = Stockwerke desselben Orts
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
      const x0 = Geo.lngToMapX(o.west);
      const x1 = Geo.lngToMapX(o.east);
      const y0 = Geo.latToMapY(o.north);
      const y1 = Geo.latToMapY(o.south);
      const layer = {
        index: layers.length,
        key: `floor:${o.id}`,
        kind: 'floor',
        frame: 0,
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

    return {
      layers,
      count: layers.length,
      byKey,
      indexOfKey: (key) => (byKey.has(key) ? byKey.get(key) : -1),
      // Ebene eines Markers: Zusatzkarte nach mid, sonst Stockwerk laut meta, sonst Oberfläche
      markerLayer(mid, meta) {
        const m = Number(mid);
        if (m !== TEYVAT_MID) return byMid.has(m) ? byMid.get(m) : -1;
        return floorOfMeta(meta);
      },
      // Stockwerke, deren Bild näher als radius (Kartenpixel) am Punkt liegt (radius 0: das Bild überdeckt den Punkt)
      floorsNear(x, y, radius = 0) {
        const hit = [];
        for (const l of layers) {
          if (l.kind !== 'floor') continue;
          const r = l.rect;
          if (x >= r.x - radius && x <= r.x + r.w + radius && y >= r.y - radius && y <= r.y + r.h + radius) hit.push(l.index);
        }
        return hit;
      },
      siblings: (index) => (layers[index] && layers[index].kind === 'floor' ? floorsByGroup.get(layers[index].group) : []),
    };
  }

  // Marker der Ebene `marker` auf der angezeigten Ebene `current` zeigen?
  // - Oberfläche: wie bisher alle Marker von Teyvat, auch die mit Stockwerk (nur Zusatzkarten nicht)
  // - sonst nur die der Ebene selbst
  // layers = Array mit kind je Ebene (Registry.layers oder Nutzlast der Markerdaten)
  function visible(layers, current, marker) {
    if (current === marker) return true;
    return current === SURFACE && !!layers[marker] && layers[marker].kind !== 'map';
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

  return { SURFACE, TEYVAT_MID, create, visible, tileBounds, tileset };
});
