// Marker, Namen, Symbole, Kommentare und Referenz laden, im Cache-Ordner vorhalten.
// Zuerst eigener Server (serverUrl, Paket aus server/tools/build-data.js), sonst Fallback-Quelle.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const geo = require('../shared/geo');
const Layers = require('../shared/layers');
const DEFAULT_TILESET = require('./tileset');
const CATEGORIES = require('./categories.json');
const LAYERS_RAW = require('./layers.json');

const MARKERS_URL = 'https://game-data.lemonapi.com/gim/markers_all.v5.compressed.json';
// Suchindex der Website: je Typ eine Liste der Namen in allen Sprachen (markerNames.json gibt es dort nicht mehr, 404)
const NAMES_URL = 'https://genshin-impact-map.appsample.com/api/marker-names.json';
const ICON_URL = 'https://game-cdn.appsample.com/gim/markers/{type}.png?v=3';
// gleicher Cache-Server wie die Website
const COMMENTS_URL = 'https://cache-v2.lemonapi.com/comments/v2?app=gim&ttl=1800&collection={type}&docId={id}&page={page}&pageSize={size}';
const COMMENT_PAGE_SIZE = 50;
const COMMENT_IMAGE_BASE = 'https://game-cdn.appsample.com';
const COMMENT_TTL = 30 * 60 * 1000;
const TEYVAT_MID = 2;
// Die Quelle liefert für fehlende Kacheln dieses Bild (schwarz, 256×256) statt eines Fehlers
const BLACK_TILE_BYTES = 526;
const BLACK_TILE_MD5 = '2cfb600f485ab7b88ed450d05dd75b9c';
const DAY = 24 * 60 * 60 * 1000;
const MANIFEST_TTL = 10 * 60 * 1000;
// Frischere Marker von der Quelle: höchstens einmal je Tag fragen, nach einem Fehlschlag sechs Stunden Pause
const LIVE_RETRY = 6 * 60 * 60 * 1000;
// Ein Abruf gilt nur, wenn er mindestens so viele Marker hat wie diese Quote der Serverdaten (kaputte oder leere Antwort)
const LIVE_MIN_SHARE = 0.9;
// Die Daten der Quellen nennen den Typ o8 „Mondstadt“ (Server-Paket, Stand 2026-11-06). Unter o8 liegen aber die Schreine der Tiefe
// von ganz Teyvat (77 Marker, die Schreine der anderen Regionen haben keinen eigenen Typ mit Markern). Die Korrektur gilt nur,
// solange die Quelle noch den falschen Namen liefert; nennt sie den Typ später richtig, gilt deren Name. Der Schlüssel o8 bleibt,
// gefundene Marker hängen an der Marker-ID und sind davon nicht berührt.
const NAME_FIXES = {
  o8: { wrong: 'Mondstadt', en: 'Shrine of Depths', de: 'Schrein der Tiefe' },
};

class DataStore {
  constructor(cacheDir, tileset = DEFAULT_TILESET, serverUrl = '') {
    this.cacheDir = cacheDir;
    this.tileset = tileset;
    this.layers = Layers.create(LAYERS_RAW);
    this.layerTilesets = new Map();
    this.serverUrl = String(serverUrl || '').replace(/\/+$/, '');
    this.manifestCache = null;
    this.blackTiles = null;
    this.inflight = new Map();
    this.commentCache = new Map();
    this.commentImages = new Map();
    this.commentShards = new Map();
    this.commentIndex = null;
  }

  // null ohne Server bzw. offline ohne lokale Kopie
  async manifest({ force = false } = {}) {
    if (!this.serverUrl) return null;
    if (!force && this.manifestCache && Date.now() - this.manifestCache.at < MANIFEST_TTL) return this.manifestCache.data;
    try {
      const buf = await this.fetchCached(`${this.serverUrl}/data/manifest.json`, this.file('server', 'manifest.json'), { maxAge: force ? 0 : MANIFEST_TTL, force });
      const data = buf ? JSON.parse(buf) : null;
      this.manifestCache = { at: Date.now(), data };
      return data;
    } catch {
      return null;
    }
  }

