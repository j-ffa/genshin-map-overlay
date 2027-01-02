// Unsichtbares Tracker-Fenster: Aufnahme + Bildvergleich, Ergebnis an den Hauptprozess.
// Ablauf (Fluss, Verankern, Drift) in tracker-core.js, Drift-Prüfung im Worker (check-worker.js),
// Spielfigur auf der Minimap (Weltansicht) in minimap-core.js.
/* global MatcherCore, ReferenceBuilder, TrackerCore, MinimapCore, MinimapStatus, MapUi, TeleportCore, PlayerArrow, SiblingFloor, Hud, Layers, WorldUi */
const api = window.trackerApi;
const CAPTURE_WIDTH = 1280;
const FLOW_FPS = 30;
// Abgestimmt mit tools/bench-track.js an einer echten Kartenfahrt (Inazuma, viele Symbole):
// - Maske gegen Spiel-Symbole: lila, graue Ränder, dunkles Meer, breiterer Rand; Grobsuche ohne prior mit alter Maske
// - Worker prüft alle 250 ms, sicherer Treffer (≥ 30 Inlier) korrigiert sofort; ohne Worker wie bisher 1 s
const MASK = { purple: true, erode: 13, gray: 70, sea: 80 };
const CHECK_MS_WORKER = 250;
const CHECK_MS_INLINE = 1000;
// Minimap: Takt in der Weltansicht; Anker nur nach so langer Weltansicht (sonst wäre es eine verschobene Karte)
const MINIMAP_FPS = 15;
const MINIMAP_RECOVERY_FPS = 4;
const ANCHOR_AFTER_MS = 1500;
// A map lost this recently may still be open (dragging, zooming): the minimap hint keeps quiet over it
const STATUS_MAP_GRACE_MS = 1000;
// The map screen counts as on screen this long after the last frame that showed its zoom slider (frames come every 0.5 s)
const MAP_UI_HOLD_MS = 1500;
// The interface of the game world (Paimon and the icons beside the minimap) is looked for at most this often (the minimap corner
// comes up to 15 times a second; the detector takes about a millisecond)
const WORLD_UI_SAMPLE_MS = 100;
// ... and this often while the markers show (nothing to hide then; it only keeps "seen" fresh)
const WORLD_UI_TRACKING_SAMPLE_MS = 500;
// After the map was surely closed, frames of the fading map screen must not bring the map-screen memory back
const MAP_UI_BLOCK_MS = 1000;
const TELEPORT_TARGET_MAX_AGE_MS = 1200;
// So lange bleibt ein Fund der Wegpunkt-Auswahl brauchbar (zwischen Schließen der Karte und Ladebildschirm vergeht bis zu eine
// Sekunde; auf den Zusatzkarten gelingt die Zuordnung der Karte nur selten und dann oft nur einmal)
const TELEPORT_TARGET_KEEP_MS = 2500;
// Zwei Funde derselben Auswahl gelten als gleich, wenn sie höchstens 12 Kartenpixel oder diese Bildschirmpixel auseinanderliegen
// (Zusatzkarten sind weit herausgezoomt: 12 Kartenpixel sind dort nur 1-2 Bildschirmpixel, das Rauschen der Zuordnung ist größer)
const TELEPORT_SAME_SCREEN_PX = 6;
// Ein einzelner frischer Fund mit so vielen Inliern reicht als Ziel, auch ohne zweiten Fund (die Ankunftsprüfung fängt Fehler ab)
// (Zusatzkarten sind weit herausgezoomt und merkmalsarm: dort sind 20-40 Inlier schon ein guter Fund; ab 12 gilt die Karte als erkannt)
const TELEPORT_LONE_MIN_INLIERS = 20;
const TELEPORT_ARRIVAL_MS = 5000;
const TELEPORT_SCAN_INTERVAL_MS = 80;
// Pfeil der Spielfigur auf der großen Karte: Anker für die Minimap, wenn die Karte beim Erkennen schon verschoben war
// (in Natlan wurde die Karte oft erst nach Ziehen/Zoomen erkannt → Kartenmitte ≠ Figur → Minimap fand nichts)
const ARROW_SCAN_MS = 200;
const ARROW_AGREE_MAP_PX = 15;
const ARROW_ANCHOR_MIN_DIST = 25;
const MINIMAP_FALLBACK_MS = 1500;
const TELEPORT_EXIT_CONFIRM_MS = 250;
// Zusatzebenen: Kachelstufen der Zusatzkarten und der Stockwerk-Bilder in der Referenz (Layers.MAP_LEVELS …)
const MAP_LEVELS = Layers.MAP_LEVELS;
const FLOOR_LEVELS = Layers.FLOOR_LEVELS;
// Ohne Treffer auf Oberfläche/Zusatzkarten: Stockwerke nahe der letzten Position suchen, höchstens so oft
const FLOOR_SEARCH_INTERVAL_MS = 1000;
const FLOOR_SEARCH_MAX_AGE_MS = 120000;
const FLOOR_SEARCH_RADIUS = 400;
const REFUSAL_LOG_MS = 10000;
// Minimap-Ecke als Anteil des Bildes (420×330 bei 1920×1080): zeigt das Stockwerk auch ohne offene Karte → nicht als Karte werten
const MINIMAP_AREA = [0, 0, 0.23, 0.32];

let cv = null;
let settings = null;
// Ebenen (Layers.create): Oberfläche, Zusatzkarten, Stockwerke
let registry = null;
let lastKnown = null;
let matcher = null;
let core = null;
let checker = null;
let checkSeq = 0;
let reader = null;
let stream = null;
let frameCanvas = null;
let frameCtx = null;
let cornerCanvas = null;
let cornerCtx = null;
let loadingCtx = null;
let minimap = null;
let minimapAnchor = null;
let playerArrow = null;
let lastArrowScan = -Infinity;
// Geschwister-Stockwerk statt der vom Abgleich gewählten Ebene (SiblingFloor), gilt solange die Karte so gesperrt bleibt
let layerFix = null;
let siblingChecked = null;
let siblingBusy = false;
let minimapFallback = null;
let minimapStartedAt = 0;
let teleportTarget = null;
let lastSighting = null;
let teleportLoading = false;
let teleportNonLoadingSince = null;
let teleportArrivalUntil = 0;
let teleportArrivalStats = null;
let lastTeleportScan = -Infinity;
let teleportSelectionStats = newTeleportSelectionStats();
let minimapShown = false;
// What the player is told next to the minimap while it shows no markers (minimap-status.js); key = last one sent to the overlay
const minimapStatus = new MinimapStatus.MinimapStatus();
let minimapStatusKey = '';
// Zoom slider of the big map seen on the last frames (map-ui.js): consecutive frames that showed it, time of the last sure sighting
// What the detector for the game world's interface (world-ui.js) has said lately: present, gone, or neither
const worldWatch = new WorldUi.Watch();
let lastWorldSampleAt = -Infinity;
let prevMapOpenForWorld = false;
let mapUiStreak = 0;
let mapUiSeenAt = -Infinity;
let mapUiBlockedUntil = 0;
// Stellen der Overlay-Symbole auf der Minimap (nur mit „In Screenshots sichtbar“ gesendet; leer = keine), die der Vergleich auslässt
let minimapIcons = [];
let unlockedSince = 0;
let lastSearch = 0;
let locked = false;
let running = false;
let building = false;
// Nur zur Fehlersuche (DevTools): letzte Versuche, Bild beim letzten Verlust
const recent = [];
let lostFrame = null;
let lastLockAt = 0;
let runningSince = 0;
let lastFrameAt = null;
let framesRead = 0;
let mapFrames = 0;
let lastCaptureState = '';
let lastCaptureLog = -Infinity;

