// Referenz (Merkmale der ganzen Karte) aus den Kacheln aufbauen.
// loadTileRgba(z, urlX, urlY) → 256×256 RGBA oder null (schwarz/fehlt).
// Dazu Referenzen für Stockwerk-Bilder (buildFloor) und Zusatzkarten (build mit layer).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./matcher-core'), require('../shared/geo'));
  else root.ReferenceBuilder = factory(root.MatcherCore, root.Geo);
})(typeof self !== 'undefined' ? self : this, function (MatcherCore, Geo) {
  const TILE = 256;
  const CORE_TILES = 6;
  const MARGIN_TILES = 1;

  function blocksForLevel(tileset, z) {
    const b = tileset.tileBounds[z];
    const half = 2 ** (z - 1);
    const tx0 = b.minX + half;
    const tx1 = b.maxX + half;
    const ty0 = half - b.maxY - 1;
    const ty1 = half - b.minY - 1;
    const blocks = [];
    for (let by = ty0; by <= ty1; by += CORE_TILES) {
      for (let bx = tx0; bx <= tx1; bx += CORE_TILES) {
        blocks.push({ z, coreTx: bx, coreTy: by, coreW: Math.min(CORE_TILES, tx1 - bx + 1), coreH: Math.min(CORE_TILES, ty1 - by + 1) });
      }
    }
    return blocks;
  }

  async function buildLevelBlock(cv, block, loadTileRgba, options, layer) {
    const half = 2 ** (block.z - 1);
    const tilesW = block.coreW + 2 * MARGIN_TILES;
    const tilesH = block.coreH + 2 * MARGIN_TILES;
    const width = tilesW * TILE;
    const height = tilesH * TILE;
    const rgba = new Uint8Array(width * height * 4);
    let coreHasContent = false;

    // Kacheln eines Blocks gleichzeitig laden (jede ist ein Aufruf an den Hauptprozess)
    const jobs = [];
    for (let j = 0; j < tilesH; j++) {
      for (let i = 0; i < tilesW; i++) {
        const tx = block.coreTx - MARGIN_TILES + i;
        const ty = block.coreTy - MARGIN_TILES + j;
        jobs.push(loadTileRgba(block.z, tx - half, half - ty - 1));
      }
    }
    const tiles = await Promise.all(jobs);
    for (let j = 0; j < tilesH; j++) {
      for (let i = 0; i < tilesW; i++) {
        const tile = tiles[j * tilesW + i];
        if (!tile) continue;
        const inCore = i >= MARGIN_TILES && j >= MARGIN_TILES && i < MARGIN_TILES + block.coreW && j < MARGIN_TILES + block.coreH;
        if (inCore) coreHasContent = true;
        for (let row = 0; row < TILE; row++) {
          const src = row * TILE * 4;
          const dst = ((j * TILE + row) * width + i * TILE) * 4;
          rgba.set(tile.subarray(src, src + TILE * 4), dst);
        }
      }
    }
    if (!coreHasContent) return null;

    const mapPerPx = 2 ** (Geo.BASE_ZOOM - block.z);
    return MatcherCore.referenceBlock(cv, rgba, width, height, {
      layer,
      level: block.z,
      mapPerPx,
      originX: (block.coreTx - MARGIN_TILES) * TILE * mapPerPx,
      originY: (block.coreTy - MARGIN_TILES) * TILE * mapPerPx,
      coreX: MARGIN_TILES * TILE,
      coreY: MARGIN_TILES * TILE,
      coreW: block.coreW * TILE,
      coreH: block.coreH * TILE,
    }, options);
  }

  // Teyvat (Oberfläche) bekommt dreimal so viele Merkmale je Fläche wie MatcherCore.DEFAULTS.reference.density:
  // Bei 0,0006 liefert die Referenz auf einem normal gezoomten Bildschirm weit weniger Merkmale (~550) als die Aufnahme
  // (1500) → in Natlan (glattes Gelände, wenig starke Ecken) blieben oft nur 12–47 Inlier und die Karte wurde nicht
  // erkannt. Bei 0,0018 sind es ~1650, etwa so viele wie die Aufnahme. Mehr bringt nichts (die Aufnahme hat nicht mehr).
  // Zusatzkarten und Stockwerke behalten ihre eigene Dichte.
  const SURFACE_DENSITY = 0.0018;
  // Zusatzkarten (Enkanomiya, Chasm, …) ebenso: bei 0,0006 sind es auf einem normal gezoomten Bildschirm nur etwa 550 Merkmale,
  // die Karte der Ancient Sacred Mountain wurde mit 27 Inliern gerade noch erkannt, Frost Moon in 2 von 3 Fällen nicht
  const MAP_DENSITY = 0.0018;

  // layer: Ebene, der die Punkte gehören (Zusatzkarte); Oberfläche = 0
  async function build(cv, tileset, levels, loadTileRgba, options, onProgress, layer = 0) {
    if (!(options && options.reference && options.reference.density)) {
      options = { ...(options || {}), reference: { ...((options && options.reference) || {}), density: layer === 0 ? SURFACE_DENSITY : MAP_DENSITY } };
    }
    const all = levels.filter((z) => tileset.tileBounds[z]).flatMap((z) => blocksForLevel(tileset, z));
    const results = [];
    for (let i = 0; i < all.length; i++) {
      // Zwischen den Blöcken dem Rest der Seite Luft lassen (der Tracker läuft währenddessen weiter)
      await new Promise((resolve) => setTimeout(resolve, 0));
      const res = await buildLevelBlock(cv, all[i], loadTileRgba, options, layer);
      if (res && res.count) results.push(res);
      if (onProgress) onProgress(i + 1, all.length);
    }
    return MatcherCore.buildReference(results);
  }

  // Stockwerk: Bild img = { data (RGBA, Transparenz zählt als schwarz), width, height } liegt im Rechteck layer.rect
  // (Kartenpixel). Je Zoomstufe herunterskaliert, wie die Kachelstufen; feiner als das Bild gibt es keine Stufe.
  // Zeichnungen mit wenigen, klaren Linien → mehr Merkmale je Fläche als bei Kacheln.
  // Merkmale je Kartenpixel des Stufenbilds: grob (Stufe 11/12) dichter, weil dort wenig Bild für viele Zeichen steht und
  // die Suche beim weiten Auszoomen sonst scheitert; die nahen Stufen haben auch so genug
  const FLOOR_DENSITY = { 11: 0.012, 12: 0.01, 13: 0.004, 14: 0.0015 };
  const FLOOR_MIN_SIDE = 96;
  // Mindestzahl Merkmale je Stufe eines Stockwerks: kleine Stockwerke (Festung von Meropide: 125-350 Bildpunkte) bekamen nach der
  // Dichte nur 90-140 und wurden auf der großen Karte mit 12-15 Inliern gerade noch oder gar nicht erkannt
  // (FLOOR_MIN_FEATURES in the environment overrides it for tests in Node; the tracker window has no `process`, and touching it
  // here would stop this file from loading there at all: ReferenceBuilder would be undefined)
  const FLOOR_MIN_FEATURES = Number(typeof process !== 'undefined' && process.env ? process.env.FLOOR_MIN_FEATURES : 0) || 300;

  function buildFloor(cv, layer, img, levels, options) {
    const rect = layer.rect;
    const zNative = Geo.BASE_ZOOM + Math.log2(img.width / rect.w);
    const opaque = new Uint8ClampedArray(img.data.length);
    for (let i = 0; i < img.data.length; i += 4) {
      const a = img.data[i + 3] / 255;
      opaque[i] = img.data[i] * a;
      opaque[i + 1] = img.data[i + 1] * a;
      opaque[i + 2] = img.data[i + 2] * a;
      opaque[i + 3] = 255;
    }
    const source = new cv.Mat(img.height, img.width, cv.CV_8UC4);
    source.data.set(opaque);
    const results = [];
    for (const z of levels) {
      const factor = 2 ** (zNative - z);
      if (factor < 0.7) continue;
      const width = Math.round(img.width / factor);
      const height = Math.round(img.height / factor);
      if (Math.min(width, height) < FLOOR_MIN_SIDE) continue;
      let level = source;
      // Breite gleich, Höhe durch Runden um 1 anders: auch dann skalieren (sonst passt die Größe nicht zum Bild)
      if (width !== img.width || height !== img.height) {
        level = new cv.Mat();
        cv.resize(source, level, new cv.Size(width, height), 0, 0, cv.INTER_AREA);
      }
      const settings = { ...(options || {}), reference: { ...((options && options.reference) || {}), density: FLOOR_DENSITY[z] || 0.0015 } };
      const res = MatcherCore.referenceBlock(cv, level.data, width, height, {
        layer: layer.index,
        level: z,
        mapPerPx: rect.w / width,
        originX: rect.x,
        originY: rect.y,
        coreX: 0,
        coreY: 0,
        coreW: width,
        coreH: height,
        minFeatures: FLOOR_MIN_FEATURES,
      }, settings);
      if (level !== source) level.delete();
      if (res.count) results.push(res);
    }
    source.delete();
    return results;
  }

  // Ein Teil der Zusatzebenen-Referenz (Layers.pieces): eine Zusatzkarte oder eine Gruppe Stockwerke.
  // io = { tile(z, x, y, layerKey) → RGBA | null, floorImage(index) → { data, width, height } | null }
  // levels = { maps, floors }; onProgress(0…1). Fehlende Kacheln/Bilder (io wirft) brechen den Teil ab: nichts Halbes speichern
  async function buildPiece(cv, piece, io, levels, options, onProgress) {
    if (piece.kind === 'map') {
      const layer = piece.layers[0];
      return build(cv, piece.tileset, levels.maps, (z, x, y) => io.tile(z, x, y, layer.key), options,
        onProgress ? (done, total) => onProgress(done / total) : null, layer.index);
    }
    const parts = [];
    for (let i = 0; i < piece.layers.length; i++) {
      const layer = piece.layers[i];
      const img = await io.floorImage(layer.index);
      if (img) parts.push(MatcherCore.buildReference(buildFloor(cv, layer, img, levels.floors, options)));
      if (onProgress) onProgress((i + 1) / piece.layers.length);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return MatcherCore.mergeReferences(parts);
  }

  return { build, blocksForLevel, buildFloor, buildPiece, SURFACE_DENSITY, MAP_DENSITY };
});