  // Dateinamen mit Hash ändern sich nie → unbegrenzt cachen
  serverFile(rel) {
    return this.fetchCached(`${this.serverUrl}/data/${rel}`, this.file('server', ...rel.split('/')));
  }

  // fertige Referenz vom Server spart ~3.000 Kacheln und den Aufbau
  async reference(key) {
    const m = await this.manifest();
    if (!m || !m.reference || m.reference.key !== key) return null;
    return this.serverFile(m.reference.file);
  }

  async serverComments(m, type, id) {
    if (!this.commentIndex || this.commentIndex.path !== m.comments.index) {
      this.commentIndex = { path: m.comments.index, data: JSON.parse(await this.serverFile(m.comments.index)) };
    }
    const key = `${type}/${id}`;
    // nicht im Index = sicher leer, nur wenn Import fertig oder Art übersprungen (Farm-Arten)
    if (!this.commentIndex.data[key]) {
      const none = m.comments.complete || (m.comments.skipTypes || []).includes(type);
      return none ? { summary: '', comments: [], hasMore: false } : null;
    }
    const shardPath = `${m.comments.shardDir}/${id % m.comments.shards}.json`;
    if (!this.commentShards.has(shardPath)) {
      if (this.commentShards.size > 30) this.commentShards.delete(this.commentShards.keys().next().value);
      this.commentShards.set(shardPath, JSON.parse(await this.serverFile(shardPath)));
    }
    const entry = this.commentShards.get(shardPath)[key] || { c: [] };
    return {
      summary: entry.s || '',
      comments: entry.c.map((c) => ({ author: c.a || '', text: c.t || '', time: c.d || null, votes: c.v || 0, image: c.i || null })),
      hasMore: false,
    };
  }

  // erst eigener Server; fehlt der Marker dort noch → Fallback-Quelle (30 min im Speicher)
  async comments(type, id, page = 1) {
    if (!/^o\d+$/.test(type) || !Number.isInteger(id) || !Number.isInteger(page) || page < 1) return null;
    const m = await this.manifest();
    if (m && m.comments) {
      if (page > 1) return { summary: '', comments: [], hasMore: false };
      const own = await this.serverComments(m, type, id);
      if (own) return own;
    }
    const key = `${type}/${id}/${page}`;
    const cached = this.commentCache.get(key);
    if (cached && Date.now() - cached.at < COMMENT_TTL) return cached.data;

    const url = COMMENTS_URL.replace('{type}', type).replace('{id}', id).replace('{page}', page).replace('{size}', COMMENT_PAGE_SIZE);
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    const raw = (body && body.data) || {};
    const comments = (raw.comments || []).map((c) => ({
      author: String(c.aname || '?'),
      text: String(c.content || ''),
      time: c.time || null,
      votes: Number(c.vote) || 0,
      image: typeof c.image === 'string' && /^\/gim\/comments\/[\w/.-]+$/.test(c.image) ? c.image : null,
    }));
    const data = {
      summary: raw.summary && raw.summary.content ? String(raw.summary.content) : '',
      comments,
      hasMore: comments.length >= COMMENT_PAGE_SIZE,
    };
    if (this.commentCache.size > 200) this.commentCache.delete(this.commentCache.keys().next().value);
    this.commentCache.set(key, { at: Date.now(), data });
    return data;
  }

  // nur geprüfte Pfade: photos/….webp vom eigenen Server, /gim/comments/… vom Fallback-CDN
  async commentImage(imagePath) {
    if (typeof imagePath !== 'string' || imagePath.includes('..')) return null;
    if (/^photos\/[\w/.-]+\.webp$/.test(imagePath)) {
      return this.serverUrl ? this.fetchImage(imagePath, `${this.serverUrl}/data/${imagePath}`) : null;
    }
    if (!/^\/gim\/comments\/[\w/.-]+$/.test(imagePath)) return null;
    if (this.commentImages.has(imagePath)) return this.commentImages.get(imagePath);
    const m = await this.manifest();
    const base = (m && m.commentImageBase) || COMMENT_IMAGE_BASE;
    return this.fetchImage(imagePath, base + imagePath);
  }