// Runs independently of reader.read(), so a blocked read also appears in the log.
setInterval(() => {
  if (!running || !settings?.active || building) {
    lastCaptureState = '';
    return;
  }
  const now = performance.now();
  const frameAge = Math.round(now - (lastFrameAt ?? runningSince));
  const stalled = frameAge > Math.max(3000, settings.searchIntervalMs * 3);
  const state = stalled ? 'stalled' : lastFrameAt === null ? 'starting' : 'receiving';
  if (state === lastCaptureState && now - lastCaptureLog < 30000) return;
  lastCaptureState = state;
  lastCaptureLog = now;
  api.log(`map-capture: state=${state} frames=${framesRead} frameAgeMs=${frameAge} fullFrames=${mapFrames} locked=${core.locked}`);
}, 1000);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// key = i18n-Schlüssel, übersetzt wird im Hauptprozess
const status = (phase, key, params = {}, progress = 0) => api.status({ phase, key, params, progress });

async function loadCv() {
  const mod = window.cv;
  if (typeof mod.then === 'function') return mod;
  if (mod.Mat) return mod;
  return new Promise((resolve) => { mod.onRuntimeInitialized = () => resolve(mod); });
}

const tileCanvas = new OffscreenCanvas(256, 256);
const tileCtx = tileCanvas.getContext('2d', { willReadFrequently: true });
const tileCache = new Map();

async function tileRgba(z, x, y, layerKey = null) {
  const key = `${layerKey || ''}/${z}/${x}/${y}`;
  if (tileCache.has(key)) return tileCache.get(key);
  const bytes = await api.tile(z, x, y, layerKey);
  // false = Laden gescheitert (null = gibt es nicht/schwarz). Bei Zusatzkarten nichts Halbes in die Referenz bauen
  if (bytes === false && layerKey) throw new Error(`Kachel ${layerKey} ${z}/${x}/${y} nicht geladen`);
  let rgba = null;
  if (bytes && bytes.length) {
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
    tileCtx.clearRect(0, 0, 256, 256);
    tileCtx.drawImage(bitmap, 0, 0);
    bitmap.close();
    rgba = new Uint8Array(tileCtx.getImageData(0, 0, 256, 256).data.buffer);
  }
  if (tileCache.size > 300) tileCache.delete(tileCache.keys().next().value);
  tileCache.set(key, rgba);
  return rgba;
}

// ---------- Kachelbild für die Minimap ----------

const tileBitmaps = new Map();

function tileBitmap(z, x, y, layerKey = null) {
  const key = `${layerKey || ''}/${z}/${x}/${y}`;
  if (tileBitmaps.has(key)) return tileBitmaps.get(key);
  const loading = api.tile(z, x, y, layerKey)
    .then((bytes) => {
      if (bytes === false) tileBitmaps.delete(key); // Laden gescheitert: beim nächsten Mal neu versuchen
      return bytes && bytes.length ? createImageBitmap(new Blob([bytes], { type: 'image/jpeg' })) : null;
    })
    .catch(() => null);
  tileBitmaps.set(key, loading);
  if (tileBitmaps.size > 200) {
    const [oldKey, old] = tileBitmaps.entries().next().value;
    tileBitmaps.delete(oldKey);
    old.then((bmp) => bmp && bmp.close());
  }
  return loading;
}

// Stockwerk-Bilder für die Minimap, nach Ebenen-Index (Bild als Bitmap, nur einmal laden)
const floorBitmaps = new Map();

function floorBitmap(index) {
  if (floorBitmaps.has(index)) return floorBitmaps.get(index);
  const loading = api.floorImage(index)
    .then((bytes) => {
      if (bytes === false) floorBitmaps.delete(index);
      return bytes && bytes.length ? createImageBitmap(new Blob([bytes], { type: 'image/png' })) : null;
    })
    .catch(() => null);
  floorBitmaps.set(index, loading);
  if (floorBitmaps.size > 12) {
    const [oldKey, old] = floorBitmaps.entries().next().value;
    floorBitmaps.delete(oldKey);
    old.then((bmp) => bmp && bmp.close());
  }
  return loading;
}

// size×size um Kartenpunkt cx/cy der Ebene `layer` (Index), scale = Bildpixel je Kartenpixel (z13);
// Kachelstufe passend zum Maßstab, bei Zusatzkarten höchstens deren feinste Stufe, Stockwerk: das Bild selbst
// Kacheln (Oberfläche oder Zusatzkarte) in ctx zeichnen: Kartenpunkt (x0, y0) oben links, scale Bildpixel je Kartenpixel
async function drawTiles(ctx, map, layerKey, x0, y0, scale, size) {
  const z = Math.min(map ? map.maxZoom : 15, Math.max(11, 13 + Math.ceil(Math.log2(scale) - 0.25)));
  const tilePx = 256 * 2 ** (13 - z);
  const half = 2 ** (z - 1);
  const jobs = [];
  for (let ty = Math.floor(y0 / tilePx); ty <= Math.floor((y0 + size / scale) / tilePx); ty++) {
    for (let tx = Math.floor(x0 / tilePx); tx <= Math.floor((x0 + size / scale) / tilePx); tx++) {
      jobs.push(tileBitmap(z, tx - half, half - ty - 1, layerKey).then((bmp) => {
        if (bmp) ctx.drawImage(bmp, (tx * tilePx - x0) * scale, (ty * tilePx - y0) * scale, tilePx * scale, tilePx * scale);
      }));
    }
  }
  await Promise.all(jobs);
}

async function renderRegion(layer, cx, cy, scale, size) {
  const def = registry ? registry.layers[layer] : null;
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  const x0 = cx - size / (2 * scale);
  const y0 = cy - size / (2 * scale);
  if (def && def.kind === 'floor') {
    // Das Spiel zeigt ein Stockwerk über der Oberfläche (Insel mit Meer ringsum): erst Teyvat, dann das Stockwerk-Bild
    // mit seiner Transparenz darüber. Auf Schwarz passte die Minimap schlechter (Korrelation 0,5 statt 0,97).
    // Stockwerk einer Zusatzkarte (z. B. Ancient Sacred Mountain B1): die große Karte zeigt es allein auf dunklem Grund,
    // nicht über den Kacheln der Karte darunter (deren Meer gibt es dort nicht)
    if (!def.parent) await drawTiles(ctx, null, null, x0, y0, scale, size);
    const bmp = await floorBitmap(layer);
    if (bmp) {
      const r = def.rect;
      ctx.drawImage(bmp, (r.x - x0) * scale, (r.y - y0) * scale, r.w * scale, r.h * scale);
    }
    return ctx.getImageData(0, 0, size, size);
  }
  const map = def && def.kind === 'map' ? def.map : null;
  await drawTiles(ctx, map, map ? def.key : null, x0, y0, scale, size);
  return ctx.getImageData(0, 0, size, size);
}

function referenceKey() {
  // v2: dichtere Referenz der Oberfläche (ReferenceBuilder.SURFACE_DENSITY); v1 reichte in Natlan nicht für eine sichere Erkennung
  return `refdb-v2-${settings.tileset.version}-${settings.levels.join('_')}`;
}

function decodeImage(bytes) {
  return createImageBitmap(new Blob([bytes], { type: 'image/png' })).then((bitmap) => {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    return ctx.getImageData(0, 0, canvas.width, canvas.height);
  });
}

// ---------- Zusatzebenen im Hintergrund ----------

// Zählt Neustarts der Vorbereitung; Hintergrundarbeit einer älteren Runde bricht ab
let prepareToken = 0;
// Die Referenz enthält Zusatzkarten und Stockwerke (sonst nur Teyvat)
let layersLoaded = false;

function setExtras(key, percent) {
  api.extras(key ? { key, params: { percent: Math.round(percent * 100) }, progress: percent } : null);
}

// Referenz der Zusatzebenen (Zusatzkarten + Stockwerke), in dieser Reihenfolge:
// 1. fertige Datei im Cache (frühere Versionen), 2. fertige Datei aus dem Installer,
// 3. Teile im Cache, fehlende werden geladen und gebaut und sofort einzeln gespeichert (Abbruch kostet nur den laufenden Teil).
// → { ref, complete } oder null; bricht ab (null), sobald eine neuere Vorbereitung läuft
async function prepareLayerReference(force, token) {
  const raw = settings.layers;
  const key = Layers.referenceKey(raw);
  const stale = () => token !== prepareToken;
  const t0 = performance.now();
  const took = () => `${((performance.now() - t0) / 1000).toFixed(1)} s`;
  try {
    if (!force) {
      const cached = await api.loadReference(key, true);
      if (cached && cached.length) {
        api.log(`layers: Referenz aus dem Cache (${took()})`);
        return { ref: MatcherCore.deserializeReference(cached).ref, complete: true };
      }
      const shipped = await api.shippedLayerReference();
      if (shipped && shipped.length) {
        const { ref, meta } = MatcherCore.deserializeReference(shipped);
        if (meta.layersKey === key) {
          api.log(`layers: Referenz aus dem Installer (${took()})`);
          return { ref, complete: true };
        }
        api.log('layers: Referenz im Installer passt nicht zu den Kartendaten – wird selbst gebaut');
      }
    }

    const pieces = Layers.pieces(registry, raw);
    const parts = new Array(pieces.length).fill(null);
    const missing = [];
    for (let i = 0; i < pieces.length; i++) {
      const bytes = force ? null : await api.loadReference(pieces[i].key, true);
      if (bytes && bytes.length) parts[i] = MatcherCore.deserializeReference(bytes).ref;
      else missing.push(i);
    }
    if (stale()) return null;

    let failed = 0;
    if (missing.length) {
      api.log(`layers: ${pieces.length - missing.length} von ${pieces.length} Teilen im Cache, ${missing.length} werden gebaut`);
      // Nur laden, was die fehlenden Teile brauchen
      const maps = missing.filter((i) => pieces[i].kind === 'map').map((i) => pieces[i].layers[0].key);
      const floors = missing.filter((i) => pieces[i].kind === 'floors').flatMap((i) => pieces[i].layers.map((l) => l.index));
      setExtras('status.extrasDownload', 0);
      await api.prefetchLayers({ levels: MAP_LEVELS, maps, floors });
      if (stale()) return null;

      const io = {
        tile: (z, x, y, layerKey) => tileRgba(z, x, y, layerKey),
        floorImage: async (index) => {
          const bytes = await api.floorImage(index);
          if (bytes === false) throw new Error(`Stockwerk-Bild ${index} nicht geladen`);
          return bytes && bytes.length ? decodeImage(bytes) : null;
        },
      };
      const totalWeight = missing.reduce((sum, i) => sum + pieces[i].weight, 0);
      let doneWeight = 0;
      setExtras('status.extrasBuild', 0);
      for (const i of missing) {
        if (stale()) return null;
        const piece = pieces[i];
        const t = performance.now();
        try {
          const ref = await ReferenceBuilder.buildPiece(cv, piece, io, { maps: MAP_LEVELS, floors: FLOOR_LEVELS }, null,
            (fraction) => setExtras('status.extrasBuild', (doneWeight + fraction * piece.weight) / totalWeight));
          parts[i] = ref;
          await api.saveReference(piece.key, MatcherCore.serializeReference(ref, { layers: true, piece: piece.id }));
          api.log(`layers: ${piece.id} gebaut, ${ref.count} Merkmale (${((performance.now() - t) / 1000).toFixed(1)} s)`);
        } catch (err) {
          failed++;
          api.log(`layers: ${piece.id} nicht gebaut – ${err.message}`);
        }
        tileCache.clear();
        doneWeight += piece.weight;
        setExtras('status.extrasBuild', doneWeight / totalWeight);
      }
    }
    if (stale()) return null;
    const present = parts.filter(Boolean);
    if (!present.length) return null;
    api.log(`layers: Referenz aus Teilen zusammengesetzt (${took()}${failed ? `, ${failed} Teile fehlen` : ''})`);
    return { ref: MatcherCore.mergeReferences(present), complete: failed === 0 };
  } catch (err) {
    api.log(`layers: Referenz der Zusatzebenen nicht gebaut – ${err.message}`);
    return null;
  }
}