  async videoThumb(videoId) {
    if (typeof videoId !== 'string' || !/^[\w-]{11}$/.test(videoId)) return null;
    return this.fetchImage(`yt:${videoId}`, `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`);
  }

  async fetchImage(key, url) {
    if (this.commentImages.has(key)) return this.commentImages.get(key);
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (this.commentImages.size > 60) this.commentImages.delete(this.commentImages.keys().next().value);
    this.commentImages.set(key, buf);
    return buf;
  }

  file(...parts) {
    return path.join(this.cacheDir, ...parts);
  }

  // - jünger als maxAge → aus dem Cache, sonst neu laden
  // - offline → ältere Kopie; 404 → als leere Datei merken (null), eine brauchbare Kopie bleibt aber liegen und gilt weiter
  async fetchCached(url, file, { maxAge = Infinity, force = false } = {}) {
    let stat = null;
    try {
      stat = fs.statSync(file);
    } catch {
      stat = null;
    }
    if (stat && !force && Date.now() - stat.mtimeMs < maxAge) {
      return stat.size ? fs.readFileSync(file) : null;
    }
    if (this.inflight.has(file)) return this.inflight.get(file);

    const job = (async () => {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
        if (res.status === 404) {
          // Quelle umgezogen oder kurz weg: die Kopie nicht durch eine leere Datei ersetzen
          if (stat && stat.size) return fs.readFileSync(file);
          writeFile(file, Buffer.alloc(0));
          return null;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        writeFile(file, buf);
        return buf;
      } catch (err) {
        if (stat) return stat.size ? fs.readFileSync(file) : null;
        throw new Error(`${url}: ${err.message}`);
      } finally {
        this.inflight.delete(file);
      }
    })();
    this.inflight.set(file, job);
    return job;
  }

  // lang: Sprache für Markernamen und Kategorien ('de', 'en', …)
  // onLive (nur mit eigenem Server): frischere Marker direkt von der Quelle. Der Server liefert sofort, die Quelle wird im Hintergrund
  // geholt (höchstens einmal je Tag) und danach onLive(daten) gemeldet; force wartet darauf. Ohne onLive bleibt es bei den Serverdaten.
  async loadMarkers({ force = false, lang = 'de', onLive = null } = {}) {
    const m = await this.manifest({ force });
    if (m) {
      const [markersBuf, namesBuf] = await Promise.all([this.serverFile(m.markers), this.serverFile(m.names)]);
      const server = { markers: JSON.parse(markersBuf), names: JSON.parse(namesBuf) };
      const build = (live) => (live
        ? { updatedAt: live.updatedAt, source: 'live', ...decodeMarkers(live.markers, fillNames(server.names, live.names), lang, this.layers) }
        : { updatedAt: Date.parse(m.generatedAt), source: 'server', ...decodeMarkers(server.markers, server.names, lang, this.layers) });
      if (!onLive && !force) return build(null);
      const min = Math.floor(server.markers.data.id.length * LIVE_MIN_SHARE);
      const cached = this.cachedLive(min, Date.parse(m.generatedAt) || 0);
      if (force) return build((await this.fetchLive({ force, min })) || cached);
      if ((!cached || cached.age >= DAY) && !this.liveRetryLater()) {
        this.fetchLive({ min }).then((live) => {
          if (live) onLive(build(live));
        }).catch(() => {});
      }
      return build(cached);
    }
    const [markersBuf, names] = await Promise.all([
      this.fetchCached(MARKERS_URL, this.file('markers.json'), { maxAge: DAY, force }),
      this.directNames({ force }),
    ]);
    if (!markersBuf) throw new Error(`${MARKERS_URL}: nicht gefunden (404) und keine Kopie im Cache`);
    const updatedAt = fs.statSync(this.file('markers.json')).mtimeMs;
    return { updatedAt, source: 'direct', ...decodeMarkers(JSON.parse(markersBuf), names, lang, this.layers) };
  }