// Läuft nach der Oberfläche: Zusatzebenen vorbereiten, dann Matcher gegen die ganze Referenz tauschen.
async function prepareExtras(force, token, surfaceRef) {
  const t0 = performance.now();
  const result = await prepareLayerReference(force, token);
  if (token !== prepareToken) return;
  if (!result) {
    setExtras('status.extrasFailed', 0);
    return;
  }
  const merged = MatcherCore.mergeReferences([surfaceRef, result.ref]);
  // Nicht mitten in einer gehaltenen Karte tauschen (der Tausch setzt die Verfolgung zurück): kurz warten
  for (let waited = 0; core && core.locked && waited < 30000 && token === prepareToken; waited += 500) await sleep(500);
  if (token !== prepareToken) return;
  installMatcher(merged, MatcherCore.serializeReference(merged, { layers: true }), true);
  api.log(`layers: ${result.ref.count} Merkmale der Zusatzebenen, ${registry.count} Ebenen (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
  if (result.complete) setExtras(null);
  else setExtras('status.extrasFailed', 0);
}

// ---------- Fehlersuche: Minimap auf Stockwerken ----------
// Folgt die Minimap auf einem Stockwerk, einer Zusatzkarte oder der Oberfläche längere Zeit nicht, wird die Minimap-Ecke neben dem
// Kartenbild an derselben Stelle gespeichert (Ordner minimap-debug im Datenordner, höchstens 24 Bilder je Sitzung, 3 je Ebene),
// damit man sieht, wie die Minimap im Spiel und das Kartenbild der Ebene voneinander abweichen.
const minimapDebug = { since: 0, taken: new Map(), total: 0, busy: false };
const MINIMAP_DEBUG_AFTER_MS = 2500;

function watchMinimap(pos, corner, now) {
  // Oberfläche: nur wenn sie nicht greift, nicht länger als 3 Bilder je Sitzung (siehe taken)
  if (!minimap || !registry || !minimap.pos) {
    minimapDebug.since = 0;
    return;
  }
  if (pos && pos.ok && pos.corr >= 0.6) {
    minimapDebug.since = 0;
    return;
  }
  minimapDebug.since ||= now;
  if (now - minimapDebug.since < MINIMAP_DEBUG_AFTER_MS || minimapDebug.busy || minimapDebug.total >= 24) return;
  const key = registry.layers[minimap.layer].key;
  if ((minimapDebug.taken.get(key) || 0) >= 3) return;
  minimapDebug.taken.set(key, (minimapDebug.taken.get(key) || 0) + 1);
  minimapDebug.total++;
  minimapDebug.since = now + 8000;
  minimapDebug.busy = true;
  const at = { ...minimap.pos };
  const layer = minimap.layer;
  const corr = pos && Number.isFinite(pos.corr) ? pos.corr : NaN;
  saveMinimapDebug(layer, at, corner, corr).catch((err) => api.log(`minimap: Bild nicht gespeichert – ${err.message}`)).finally(() => { minimapDebug.busy = false; });
}

async function saveMinimapDebug(layer, at, corner, corr) {
  const G = MinimapCore.GEOMETRY;
  const half = 100;
  const key = registry.layers[layer].key.replace(/[^\w-]/g, '_');
  const panels = [];
  const game = new OffscreenCanvas(corner.width, corner.height);
  game.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(corner.data), corner.width, corner.height), 0, 0);
  panels.push({ canvas: game, sx: G.cx - half, sy: G.cy - half });
  // Zusatzkarten: ihr eigener Zoom (Minimap ist dort stark verkleinert), sonst 1,2 | 2,4 | 3,6
  const def = registry.layers[layer];
  // Stockwerk einer Zusatzkarte: Zoom unbekannt, deshalb dieselben Stufen wie die Karte darunter
  const base = def.kind === 'floor' && def.parent ? registry.layers[def.parent] : def;
  const onMap = base.kind === 'map';
  const hint = onMap ? MinimapCore.MAP_HINTS[base.key] : null;
  const scales = onMap ? [...new Set([...(hint ? [hint.scale] : []), 0.15, 0.3, 1.2])].slice(0, 3) : G.scales;
  for (const scale of scales) {
    const img = await renderRegion(layer, at.x, at.y, scale, 2 * half);
    const c = new OffscreenCanvas(img.width, img.height);
    c.getContext('2d').putImageData(img, 0, 0);
    panels.push({ canvas: c, sx: 0, sy: 0 });
  }
  const sheet = new OffscreenCanvas(4 * 2 * half + 15, 2 * half + 30);
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#222';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  panels.forEach((p, i) => ctx.drawImage(p.canvas, p.sx, p.sy, 2 * half, 2 * half, 5 + i * (2 * half + 5), 25, 2 * half, 2 * half));
  ctx.fillStyle = '#fff';
  ctx.font = '14px sans-serif';
  ctx.fillText(`${registry.layers[layer].key}  x=${at.x.toFixed(0)} y=${at.y.toFixed(0)}  corr=${Number.isFinite(corr) ? corr.toFixed(2) : 'none'}   [game | map at zoom ${scales.join(' | ')}]`, 6, 17);
  const blob = await sheet.convertToBlob({ type: 'image/png' });
  const name = `minimap-${key}-${Date.now()}.png`;
  await api.debugImage(name, new Uint8Array(await blob.arrayBuffer()));
  api.log(`minimap: Vergleichsbild ${name} gespeichert (corr=${Number.isFinite(corr) ? corr.toFixed(2) : 'none'})`);
}

// ---------- Drift-Prüfung im Worker ----------
// Ohne Worker (Fehler beim Start) prüft der Kern wie bisher im selben Bild.

function stopChecker() {
  if (checker) {
    checker.worker.terminate();
    for (const waiting of checker.waiting.values()) waiting.reject(new Error('Worker beendet'));
  }
  checker = null;
  if (core) {
    core.o.check = null;
    core.o.checkMs = CHECK_MS_INLINE;
  }
}

function startChecker(bytes, options) {
  stopChecker();
  try {
    const worker = new Worker('check-worker.js');
    const c = { worker, ready: false, waiting: new Map() };
    worker.onmessage = (event) => {
      const msg = event.data;
      if (msg.type === 'ready') {
        c.ready = true;
        if (core && checker === c) {
          core.o.check = checkInWorker;
          core.o.checkMs = CHECK_MS_WORKER;
        }
      } else if (msg.type === 'result') {
        const waiting = c.waiting.get(msg.id);
        c.waiting.delete(msg.id);
        if (waiting) waiting.resolve(msg.res);
      }
    };
    worker.onerror = (event) => {
      api.log(`Prüf-Worker ausgefallen – ${event.message || 'unbekannt'}`);
      if (checker === c) stopChecker();
    };
    const copy = bytes.slice();
    worker.postMessage({ type: 'init', bytes: copy.buffer, options }, [copy.buffer]);
    checker = c;
  } catch (err) {
    api.log(`Prüf-Worker nicht gestartet – ${err.message}`);
  }
}

function checkInWorker(img, prior) {
  return new Promise((resolve, reject) => {
    if (!checker || !checker.ready) {
      reject(new Error('Worker nicht bereit'));
      return;
    }
    const id = ++checkSeq;
    const copy = new Uint8ClampedArray(img.data);
    checker.waiting.set(id, { resolve, reject });
    checker.worker.postMessage({
      type: 'check', id, data: copy.buffer, width: img.width, height: img.height,
      prior: { s: prior.s, tx: prior.tx, ty: prior.ty, layer: prior.layer },
    }, [copy.buffer]);
  });
}

// Letzte Position: Mitte der großen Karte oder Spielfigur auf der Minimap, in Kartenpixeln der Oberfläche
function rememberPosition(x, y, now, layer) {
  lastKnown = { x, y, at: now, layer: layer || 0 };
}

let lastFloorSearch = -Infinity;
let lastFloorRefusalLog = -Infinity;

// Die Suche fand nichts (Karte zeigt kein Teyvat und keine Zusatzkarte): Stockwerke nahe der letzten Position,
// im ganzen Bild und mit voller Auflösung. Selten und nur, wo es Stockwerke gibt → kostet sonst nichts.
function floorHint(img, now) {
  if (!layersLoaded || !registry || !matcher || !lastKnown || now - lastKnown.at > FLOOR_SEARCH_MAX_AGE_MS) return null;
  if (now - lastFloorSearch < FLOOR_SEARCH_INTERVAL_MS) return null;
  // Stockwerke teilen die Kartenpixel ihrer Karte: nach Oberfläche (Teyvat) oder Zusatzkarte nur deren Stockwerke suchen
  const last = registry.layers[lastKnown.layer];
  const near = registry.floorsNear(lastKnown.x, lastKnown.y, FLOOR_SEARCH_RADIUS, last.kind === 'floor' ? last.parent : last.index);
  if (!near.length) return null;
  lastFloorSearch = now;
  const layerOk = new Uint8Array(registry.count);
  for (const index of near) layerOk[index] = 1;
  const res = matcher.locate(img.data, img.width, img.height, null, false, null,
    { layerOk, x: lastKnown.x, y: lastKnown.y, radius: Infinity, exclude: [MINIMAP_AREA] });
  if (!res.ok) return res;
  const spread = `${res.spread[0].toFixed(2)}/${res.spread[1].toFixed(2)}`;
  // This search is for floors, with the looser limits of a small floor picture. A match that the inliers place on Teyvat or
  // a special map is not one: the normal search looked at the same frame with its own limits and found nothing. (2027-01-02,
  // Petrichor: such a match, 16 inliers on Teyvat, stood as the big map for a minute with the map closed)
  if (registry.layers[res.layer].kind !== 'floor') {
    // The same weak match comes up every second while the player stands still: say it now and then
    if (now - lastFloorRefusalLog >= REFUSAL_LOG_MS) {
      lastFloorRefusalLog = now;
      api.log(`layers: floor search matched ${registry.layers[res.layer].key}, not accepted (inliers=${res.inliers} spread=${spread}, ${near.length} candidates)`);
    }
    return null;
  }
  api.log(`layers: Stockwerk gefunden ${registry.layers[res.layer].key} inliers=${res.inliers} spread=${spread} (${near.length} Kandidaten, ${res.ms} ms)`);
  return res;
}

// Matcher, Tracker-Kern, Prüf-Worker und Minimap gegen eine Referenz (nur Teyvat oder mit Zusatzebenen)
function installMatcher(ref, bytes, withLayers) {
  // Stufen 14+ nur fürs Nachführen, hält die Grobsuche schnell
  const coarse = settings.levels.filter((z) => z <= 13);
  const layerFrames = Uint8Array.from(registry.layers.map((l) => l.frame));
  const layerRelaxed = Uint8Array.from(registry.layers.map((l) => (l.kind === 'floor' ? 1 : 0)));
  // lsh.bits 15: die dichtere Referenz hat dreimal so viele Einträge je Tabellenfach, 15 Bit hält den Abgleich so schnell wie vorher
  // Stockwerke der Zusatzkarten bekommen in der Grobsuche einen eigenen Index (sonst gehen große wie Ancient Sacred Mountain B1 unter)
  const layerExtraGroup = Uint8Array.from(registry.layers.map((l) => (l.kind === 'floor' && l.parent ? 1 : 0)));
  const options = { globalLevels: coarse.length ? coarse : null, mask: MASK, globalMask: null, layerFrames, layerRelaxed, layerExtraGroup, lsh: { bits: 15 } };
  layersLoaded = withLayers;
  matcher = new MatcherCore.Matcher(cv, ref, options);
  if (core) core.reset();
  core = new TrackerCore.TrackerCore(cv, matcher, {
    exclude: Hud.trackerRects,
    mask: MASK,
    trustInliers: 30,
    checkMs: CHECK_MS_INLINE,
    hint: floorHint,
    // The big map never shows the game world's interface: no map lock while it is on screen (tracker-core.js)
    worldUi: (img) => WorldUi.detect(img.data, img.width, img.height),
  });
  startChecker(bytes, options);
  // Ebenen prüfen/wechseln erst, wenn die Referenz sie kennt
  const layers = withLayers ? registry : null;
  if (!minimap) minimap = new MinimapCore.MinimapTracker(cv, renderRegion, { layers, log: (text) => api.log(text) });
  else minimap.layers = layers;
}

// Oberfläche (Teyvat) zuerst: Sobald sie bereit ist, läuft der Tracker. Die Zusatzebenen folgen im Hintergrund
// (prepareExtras) und ersetzen den Matcher, wenn sie fertig sind.
async function prepareReference(force) {
  const token = ++prepareToken;
  building = true;
  matcher = null;
  layersLoaded = false;
  setExtras(null);
  let surfaceRef = null;
  try {
    const key = referenceKey();
    const cached = force ? null : await api.loadReference(key);
    let ref;
    let bytes;
    if (cached && cached.length) {
      bytes = cached;
      ref = MatcherCore.deserializeReference(cached).ref;
    } else {
      status('download', 'status.downloadStart');
      await api.prefetch(settings.levels);
      status('building', 'status.building', { percent: 0 });
      ref = await ReferenceBuilder.build(cv, settings.tileset, settings.levels, tileRgba, null, (done, total) => {
        const p = done / total;
        status('building', 'status.building', { percent: Math.round(p * 100) }, p);
      });
      bytes = MatcherCore.serializeReference(ref, { levels: settings.levels, tileset: settings.tileset.version });
      await api.saveReference(key, bytes);
      tileCache.clear();
    }
    if (token !== prepareToken) return;
    registry = Layers.create(settings.layers);
    surfaceRef = ref;
    installMatcher(ref, bytes, false);
    status('ready', 'status.ready');
  } catch (err) {
    status('error', 'status.buildFailed', { error: err.message });
  } finally {
    if (token === prepareToken) building = false;
  }
  if (surfaceRef && token === prepareToken) prepareExtras(force, token, surfaceRef).catch((err) => api.log(`layers: ${err.message}`));
}

async function startCapture() {
  stopCapture();
  stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30, max: 30 } }, audio: false });
  const track = stream.getVideoTracks()[0];
  track.addEventListener('ended', () => { reader = null; });
  // eslint-disable-next-line no-undef
  const processor = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 });
  reader = processor.readable.getReader();
}

function stopCapture() {
  if (reader) reader.cancel().catch(() => {});
  reader = null;
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
}

// full: ganzes Bild (1280 breit) für die große Karte; corner: Minimap-Ecke in voller Auflösung, auf 1080p skaliert
async function grabFrame(wantFull, wantCorner, watchLoading) {
  if (!reader) await startCapture();
  const { value: frame, done } = await reader.read();
  if (done || !frame) {
    reader = null;
    return null;
  }
  lastFrameAt = performance.now();
  framesRead++;
  if (watchLoading) {
    const { width, height } = MinimapCore.LOADING_SAMPLE;
    loadingCtx ??= new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
    loadingCtx.drawImage(frame, 0, 0, width, height);
    if (MinimapCore.isLoadingScreen(loadingCtx.getImageData(0, 0, width, height))) {
      frame.close();
      return { loading: true };
    }
  }
  let full = null;
  let corner = null;
  if (wantFull) {
    mapFrames++;
    const width = CAPTURE_WIDTH;
    const height = Math.round((CAPTURE_WIDTH * frame.displayHeight) / frame.displayWidth);
    if (!frameCanvas || frameCanvas.width !== width || frameCanvas.height !== height) {
      frameCanvas = new OffscreenCanvas(width, height);
      frameCtx = frameCanvas.getContext('2d', { willReadFrequently: true });
    }
    frameCtx.drawImage(frame, 0, 0, width, height);
    full = frameCtx.getImageData(0, 0, width, height);
  }
  if (wantCorner) {
    // Genshin skaliert die Oberfläche mit der Höhe
    const c = MinimapCore.GEOMETRY.corner;
    const k = frame.displayHeight / 1080;
    if (!cornerCanvas) {
      cornerCanvas = new OffscreenCanvas(c.w, c.h);
      cornerCtx = cornerCanvas.getContext('2d', { willReadFrequently: true });
      cornerCtx.imageSmoothingQuality = 'high';
    }
    cornerCtx.drawImage(frame, c.x * k, c.y * k, c.w * k, c.h * k, 0, 0, c.w, c.h);
    corner = cornerCtx.getImageData(0, 0, c.w, c.h);
  }
  frame.close();
  return { full, corner };
}

// Spielfigur in Kartenpixeln (z13) und Zoom der Minimap (Bildschirmpixel je Kartenpixel bei 1080p) ans Overlay,
// null = keine Marker auf der Minimap
function reportMinimap(m) {
  const show = !!m && m.ok;
  if (show) rememberPosition(m.x, m.y, performance.now(), m.layer);
  if (show) api.minimap({ x: m.x, y: m.y, scale: m.scale, layer: m.layer || 0 });
  else if (minimapShown) api.minimap(null);
  minimapShown = show;
}

// Pfeil der Figur im Kartenbild suchen (alle ARROW_SCAN_MS, nur bei erkannter Karte) → Kartenpixel. Zählt erst, wenn zwei
// Funde am selben Kartenpunkt liegen (die Figur steht, solange die Karte offen ist; Ziehen/Zoomen ändert die Kartenposition nicht)
function scanPlayerArrow(img, res, now) {
  if (now - lastArrowScan < ARROW_SCAN_MS) return;
  lastArrowScan = now;
  const found = PlayerArrow.find(img.data, img.width, img.height, Hud.trackerRects(img.width, img.height));
  if (!found) return;
  const x = (found.x - res.tx) / res.s;
  const y = (found.y - res.ty) / res.s;
  const layer = res.layer || 0;
  const same = playerArrow && playerArrow.layer === layer && Math.hypot(x - playerArrow.x, y - playerArrow.y) <= ARROW_AGREE_MAP_PX;
  playerArrow = { x, y, layer, seen: same ? playerArrow.seen + 1 : 1 };
  if (playerArrow.seen >= 2) checkSiblingFloor(img, res, { x, y }).catch(() => {});
}

// Bildpunkte (RGBA) eines Stockwerk-Bilds für den Helligkeitsvergleich; nicht aufgehoben (große Stockwerke haben bis zu
// 10 Mio. Bildpunkte, die Prüfung läuft selten), das Bitmap selbst bleibt in floorBitmap im Speicher
async function floorPixels(index) {
  try {
    const bmp = await floorBitmap(index);
    if (!bmp) return null;
    const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    const d = ctx.getImageData(0, 0, bmp.width, bmp.height);
    return { data: d.data, width: d.width, height: d.height };
  } catch {
    return null;
  }
}

// Der Abgleich hat ein Stockwerk gewählt (wenige Inlier), die Figur steht aber auf dem hellen Bild eines anderen Stockwerks derselben
// Karte (SiblingFloor): dieses anzeigen, auch als Startebene der Minimap. Einmal je Ebene und Pfeilposition, im Hintergrund; jede
// Prüfung steht im Log (auch wenn es beim Abgleich bleibt), damit man sieht, warum.
async function checkSiblingFloor(img, res, arrow) {
  if (siblingBusy || !layersLoaded || !registry) return;
  const voted = res.votedLayer;
  const def = registry.layers[voted];
  if (!def || def.kind !== 'floor' || !(res.inliers < SiblingFloor.DEFAULTS.maxInliers)) return;
  if (siblingChecked && siblingChecked.layer === voted && Math.hypot(arrow.x - siblingChecked.x, arrow.y - siblingChecked.y) <= ARROW_AGREE_MAP_PX) return;
  siblingChecked = { layer: voted, x: arrow.x, y: arrow.y };
  siblingBusy = true;
  try {
    const px = new Map();
    for (const index of SiblingFloor.pool(registry, voted, arrow)) px.set(index, await floorPixels(index));
    const view = { s: res.s, tx: res.tx, ty: res.ty };
    const d = SiblingFloor.decide({ layers: registry, voted, inliers: res.inliers, view, shot: img, arrow, exclude: Hud.trackerRects(img.width, img.height), pixels: (i) => px.get(i) || null });
    if (!d) return;
    const key = registry.layers[voted].key;
    const where = `${res.inliers} inliers, arrow ${arrow.x.toFixed(0)},${arrow.y.toFixed(0)}`;
    if (d.layer === null || !core.locked) {
      api.log(`layers: floor check ${key} (${where}) stays: ${d.reason}`);
      return;
    }
    layerFix = { from: voted, to: d.layer };
    if (playerArrow && playerArrow.layer === voted) playerArrow.layer = d.layer;
    if (minimapAnchor && minimapAnchor.layer === voted) minimapAnchor.layer = d.layer;
    api.log(`layers: floor check ${key} (${where}) → ${registry.layers[d.layer].key}: ${d.reason}, bright ${d.ratio.toFixed(2)} against ${d.votedRatio === null ? 'not in view' : d.votedRatio.toFixed(2)}`);
  } finally {
    siblingBusy = false;
  }
}

// Anker der Minimap beim Schließen der Karte: Kartenmitte wie bisher, außer die Karte war verschoben (Pfeil weit von der
// Mitte) → dann der Pfeil, und die Mitte als zweiter Versuch, falls die Minimap dort nichts bestätigt
function chooseMinimapAnchor(anchor) {
  minimapFallback = null;
  const arrow = anchor.fromMap && playerArrow && playerArrow.seen >= 2 && playerArrow.layer === anchor.layer ? playerArrow : null;
  if (!arrow) return anchor;
  const away = Math.hypot(arrow.x - anchor.x, arrow.y - anchor.y);
  if (away < ARROW_ANCHOR_MIN_DIST) return anchor;
  minimapFallback = { x: anchor.x, y: anchor.y, layer: anchor.layer };
  api.log(`minimap: anchor from player arrow, map centre was ${away.toFixed(0)} map px away`);
  return { x: arrow.x, y: arrow.y, layer: arrow.layer };
}

// Tells the overlay what to say about the missing minimap markers, when that changes (null = nothing)
function publishMinimapStatus(now) {
  const enabled = settings.minimap !== false && !!minimap;
  const searching = enabled && (minimap.active || !!minimapAnchor);
  const layer = enabled && minimap.active ? minimap.layer : minimapAnchor ? minimapAnchor.layer : 0;
  const mapOpen = !!core && (core.locked || Date.now() - lastLockAt < STATUS_MAP_GRACE_MS);
  // The map was closed: the world is coming back, and its interface needs a moment to fade in before its absence means anything
  if (prevMapOpenForWorld && !mapOpen) worldWatch.grace(now);
  prevMapOpenForWorld = mapOpen;
  const next = minimapStatus.update({
    now,
    enabled,
    mapOpen,
    mapUi: now - mapUiSeenAt < MAP_UI_HOLD_MS,
    worldUi: worldWatch.present(now),
    worldGone: worldWatch.gone(now),
    loading: teleportLoading,
    tracking: minimapShown,
    searching,
    area: registry ? registry.areaName(layer) : null,
  });
  const key = next ? `${next.kind}|${next.area || ''}|${next.long ? 'long' : ''}|${next.quiet ? 'quiet' : ''}` : '';
  if (key === minimapStatusKey) return;
  minimapStatusKey = key;
  api.log(`minimap: status ${next ? next.kind : 'none'}${next && next.area ? ` (${next.area})` : ''}${next && next.long ? ' (long)' : ''}${next && next.quiet ? ' (ring only)' : ''}`);
  api.minimapStatus(next);
}

// Is the big map on screen, whether or not it was recognised? Looked at on the frames the map search reads anyway; one frame
// alone does not count
function watchMapUi(img, now) {
  if (now < mapUiBlockedUntil) return;
  if (MapUi.detect(img.data, img.width, img.height)) {
    if (++mapUiStreak >= 2) mapUiSeenAt = now;
  } else {
    mapUiStreak = 0;
  }
}

function resetMapUi() {
  mapUiStreak = 0;
  mapUiSeenAt = -Infinity;
}

// Is the interface of the game world on screen (not a menu, the map, the login screen, a dialogue)? Asked of the whole frame when
// the map search reads one, and of the minimap corner (which holds all three icons) whenever the minimap tracker grabs it, so
// while the ring is up the answer is never more than a moment old. Two hits in a row count, and so do several misses (see
// WorldUi.Watch), so a frame that is off does not flicker the hint
function watchWorldUi(pixels, width, height, now, scaleHeight) {
  if (now - lastWorldSampleAt < (minimapShown ? WORLD_UI_TRACKING_SAMPLE_MS : WORLD_UI_SAMPLE_MS)) return;
  lastWorldSampleAt = now;
  worldWatch.sample(WorldUi.detect(pixels, width, height, scaleHeight), now);
}

// Forget what the last frames said (a loading screen starts: the interface is gone, and it is not known to be coming back yet)
function forgetWorldUi() {
  worldWatch.forget();
  lastWorldSampleAt = -Infinity;
}

function resetMinimapStatus() {
  minimapStatus.reset();
  resetMapUi();
  worldWatch.reset();
  lastWorldSampleAt = -Infinity;
  prevMapOpenForWorld = false;
  if (!minimapStatusKey) return;
  minimapStatusKey = '';
  api.log('minimap: status none');
  api.minimapStatus(null);
}

function rememberTeleportTarget(img, now) {
  if (now - lastTeleportScan < TELEPORT_SCAN_INTERVAL_MS) return;
  lastTeleportScan = now;
  teleportSelectionStats.scans++;
  const panelsBefore = teleportSelectionStats.panels;
  const point = TeleportCore.selectedWaypoint(img, teleportSelectionStats);
  if (!point) {
    if (teleportSelectionStats.panels > panelsBefore) watchWaypointPanel(img, now, 'Leiste da, kein Wegpunkt erkannt');
    return;
  }
  teleportSelectionStats.rings++;
  // Resolve the target against the visible map. The regular tracking result
  // can still be following features obscured by the newly opened panel.
  const row = point.mapWidth * 4;
  const cropped = new Uint8Array(row * img.height);
  for (let y = 0; y < img.height; y++) {
    const offset = y * img.width * 4;
    cropped.set(img.data.subarray(offset, offset + row), y * row);
  }
  let view = matcher.locate(cropped, point.mapWidth, img.height, null);
  if (!view.ok) view = matcher.locate(cropped, point.mapWidth, img.height, null, false, 800);
  if (!view.ok) {
    teleportSelectionStats.failedMapInliers = Math.max(teleportSelectionStats.failedMapInliers, view.inliers);
    watchWaypointPanel(img, now, 'Wegpunkt da, Karte nicht erkannt');
    return;
  }
  teleportSelectionStats.mapMatches++;
  const x = (point.x - view.tx) / view.s;
  const y = (point.y - view.ty) / view.s;
  const gap = teleportTarget ? Math.hypot(x - teleportTarget.x, y - teleportTarget.y) : null;
  const same = gap !== null && gap <= Math.max(12, TELEPORT_SAME_SCREEN_PX / view.s);
  // Fehlersuche: Abstand der letzten zwei Funde (Kartenpixel) und Zoom der Karte
  if (gap !== null) {
    teleportSelectionStats.lastGap = Math.round(gap);
    teleportSelectionStats.lastScale = Math.round(view.s * 1000) / 1000;
  }
  teleportTarget = { x, y, layer: view.layer || 0, at: now, confirmed: !!same, inliers: view.inliers };
  lastSighting = { at: now, inliers: view.inliers, confirmed: !!same };
}

// Fehlersuche: Bild des Bildschirms, wenn die Auswahlleiste da war, aber kein Wegpunkt (Ring) oder keine Karte erkannt wurde
// (Ordner minimap-debug, höchstens 4 je Sitzung, nicht öfter als alle 6 s)
const waypointDebug = { total: 0, last: -Infinity, busy: false };
function watchWaypointPanel(img, now, reason) {
  if (waypointDebug.busy || waypointDebug.total >= 4 || now - waypointDebug.last < 6000) return;
  waypointDebug.busy = true;
  waypointDebug.total++;
  waypointDebug.last = now;
  saveWaypointDebug(img, reason)
    .catch((err) => api.log(`minimap: Bild nicht gespeichert – ${err.message}`))
    .finally(() => { waypointDebug.busy = false; });
}

async function saveWaypointDebug(img, reason) {
  const full = new OffscreenCanvas(img.width, img.height);
  full.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  const w = Math.min(1280, img.width);
  const out = new OffscreenCanvas(w, Math.round(img.height * w / img.width));
  out.getContext('2d').drawImage(full, 0, 0, out.width, out.height);
  const blob = await out.convertToBlob({ type: 'image/png' });
  const name = `minimap-waypoint-${Date.now()}.png`;
  const ok = await api.debugImage(name, new Uint8Array(await blob.arrayBuffer()));
  api.log(`minimap: Bild der Wegpunkt-Auswahl ${ok ? name : '(zu groß, nicht gespeichert)'} (${reason})`);
}

function newTeleportSelectionStats() {
  return { scans: 0, panels: 0, headers: 0, rings: 0, bestRing: 0, mapMatches: 0, failedMapInliers: 0 };
}

function clearTeleport() {
  teleportTarget = null;
  teleportLoading = false;
  teleportNonLoadingSince = null;
  teleportArrivalUntil = 0;
  teleportArrivalStats = null;
  teleportSelectionStats = newTeleportSelectionStats();
}

function endTeleportArrival(confirmed) {
  const { samples, bestCorr } = teleportArrivalStats;
  api.log(`minimap: teleport destination ${confirmed ? 'confirmed' : 'not confirmed'} samples=${samples} bestCorr=${bestCorr === null ? 'none' : bestCorr.toFixed(3)}`);
  teleportArrivalUntil = 0;
  teleportArrivalStats = null;
}

function report(res, width, height) {
  const nowLocked = !!res && res.ok;
  if (nowLocked) {
    rememberPosition((width / 2 - res.tx) / res.s, (height / 2 - res.ty) / res.s, performance.now(), res.layer);
    // relativ zur Bildgröße: bildschirm = (sx * karte + ox) * Breite
    api.view({
      locked: true,
      sx: res.s / width,
      sy: res.s / height,
      ox: res.tx / width,
      oy: res.ty / height,
      inliers: res.inliers,
      ms: res.ms,
      mode: res.mode,
      layer: res.layer || 0,
    });
  } else if (locked) {
    // closed: ganz anderes Bild (Karte sicher zu), nicht nur kurz beim Ziehen verloren
    api.view({ locked: false, closed: !!(res && res.scene), reason: res && res.world ? 'game-interface' : undefined });
  }
  locked = nowLocked;
}

// A match on a frame that shows the game world's own interface was refused (tracker-core.js, worldUi): the log says so at most
// every few seconds, with how many there were, because the search keeps finding the same thing while the player stands still
let lastRefusalLog = -Infinity;
let refusals = 0;
function logRefusedLock(res, now) {
  refusals++;
  if (now - lastRefusalLog < REFUSAL_LOG_MS) return;
  lastRefusalLog = now;
  const spread = res.spread ? ` spread=${res.spread.map((v) => v.toFixed(2)).join('/')}` : '';
  api.log(`map-lock: refused, the game's interface is on screen (mode=${res.mode} inliers=${res.inliers}${spread}, ${refusals} so far)`);
}

async function loop() {
  if (running) return;
  running = true;
  runningSince = performance.now();
  lastFrameAt = null;
  let failures = 0;
  while (settings.active && matcher && !building) {
    const started = performance.now();
    try {
      // große Karte: offen → jedes Bild; sonst alle searchIntervalMs suchen, dazwischen nur die Minimap
      const now = performance.now();
      const recentlyLocked = Date.now() - lastLockAt < 3000;
      const minimapEnabled = settings.minimap !== false && !!minimap;
      const scanAfterMap = minimapEnabled && unlockedSince > 0 && now - unlockedSince < TELEPORT_TARGET_MAX_AGE_MS;
      const searchDue = core.locked || recentlyLocked || scanAfterMap || now - lastSearch >= settings.searchIntervalMs;
      if (teleportTarget && now - teleportTarget.at > TELEPORT_TARGET_KEEP_MS) teleportTarget = null;
      if (teleportArrivalUntil && now >= teleportArrivalUntil) {
        minimap.stop();
        minimapAnchor = null;
        reportMinimap(null);
        endTeleportArrival(false);
      }
      const minimapOn = minimapEnabled && (minimap.active || !!minimapAnchor);
      // Also while the minimap is idle: the loading screen that ends a teleport tells the player what to do (minimap-status.js)
      const watchLoading = minimapEnabled;
      const frame = await grabFrame(searchDue, minimapOn && !core.locked, watchLoading);
      if (!frame) {
        await sleep(200);
        continue;
      }
      if (frame.loading) {
        // An unrecognized frame inside the same loading screen must not consume
        // the saved destination or make the next loading frame reset it again.
        teleportNonLoadingSince = null;
        if (teleportLoading) continue;
        teleportLoading = true;
        resetMapUi();
        forgetWorldUi();
        api.log(`minimap: waypoint selection ${JSON.stringify(teleportSelectionStats)}`);
        teleportSelectionStats = newTeleportSelectionStats();
        minimap.stop();
        // Bestätigt (zwei gleiche Funde) oder ein einzelner frischer, gut verankerter Fund: die Ankunftsprüfung der Minimap
        // verwirft ein falsches Ziel, ein fehlendes kostet dagegen die Minimap bis zum nächsten Öffnen der Karte
        const lone = !!teleportTarget && !teleportTarget.confirmed && teleportTarget.inliers >= TELEPORT_LONE_MIN_INLIERS;
        minimapAnchor = teleportTarget && (teleportTarget.confirmed || lone)
          ? { x: teleportTarget.x, y: teleportTarget.y, layer: teleportTarget.layer || 0, lone } : null;
        teleportTarget = null;
        teleportArrivalUntil = 0;
        teleportArrivalStats = null;
        reportMinimap(null);
        if (core.locked) {
          core.reset();
          lastLockAt = 0;
          unlockedSince = now;
          report({ scene: true });
        }
        api.log('minimap: anchor cleared on loading screen');
        if (minimapAnchor) rememberPosition(minimapAnchor.x, minimapAnchor.y, now, minimapAnchor.layer);
        if (minimapAnchor) api.log(`minimap: selected waypoint saved for arrival x=${minimapAnchor.x.toFixed(1)} y=${minimapAnchor.y.toFixed(1)}${minimapAnchor.lone ? ' (single sighting)' : ''}`);
        else api.log(`minimap: no confirmed waypoint at loading${lastSighting ? ` (last sighting ${lastSighting.inliers} inliers, ${Math.round(now - lastSighting.at)} ms before)` : ''}`);
        lastSighting = null;
        publishMinimapStatus(now);
        continue;
      }
      if (teleportLoading) {
        teleportNonLoadingSince ??= now;
        if (now - teleportNonLoadingSince < TELEPORT_EXIT_CONFIRM_MS) continue;
        teleportLoading = false;
        teleportNonLoadingSince = null;
        // the world is back: its interface fades in over the next moment
        worldWatch.grace(now);
        if (minimapAnchor) {
          teleportArrivalUntil = now + TELEPORT_ARRIVAL_MS;
          teleportArrivalStats = { samples: 0, bestCorr: null };
        }
      }
      if (frame.full) {
        const img = frame.full;
        lastSearch = now;
        if (minimapEnabled) watchMapUi(img, now);
        if (minimapEnabled) watchWorldUi(img.data, img.width, img.height, now);
        const wasLocked = core.locked;
        if (!wasLocked) {
          layerFix = null;
          siblingChecked = null;
        }
        const prior = core.prior;
        const res = core.step(img, performance.now());
        if (res.refused) logRefusedLock(res, now);
        if (res.ok && !wasLocked && !scanAfterMap && !recentlyLocked) {
          teleportSelectionStats = newTeleportSelectionStats();
        }
        if (minimapEnabled && (res.ok || wasLocked || recentlyLocked || scanAfterMap || teleportTarget)) {
          rememberTeleportTarget(img, now);
        }
        recent.push({ t: Date.now(), mode: res.mode, ok: res.ok, inliers: res.inliers, pairs: res.pairs, spread: res.spread, s: res.s, ms: res.ms });
        if (recent.length > 240) recent.shift();
        if (res.ok) {
          res.votedLayer = res.layer || 0;
          if (layerFix && layerFix.from === res.votedLayer) res.layer = layerFix.to;
          // Karte frisch geöffnet (vorher Weltansicht) → Mitte = Spielfigur, Anker für die Minimap
          if (!wasLocked && res.mode !== 'local-recovery' && now - unlockedSince > ANCHOR_AFTER_MS && minimap) {
            minimapAnchor = { x: (img.width / 2 - res.tx) / res.s, y: (img.height / 2 - res.ty) / res.s, layer: res.layer || 0, fromMap: true };
            playerArrow = null;
            teleportArrivalUntil = 0;
            teleportArrivalStats = null;
            minimap.stop();
          }
          lastLockAt = Date.now();
          if (minimapEnabled) scanPlayerArrow(img, res, now);
          report(res, img.width, img.height);
        } else if (!core.locked) {
          if (wasLocked) {
            lostFrame = { data: new Uint8ClampedArray(img.data), width: img.width, height: img.height, lastS: prior.s };
            unlockedSince = now;
            // Karte sicher zu (ganz anderes Bild): nicht noch 3 s im Nachführ-Takt suchen. The map screen is gone too: without
            // this the hint "Determining position" waited for MAP_UI_HOLD_MS (1.5 s) more than it should
            if (res.scene) {
              lastLockAt = 0;
              resetMapUi();
              mapUiBlockedUntil = now + MAP_UI_BLOCK_MS;
            }
          }
          report(res);
        }
      }
      // The minimap corner is 420 x 330 units of a 1080-high screen (MinimapCore.GEOMETRY.corner), whatever the screen is
      if (minimapEnabled && frame.corner) watchWorldUi(frame.corner.data, frame.corner.width, frame.corner.height, now, 1080);
      if (core.locked || !minimapOn) {
        minimapFallback = null;
        reportMinimap(null);
      } else if (frame.corner) {
        if (minimapAnchor) {
          const anchor = chooseMinimapAnchor(minimapAnchor);
          minimap.start(anchor.x, anchor.y, now, !!teleportArrivalUntil, anchor.layer);
          minimapStartedAt = now;
          minimapAnchor = null;
        }
        const pos = await minimap.step(frame.corner, now, minimapIcons);
        if (minimapFallback) {
          if (pos.ok) {
            minimapFallback = null;
          } else if (now - minimapStartedAt > MINIMAP_FALLBACK_MS) {
            api.log('minimap: arrow anchor not confirmed, trying the map centre');
            minimap.start(minimapFallback.x, minimapFallback.y, now, false, minimapFallback.layer);
            minimapStartedAt = now;
            minimapFallback = null;
          }
        }
        watchMinimap(pos, frame.corner, now);
        if (teleportArrivalStats) {
          teleportArrivalStats.samples++;
          if (Number.isFinite(pos.corr) &&
            (teleportArrivalStats.bestCorr === null || pos.corr > teleportArrivalStats.bestCorr)) {
            teleportArrivalStats.bestCorr = pos.corr;
          }
          if (pos.ok) endTeleportArrival(true);
        }
        // A menu or a dialogue covers the place of the minimap (world-ui.js says the interface is positively gone): nothing to
        // point at, so no markers and no position to remember. The tracker goes on looking (it finds its place again when the
        // minimap is back). 2027-01-02, Petrichor: the tracker kept a position while the artifact menu covered the minimap, and
        // the markers stood over the menu
        reportMinimap(worldWatch.gone(now) ? null : pos);
      }
      publishMinimapStatus(performance.now());
      if (failures) status('ready', 'status.ready');
      failures = 0;
    } catch (err) {
      failures++;
      stopCapture();
      const detail = `${(err && err.name) || 'Fehler'}: ${(err && err.message) || err}`;
      api.log(`Bildschirmaufnahme fehlgeschlagen (Versuch ${failures}) – ${detail}`);
      status('capture-error', 'status.captureFailed', { error: detail });
      await sleep(Math.min(10000, 1000 * failures));
      continue;
    }
    // kurz nach einem Verlust ist die Karte meist noch offen → im Nachführ-Takt suchen; Minimap im eigenen Takt
    const recentlyLocked = Date.now() - lastLockAt < 3000;
    const fps = core.flow.active ? FLOW_FPS : settings.fps;
    let interval = core.locked || recentlyLocked ? 1000 / fps : settings.searchIntervalMs;
    if (settings.minimap !== false && unlockedSince > 0 && started - unlockedSince < TELEPORT_TARGET_MAX_AGE_MS) {
      interval = Math.min(interval, TELEPORT_SCAN_INTERVAL_MS);
    }
    if (!core.locked && minimap && minimap.active && settings.minimap !== false) {
      const minimapFps = minimap.recovering ? MINIMAP_RECOVERY_FPS : MINIMAP_FPS;
      interval = Math.min(interval, 1000 / minimapFps);
    }
    await sleep(Math.max(0, interval - (performance.now() - started)));
  }
  running = false;
  if (!settings.active) {
    stopCapture();
    if (core) core.reset();
    if (minimap) minimap.stop();
    minimapAnchor = null;
    clearTeleport();
    report(null);
    reportMinimap(null);
    resetMinimapStatus();
    if (matcher) status('paused', 'status.paused');
  }
}

async function applySettings(next) {
  const levelsChanged = settings && (next.levels.join() !== settings.levels.join() || next.tileset.version !== settings.tileset.version);
  settings = next;
  // Minimap aus (Tray/Panel) → Verfolgung beenden, Marker weg
  if (settings.minimap === false && minimap) {
    minimap.stop();
    minimapAnchor = null;
    clearTeleport();
    reportMinimap(null);
    resetMinimapStatus();
  }
  if (levelsChanged) await prepareReference(false);
  if (settings.active && matcher) {
    status('ready', 'status.ready');
    loop();
  }
}

api.on('tracker:minimap-icons', (rects) => {
  minimapIcons = Array.isArray(rects) ? rects : [];
});
api.on('tracker:settings', (next) => applySettings(next));
api.on('tracker:rebuild', async () => {
  await prepareReference(true);
  if (settings.active) loop();
});
api.on('tracker:restart-capture', () => {
  stopCapture();
  if (core) core.reset();
  if (minimap) minimap.stop();
  minimapAnchor = null;
  clearTeleport();
  reportMinimap(null);
  resetMinimapStatus();
});

(async () => {
  status('loading', 'status.loading');
  cv = await loadCv();
  settings = await api.settings();
  await prepareReference(false);
  if (settings.active) loop();
  else if (matcher) status('paused', 'status.paused');
})();