  // Marker und Namen der Quelle aus dem Cache (beliebig alt, aber nicht älter als der Stand des Servers), null ohne brauchbare Kopie
  cachedLive(min, notBefore = 0) {
    try {
      const file = this.file('markers.json');
      const updatedAt = fs.statSync(file).mtimeMs;
      if (updatedAt < notBefore) return null;
      const markers = JSON.parse(fs.readFileSync(file));
      if (!plausibleMarkers(markers, min)) return null;
      let names = { en: {}, de: {} };
      try {
        names = namesFromIndex(JSON.parse(fs.readFileSync(this.file('marker-names.json'))));
      } catch {
        // ohne Namen: neue Typen heißen wie ihr Schlüssel
      }
      return { markers, names, updatedAt, age: Date.now() - updatedAt };
    } catch {
      return null;
    }
  }

  // Marker und Namen von der Quelle holen (nur wenn der Cache älter als ein Tag ist oder force); null, wenn nichts Neues kam
  async fetchLive({ force = false, min = 0 } = {}) {
    const maxAge = this.liveRetryLater() ? Infinity : DAY;
    const fresh = (file) => {
      try {
        return Date.now() - fs.statSync(this.file(file)).mtimeMs < DAY;
      } catch {
        return false;
      }
    };
    let markers = null;
    let names = { en: {}, de: {} };
    const [markersBuf, namesBuf] = await Promise.all([
      this.fetchCached(MARKERS_URL, this.file('markers.json'), { maxAge, force }).catch(() => null),
      this.fetchCached(NAMES_URL, this.file('marker-names.json'), { maxAge, force }).catch(() => null),
    ]);
    try {
      markers = markersBuf ? JSON.parse(markersBuf) : null;
    } catch {
      markers = null;
    }
    try {
      if (namesBuf) names = namesFromIndex(JSON.parse(namesBuf));
    } catch {
      names = { en: {}, de: {} };
    }
    // Kopie älter als ein Tag = der Abruf ging nicht (offline, 404, Fehler): später wieder fragen, nicht bei jedem Start
    const ok = fresh('markers.json') && fresh('marker-names.json');
    this.noteLive(ok);
    if (!fresh('markers.json') || !plausibleMarkers(markers, min)) return null;
    return { markers, names, updatedAt: fs.statSync(this.file('markers.json')).mtimeMs, age: 0 };
  }

  // Pause nach einem Fehlschlag der Quelle (live-check.json)
  liveRetryLater() {
    try {
      const { failedAt } = JSON.parse(fs.readFileSync(this.file('live-check.json')));
      return Number(failedAt) > 0 && Date.now() - failedAt < LIVE_RETRY;
    } catch {
      return false;
    }
  }

  noteLive(ok) {
    try {
      if (ok) fs.rmSync(this.file('live-check.json'), { force: true });
      else writeFile(this.file('live-check.json'), Buffer.from(JSON.stringify({ failedAt: Date.now() })));
    } catch {
      // nur eine Merkhilfe
    }
  }

  // Namen der Direktquelle als { en: {Typ: Name}, de: {…} }; ohne Namen heißen die Typen wie ihr Schlüssel, die Marker laden trotzdem.
  // Ältere Versionen legten names.json (je Sprache) an: bleibt als Reserve, die neuen Namen gehen vor.
  async directNames({ force = false } = {}) {
    let old = {};
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file('names.json')));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) old = parsed;
    } catch {
      old = {};
    }
    let fresh = { en: {}, de: {} };
    try {
      const buf = await this.fetchCached(NAMES_URL, this.file('marker-names.json'), { maxAge: DAY, force });
      if (buf) fresh = namesFromIndex(JSON.parse(buf));
    } catch {
      fresh = { en: {}, de: {} };
    }
    return { ...old, en: { ...old.en, ...fresh.en }, de: { ...old.de, ...fresh.de } };
  }

  async icon(type) {
    if (!/^o\d+$/.test(type)) return null;
    const m = await this.manifest();
    const url = m && m.icons && m.icons.available.includes(type)
      ? `${this.serverUrl}/data/${m.icons.dir}/${type}.png`
      : ICON_URL.replace('{type}', type);
    return this.fetchCached(url, this.file('icons', `${type}.png`));
  }

  async loadBlackTiles() {
    if (this.blackTiles) return this.blackTiles;
    const buf = await this.fetchCached(this.tileset.blackTiles, this.file('tiles', this.tileset.version, 'black-tile.json'));
    const sets = {};
    const data = buf ? JSON.parse(buf).data || {} : {};
    for (const [z, list] of Object.entries(data)) sets[z] = new Set(String(list).split(','));
    this.blackTiles = sets;
    return sets;
  }

  // x/y in URL-Koordinaten; null außerhalb der Karte oder bei schwarzer Kachel
  // layerKey: Zusatzkarte (Enkanomiya …), ohne = Teyvat
  async tile(z, x, y, layerKey = null) {
    if (layerKey && layerKey !== 'teyvat') return this.layerTile(layerKey, z, x, y);
    const bounds = this.tileset.tileBounds[z];
    if (!bounds || x < bounds.minX || x > bounds.maxX || y < bounds.minY || y > bounds.maxY) return null;
    const black = await this.loadBlackTiles();
    if (black[z] && black[z].has(`${x}_${y}`)) return null;
    const url = this.tileset.url.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    return this.fetchCached(url, this.file('tiles', this.tileset.version, String(z), `${x}_${y}.jpg`));
  }

  // Kachelsatz einer Zusatzkarte (Layers.tileset), nach Schlüssel
  layerTileset(key) {
    if (!this.layerTilesets.has(key)) {
      const index = this.layers.indexOfKey(key);
      const layer = index >= 0 ? this.layers.layers[index] : null;
      this.layerTilesets.set(key, layer && layer.kind === 'map' ? Layers.tileset(layer.map) : null);
    }
    return this.layerTilesets.get(key);
  }

  // Verzeichnis der Kacheln mit Inhalt einer Zusatzkarte (schreibt prefetchLayerTiles am Ende): was dort fehlt, ist
  // schwarz und wird nicht mehr angefragt. Ohne Verzeichnis (Vorladen nicht fertig) wird wie früher einzeln geholt.
  layerIndex(key) {
    if (!this.layerIndexes) this.layerIndexes = new Map();
    if (!this.layerIndexes.has(key)) {
      let index = null;
      try {
        const set = this.layerTileset(key);
        const raw = JSON.parse(fs.readFileSync(this.file('tiles', `layer-${set.version}`, 'content.json'), 'utf8'));
        if (raw && raw.v === 1 && raw.tiles) {
          index = { levels: new Set(raw.levels), tiles: new Map(Object.entries(raw.tiles).map(([z, list]) => [Number(z), new Set(list)])) };
        }
      } catch {
        index = null;
      }
      this.layerIndexes.set(key, index);
    }
    return this.layerIndexes.get(key);
  }

  writeLayerIndex(key, levels, content) {
    const set = this.layerTileset(key);
    const tiles = {};
    for (const [z, x, y] of content) (tiles[z] ||= []).push(`${x}_${y}`);
    writeFile(this.file('tiles', `layer-${set.version}`, 'content.json'), Buffer.from(JSON.stringify({ v: 1, levels, tiles })));
    this.layerIndexes?.delete(key);
  }

  // Zusatzkarten haben keine Liste schwarzer Kacheln: schwarz erkennt man am festen Ersatzbild
  async layerTile(key, z, x, y) {
    const set = this.layerTileset(key);
    const bounds = set && set.tileBounds[z];
    if (!bounds || x < bounds.minX || x > bounds.maxX || y < bounds.minY || y > bounds.maxY) return null;
    const index = this.layerIndex(key);
    if (index && index.levels.has(z) && !(index.tiles.get(z) && index.tiles.get(z).has(`${x}_${y}`))) return null;
    const url = set.url.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    const file = this.file('tiles', `layer-${set.version}`, String(z), `${x}_${y}.jpg`);
    const buf = await this.fetchCached(url, file);
    if (buf && isBlackTile(buf)) {
      writeFile(file, Buffer.alloc(0));
      return null;
    }
    return buf;
  }

  // Bild eines Stockwerks (PNG mit Transparenz), nach Ebenen-Index
  async floorImage(index) {
    const layer = this.layers.layers[index];
    if (!layer || layer.kind !== 'floor' || !/^https:\/\/[\w.-]+\/[\w/.-]+\.png$/.test(layer.url)) return null;
    return this.fetchCached(layer.url, this.file('overlays', path.basename(layer.url)));
  }

  async prefetchTiles(levels, onProgress, concurrency = 12) {
    const jobs = [];
    for (const z of levels) {
      const b = this.tileset.tileBounds[z];
      for (let y = b.minY; y <= b.maxY; y++) for (let x = b.minX; x <= b.maxX; x++) jobs.push([z, x, y]);
    }
    let next = 0;
    let done = 0;
    const worker = async () => {
      while (next < jobs.length) {
        const [z, x, y] = jobs[next++];
        try {
          await this.tile(z, x, y);
        } catch {
          // fehlt → beim Aufbau wie schwarz behandelt
        }
        done++;
        if (onProgress) onProgress(done, jobs.length);
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
  }

  // Kacheln der Zusatzkarte laden; wo eine Kachel schwarz ist, auch die vier darunter (spart die meisten Anfragen)
  // → Liste der Kacheln mit Inhalt: [[z, x, y], …]. onProgress(erledigt, gesamt) zählt auch die übersprungenen Kacheln,
  // gesamt = Layers.tileSlots (obere Grenze), am Ende erledigt = gesamt. Danach steht das Verzeichnis (layerIndex).
  async prefetchLayerTiles(key, levels, onProgress, concurrency = 16) {
    const set = this.layerTileset(key);
    if (!set) return [];
    const wanted = levels.filter((z) => set.tileBounds[z]).sort((a, b) => a - b);
    const total = wanted.reduce((n, z) => n + (set.tileBounds[z].maxX - set.tileBounds[z].minX + 1) * (set.tileBounds[z].maxY - set.tileBounds[z].minY + 1), 0);
    const known = this.layerIndex(key);
    if (known && wanted.every((z) => known.levels.has(z))) {
      // Schon einmal vollständig geladen: Verzeichnis lesen, nur die fehlenden Dateien holen
      const list = [];
      for (const z of wanted) for (const id of known.tiles.get(z) || []) list.push([z, ...id.split('_').map(Number)]);
      let next = 0;
      const worker = async () => {
        while (next < list.length) {
          const [z, x, y] = list[next++];
          try {
            await this.layerTile(key, z, x, y);
          } catch {
            // fehlt → wird beim Aufbau gemeldet
          }
        }
      };
      await Promise.all(Array.from({ length: concurrency }, worker));
      if (onProgress) onProgress(total, total);
      return list;
    }
    this.layerIndexes?.delete(key);
    const found = [];
    let parents = null;
    let done = 0;
    let failed = 0;
    for (const z of wanted) {
      const b = set.tileBounds[z];
      const jobs = [];
      for (let y = b.minY; y <= b.maxY; y++) {
        for (let x = b.minX; x <= b.maxX; x++) {
          // Kind (x, y) der Stufe z-1 gehört zur Kachel floor(x/2), floor(y/2); nur bei Inhalt dort weiter
          if (!parents || parents.has(`${x >> 1}_${y >> 1}`)) jobs.push([x, y]);
        }
      }
      done += (b.maxX - b.minX + 1) * (b.maxY - b.minY + 1) - jobs.length;
      const content = new Set();
      let next = 0;
      const worker = async () => {
        while (next < jobs.length) {
          const [x, y] = jobs[next++];
          try {
            if (await this.layerTile(key, z, x, y)) {
              content.add(`${x}_${y}`);
              found.push([z, x, y]);
            }
          } catch {
            failed++;
          }
          done++;
          if (onProgress && (done % 25 === 0 || done === total)) onProgress(Math.min(done, total), total);
        }
      };
      await Promise.all(Array.from({ length: concurrency }, worker));
      // Stufen ohne Lücke (z-1 fehlt in levels) → alle Kacheln laden
      parents = wanted.includes(z + 1) ? content : null;
    }
    // Verzeichnis nur, wenn nichts fehlte: sonst bliebe eine nicht geladene Kachel für immer „schwarz“
    if (!failed) this.writeLayerIndex(key, wanted, found);
    if (onProgress) onProgress(total, total);
    return found;
  }

  // Stockwerk-Bilder laden (nur die, die noch fehlen)
  async prefetchFloorImages(onProgress, concurrency = 8, only = null) {
    const floors = this.layers.layers.filter((l) => l.kind === 'floor' && (!only || only.includes(l.index)));
    let next = 0;
    let done = 0;
    const worker = async () => {
      while (next < floors.length) {
        const layer = floors[next++];
        try {
          await this.floorImage(layer.index);
        } catch {
          // fehlt → das Stockwerk wird nicht erkannt, der Rest läuft
        }
        done++;
        if (onProgress) onProgress(done, floors.length);
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
  }
}

function isBlackTile(buf) {
  return buf.length === BLACK_TILE_BYTES && crypto.createHash('md5').update(buf).digest('hex') === BLACK_TILE_MD5;
}

function writeFile(file, buf) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
}

// Sind die Marker der Quelle brauchbar? Spalten gleich lang und mindestens min Marker
function plausibleMarkers(json, min = 0) {
  const c = json && json.data;
  if (!c || !Array.isArray(c.id) || c.id.length < Math.max(min, 1)) return false;
  return ['type', 'mid', 'level', 'lng', 'lat'].every((key) => Array.isArray(c[key]) && c[key].length === c.id.length);
}

// Namen des Servers bleiben, die der Quelle ergänzen nur Typen, die der Server nicht kennt (neue Typen, sonst ändert sich nichts)
function fillNames(base, fresh) {
  return { ...base, en: { ...fresh.en, ...base.en }, de: { ...fresh.de, ...base.de } };
}

// Suchindex der Website → { en, de } (Typ → Name). Je Typ eine Liste in der Reihenfolge Englisch, Chinesisch, Koreanisch, Japanisch,
// Russisch, Portugiesisch, Spanisch, Indonesisch, Französisch, Deutsch; doppelte Einträge sind weggelassen (z. B. Indonesisch gleich
// Englisch), die Plätze verschieben sich dadurch. Englisch steht immer vorn; Deutsch steht bei 9-10 Einträgen hinten (an 820 Typen
// gegen die alte Namensdatei geprüft: 725 von 728 richtig), bei weniger fehlt oft gerade Deutsch → dort bleibt es beim Englischen.
function namesFromIndex(index) {
  const en = {};
  const de = {};
  for (const [type, list] of Object.entries(index || {})) {
    if (!Array.isArray(list) || typeof list[0] !== 'string' || !list[0]) continue;
    en[type] = list[0];
    const last = list[list.length - 1];
    if (list.length >= 9 && typeof last === 'string' && last) de[type] = last;
  }
  return { en, de };
}

// Name eines Typs in der Anzeigesprache, mit den Korrekturen aus NAME_FIXES
function typeName(key, lang, local, en) {
  const name = local[key] || en[key] || key;
  const fix = NAME_FIXES[key];
  if (fix && name === fix.wrong) return fix[lang] || fix.en;
  return name;
}

// Format: spaltenweise, nach Typ/ID sortiert, IDs als Differenzen
// registry (Layers.create): auch Marker der Stockwerke und Zusatzkarten, mit Ebene je Marker (markers.layer).
// Ohne registry nur Teyvat, wie bisher (server/tools/build-data.js).
function decodeMarkers(json, names, lang = 'de', registry = null) {
  const cols = json.data;
  const total = cols.id.length;
  const deltaCols = (json.encoding && json.encoding.delta) || [];
  const ids = new Array(total);
  let running = 0;
  for (let i = 0; i < total; i++) {
    running = deltaCols.includes('id') ? running + cols.id[i] : cols.id[i];
    ids[i] = running;
  }

  const local = names[lang] || {};
  const en = names.en || {};
  const typeIndex = new Map();
  const types = [];
  const keep = [];
  const layerOf = [];
  for (let i = 0; i < total; i++) {
    let layer = 0;
    if (registry) {
      layer = registry.markerLayer(cols.mid[i], cols.meta ? cols.meta[i] : '');
      if (layer < 0) continue;
    } else if (Number(cols.mid[i]) !== TEYVAT_MID) {
      continue;
    }
    keep.push(i);
    layerOf.push(layer);
    const key = cols.type[i];
    if (!typeIndex.has(key)) {
      typeIndex.set(key, types.length);
      types.push({ key, name: typeName(key, lang, local, en), count: 0 });
    }
    types[typeIndex.get(key)].count++;
  }

  const n = keep.length;
  const markers = {
    count: n,
    id: new Int32Array(n),
    type: new Uint16Array(n),
    x: new Float64Array(n),
    y: new Float64Array(n),
    level: new Uint8Array(n),
    // Ebene (Index in layers): 0 = Oberfläche
    layer: new Uint16Array(n),
  };
  keep.forEach((src, i) => {
    markers.layer[i] = layerOf[i];
    markers.id[i] = ids[src];
    markers.type[i] = typeIndex.get(cols.type[src]);
    markers.x[i] = geo.lngToMapX(Number(cols.lng[src]));
    markers.y[i] = geo.latToMapY(Number(cols.lat[src]));
    markers.level[i] = Number(cols.level[src]) || 0;
  });

  // Typen ohne Kategorie → "Weitere"/"Other"
  const categorized = new Set();
  const categories = CATEGORIES.map((cat) => {
    const items = cat.items.filter((key) => typeIndex.has(key)).map((key) => typeIndex.get(key));
    items.forEach((t) => categorized.add(t));
    // icon: Typ, dessen Bild die Kachel im Panel zeigt
    const icon = typeIndex.has(cat.icon) ? typeIndex.get(cat.icon) : items[0];
    return { key: cat.key, title: cat.title[lang] || cat.title.en, farm: !!cat.farm, icon, types: items };
  }).filter((cat) => cat.types.length);
  const rest = types.map((_, i) => i).filter((i) => !categorized.has(i));
  rest.sort((a, b) => types[a].name.localeCompare(types[b].name, lang));
  // Weitere: kein typischer Marker, das Panel zeigt ein eigenes Symbol
  if (rest.length) categories.push({ key: 'other', title: lang === 'de' ? 'Weitere' : 'Other', icon: null, types: rest });

  const layers = (registry ? registry.layers : [{ key: 'teyvat', kind: 'surface', frame: 0, name: 'Teyvat' }])
    .map((l) => ({ key: l.key, kind: l.kind, frame: l.frame, name: l.name, group: l.group, parent: l.parent }));
  return { types, categories, markers, layers };
}

module.exports = { DataStore, decodeMarkers, namesFromIndex, NAME_FIXES, COMMENT_IMAGE_BASE };
