// Position der Spielfigur aus der Minimap (Weltansicht), für Marker auf der Minimap.
// Minimap-Kreis gegen ein Kachelbild um die letzte Position, normierte Korrelation (Grauwerte).
// - Start an einem Anker: die große Karte öffnet sich auf die Spielfigur zentriert
// - Minimap ist genordet; Zoom je nach Gegend (offene Welt / Stadt) → Stufe mitbestimmen, sonst nur Verschiebung
// - arbeitet in 1080p-Pixeln: der Tracker skaliert die Ecke oben links (GEOMETRY.corner) auf 1080p
// Läuft im Tracker-Fenster und in der Messbank (Node).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MinimapCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // Gemessen bei 1080p (testbilder/clips/welt1, welt2): Spielfigur bei (168, 125), Kartenkreis r ≈ 100.
  // Bildschirmpixel je Kartenpixel (z13): offene Welt 1,2, Stadt 3,6, Höhlen/Stockwerke 2,4 (an Shays Bildern aus der
  // Fontaine-Höhle und dem Natlan-Obergeschoss gemessen: Korrelation 0,83–0,97 bei 2,4, bei 1,2/3,6 nur 0,2–0,3); skaliert mit der Bildhöhe
  // Zusatzkarten haben eigene Maßstäbe und eigene Farben (an Shays Bildern gemessen, Korrelation in Klammern):
  // Tempel der Zeit 0,3 (0,80), Enkanomiya 0,3 (0,86), Ancient Sacred Mountain 0,2 (0,91), Chasm 0,15 (0,93, nur mit
  // Sättigung; Rot/Blau 0,36), Frostmond 1,2 (0,75 mit Grün/Blau, Rot/Blau nur 0,55). Unbekannte Karten: alle Stufen probieren.
  // Unterirdisch ist die Minimap doppelt so stark vergrößert wie oben (Höhlen 2,4 statt 1,2); auf der unteren Ebene des Ancient
  // Sacred Mountain zeigt sie dabei weiterhin das Bild der oberen Ebene (Shays Bilder: Korrelation 0,95 bei 0,4, das Stockwerk
  // selbst nur 0,6): floorsShowMap = die Stockwerke dieser Karte werden mit dem Bild der Karte verglichen, floorScale = Zoom dort.
  const MAP_HINTS = {
    temple_of_space: { scale: 0.3, signal: 'rb' },
    enkanomiya: { scale: 0.3, signal: 'gb' },
    ancient_sacred_mountain: { scale: 0.2, signal: 'rb', floorScale: 0.4, floorsShowMap: true },
    chasm: { scale: 0.15, signal: 'sat' },
    frost_moon: { scale: 1.2, signal: 'gb' },
  };
  const GEOMETRY = { cx: 168, cy: 125, radius: 100, scales: [1.2, 2.4, 3.6], mapScales: [0.15, 0.2, 0.3, 0.4, 0.6, 1.2, 2.4, 3.6], corner: { x: 0, y: 0, w: 420, h: 330 } };
  const LOADING_SAMPLE = { width: 96, height: 54 };

  function isLoadingScreen({ data, width, height }) {
    const pixel = (x, y) => 4 * (Math.floor(y * height) * width + Math.floor(x * width));
    const sample = pixel(0.08, 0.15);
    const light = data[sample] >= 249 && data[sample + 1] >= 249 && data[sample + 2] >= 249;
    const background = light ? [255, 255, 255] : [27, 29, 32];
    // Both loading themes have flat edges, a centered emblem, and a tip below.
    // A plain fade without the emblem and tip does not qualify.
    for (const y of [0.15, 0.35, 0.65, 0.8]) {
      for (const x of [0.08, 0.2, 0.8, 0.92]) {
        const i = pixel(x, y);
        if (background.some((channel, c) => Math.abs(data[i + c] - channel) > 6)) return false;
      }
    }
    const hasForeground = (left, top, right, bottom) => {
      let count = 0;
      for (let y = Math.floor(top * height); y < Math.ceil(bottom * height); y++) {
        for (let x = Math.floor(left * width); x < Math.ceil(right * width); x++) {
          const i = 4 * (y * width + x);
          const foreground = light ? data[i] <= 220 && data[i + 1] <= 225 : data[i] >= 75 && data[i + 1] >= 65;
          if (foreground && ++count >= 6) return true;
        }
      }
      return false;
    };
    return hasForeground(0.44, 0.38, 0.56, 0.56)
      && hasForeground(0.24, 0.76, 0.76, 0.94);
  }

  // - tplRadius: Vergleichskreis innerhalb des Rings, arrowRadius: Pfeil der Spielfigur ausblenden
  // - search: Suchweite je Schritt (px), margin: Vorrat des Kachelbilds rundum (px)
  // - minCorr: darunter unsicher (nichts anzeigen), lostMs: so lange unsicher → seltener weitersuchen
  // - maxJump: größerer Sprung je Schritt gilt als Fehltreffer (px)
  // - zoomCheckEvery: so oft (Schritte) auch die anderen Zoomstufen prüfen, zoomCheckBelow: bei schwächerer Korrelation immer
  // - zoomSwitchCorr/zoomSwitchMargin: Wechsel nur bei so guter Korrelation und so viel Vorsprung
  // - waitRender: auf neues Kachelbild warten statt im Hintergrund (Messbank)
  // - iconPad: Rand (px) um die Overlay-Symbole, die beim Vergleich ausgelassen werden (Figur bewegt sich zwischen Zeichnen und Aufnahme)
  // - iconKeep: so viel vom Vergleichskreis bleibt mindestens übrig; weitere Symbole werden nicht mehr ausgeblendet (mit zu wenig
  //   Bildpunkten ist die Korrelation wertlos: Werte über 1 oder gar keine)
  // Ebenen (Oberfläche, Stockwerke): wird die aktuelle Ebene probeAfterMs lang schlecht erkannt, prüft der Tracker alle
  // probeEveryMs die anderen Ebenen an derselben Stelle (Unterwasser, Verlies, Stockwerk) und wechselt bei
  // layerSwitchCorr mit layerSwitchMargin Vorsprung, wenn es zweimal hintereinander dieselbe Ebene ist
  const DEFAULTS = {
    tplRadius: 86, arrowRadius: 18, search: 24, margin: 160, minCorr: 0.5, lostMs: 3000, maxJump: 40,
    zoomCheckEvery: 8, zoomCheckBelow: 0.8, zoomSwitchCorr: 0.75, zoomSwitchMargin: 0.08,
    holdMs: 350, reacquireMs: 600, motionMaxAgeMs: 900, waitRender: false, iconPad: 1, iconKeep: 0.4,
    probeAfterMs: 200, probeEveryMs: 150, probeSearch: 16, layerSwitchCorr: 0.65, layerSwitchMargin: 0.15,
    // Stockwerke: das Bild der Minimap weicht oft von der Karte ab (Symbole des Spiels, Schattierung eigener Ebenen), die Korrelation
    // am richtigen Ort liegt in der Festung von Meropide bei 0,65-0,73 (an Shays Bildern gemessen, Zoom 2,4): darunter war der Start
    // (0,7) nie erreicht. floorFreshCorr = Start auf einem Stockwerk, floorSwitchCorr = Wechsel zu einem Stockwerk beim Prüfen,
    // probeSearchWide = Suchweite (Bildschirmpixel) der Prüfung beim Start und nach Verlust (die Ebene aus der großen Karte
    // und die tatsächliche Ebene unterscheiden sich oft, die Position ist dann nur ungefähr bekannt)
    floorFreshCorr: 0.6, floorSwitchCorr: 0.6, probeSearchWide: 48, probeWideMap: 40,
    // Oberfläche: die Minimap des Spiels hat eigene Symbole (Wegpunkte, Stecknadeln, Domänen, Stern), die nicht auf unserer Karte
    // sind. In Gegenden mit vielen Symbolen (Zentrallabor-Ruinen in Fontaine: 0,55 statt über 0,7 beim Start) sinkt die Korrelation
    // unter die Startschwelle. Sehr helle Cyan-/Weißpunkte werden dann (gameIconPad px Rand) beim Vergleich ausgelassen;
    // gameIconMin = so viel vom Kreis müssen Symbolpunkte sein (sonst keine Maske), gameIconKeep = so viel bleibt mindestens übrig
    gameIconMask: true, gameIconPad: 6, gameIconMin: 0.01, gameIconKeep: 0.6,
    // layers: Layers.create-Ergebnis (null = nur eine Ebene), log: (text) → Meldung bei Ebenenwechsel
    layers: null, log: null,
  };

  const MOTION_RADIUS = 8;
  const MOTION_MIN_CORR = 0.75;
  const MOTION_MAX_FRAME_GAP_MS = 220;

  // Oberfläche: Rot/Blau-Kontrast. Stockwerke und Zusatzkarten: dazu Grün/Blau, die Karten dort sind graublau
  // (Frostmond: Korrelation 0,55 → 0,74 auf Shays Bild, Stockwerke gleich oder besser)

  function mapSignal(cv, rgba, width, height, kind = 'rb') {
    if (kind === 'sat') {
      // Sättigung: für graue Karten mit wenig Farbunterschied (Chasm)
      const mat = new cv.Mat(height, width, cv.CV_32F);
      const values = mat.data32F;
      for (let i = 0; i < values.length; i++) {
        const r = rgba[i * 4];
        const g = rgba[i * 4 + 1];
        const b = rgba[i * 4 + 2];
        const hi = Math.max(r, g, b);
        values[i] = (hi - Math.min(r, g, b)) / (hi + 8);
      }
      return mat;
    }
    // The camera cone changes brightness. Relative red/blue contrast keeps
    // coastlines and terrain colors useful when it rotates across the minimap.
    const mat = new cv.Mat(height, width, cv.CV_32F);
    const values = mat.data32F;
    if (kind === 'gb') {
      for (let i = 0; i < values.length; i++) {
        const r = rgba[i * 4];
        const g = rgba[i * 4 + 1];
        const b = rgba[i * 4 + 2];
        values[i] = (g - b) / (g + b + 8) + 0.5 * (r - b) / (r + b + 8);
      }
      return mat;
    }
    for (let i = 0; i < values.length; i++) {
      const r = rgba[i * 4];
      const b = rgba[i * 4 + 2];
      values[i] = (r - b) / (r + b + 8);
    }
    return mat;
  }

  class MinimapTracker {
    // render(layer, cx, cy, scale, size) → Promise<{ data (RGBA), width, height }>: Kachelbild size×size um Kartenpunkt cx/cy
    // der Ebene layer (Index, 0 = Oberfläche)
    constructor(cv, render, options) {
      this.cv = cv;
      this.render = render;
      this.o = { ...DEFAULTS, ...(options || {}) };
      this.layers = this.o.layers;
      this.layer = 0;
      this.probeSince = null;
      this.lastProbe = -Infinity;
      this.layerVote = null;
      this.frameCorr = NaN;
      this.altMask = null;
      this.maskInfo = '';
      this.surfaceTraced = 0;
      this.surfaceLogs = 0;
      const R = this.o.tplRadius;
      this.mask = new cv.Mat(2 * R, 2 * R, cv.CV_8U, new cv.Scalar(0));
      cv.circle(this.mask, new cv.Point(R, R), R - 3, new cv.Scalar(255), -1);
      cv.circle(this.mask, new cv.Point(R, R), this.o.arrowRadius, new cv.Scalar(0), -1);
      const radius = Math.min(48, R - MOTION_RADIUS);
      const offset = R - radius;
      this.motionRect = new cv.Rect(offset, offset, 2 * radius, 2 * radius);
      this.motionSearchRect = new cv.Rect(offset - MOTION_RADIUS, offset - MOTION_RADIUS,
        2 * (radius + MOTION_RADIUS), 2 * (radius + MOTION_RADIUS));
      this.motionMask = this.mask.roi(this.motionRect);
      this.motionFrame = null;
      this.regions = new Map();
      this.rendering = new Map();
      this.pos = null;
      this.scale = null;
      this.lastGood = 0;
      this.recovering = false;
      this.steps = 0;
    }

    get active() {
      return !!this.pos;
    }

    // Karte, deren Bild die Minimap auf diesem Stockwerk zeigt (MAP_HINTS.floorsShowMap), sonst null
    mapShownOnFloor(layer) {
      const def = this.layers && layer ? this.layers.layers[layer] : null;
      if (!def || def.kind !== 'floor' || !def.parent) return null;
      const hint = MAP_HINTS[this.layers.layers[def.parent].key];
      return hint && hint.floorsShowMap ? def.parent : null;
    }

    start(x, y, now, arrival = false, layer = 0) {
      this.clearMotion();
      const shown = this.mapShownOnFloor(layer);
      if (shown !== null) {
        if (this.o.log) this.o.log(`minimap: ${this.layers.layers[layer].key} is compared with the picture of ${this.layers.layers[shown].key}`);
        layer = shown;
      }
      this.setLayer(layer);
      this.pos = { x, y };
      this.lastGood = now;
      this.recovering = false;
      this.fresh = true;
      this.needsConfirmation = true;
      this.confirmSince = null;
      this.confirmPosition = null;
      this.arrival = arrival;
      this.traceOk = null;
      this.surfaceTraced = 0;
      this.lastProbeInfo = null;
      if (this.o.log && this.layers && layer) this.o.log(`minimap: start on ${this.layers.layers[layer].key} at ${x.toFixed(0)},${y.toFixed(0)}${arrival ? ' (arrival)' : ''}`);
    }

    stop() {
      this.clearMotion();
      this.pos = null;
      this.recovering = false;
      this.probeSince = null;
      this.layerVote = null;
    }

    // Ebene wechseln: Kachelbilder anderer Ebenen werden nicht mehr gebraucht
    setLayer(layer) {
      if (layer !== this.layer) this.dropRegions(layer);
      this.layer = layer;
      this.probeSince = null;
      this.layerVote = null;
    }

    dropRegions(keepLayer) {
      for (const [key, region] of this.regions) {
        if (region.layer !== keepLayer) {
          region.mat.delete();
          this.regions.delete(key);
        }
      }
    }

    clearMotion() {
      if (this.motionFrame) this.motionFrame.delete();
      this.motionFrame = null;
    }

    rememberMotion(tpl, now) {
      this.clearMotion();
      const search = tpl.roi(this.motionSearchRect);
      this.motionFrame = search.clone();
      search.delete();
      this.motionAt = now;
    }

    predictMotion(tpl, now) {
      if (!this.motionFrame || this.needsConfirmation || now - this.motionAt > MOTION_MAX_FRAME_GAP_MS) return null;
      const cv = this.cv;
      const inner = tpl.roi(this.motionRect);
      const out = new cv.Mat();
      try {
        cv.matchTemplate(this.motionFrame, inner, out, cv.TM_CCOEFF_NORMED, this.motionMask);
        const { maxVal, maxLoc } = cv.minMaxLoc(out);
        const dx = maxLoc.x - MOTION_RADIUS;
        const dy = maxLoc.y - MOTION_RADIUS;
        if (!Number.isFinite(maxVal) || maxVal < MOTION_MIN_CORR || Math.hypot(dx, dy) >= MOTION_RADIUS) return null;
        return { x: this.pos.x + dx / this.scale, y: this.pos.y + dy / this.scale };
      } finally {
        inner.delete();
        out.delete();
      }
    }

    // Kachelbild (Grau, float) je Zoomstufe um p, groß genug für Vergleichskreis + Suche + Vorrat.
    // Neu rendern läuft im Hintergrund (erstes Laden der Kacheln dauert bis ~1 s), solange gilt das alte.
    // wait: auf das Rendern warten (Messbank, für wiederholbare Ergebnisse)
    async ensureRegion(p, s, wait, layer = this.layer) {
      const id = `${layer}|${s}`;
      const r = this.regions.get(id);
      const keep = this.o.margin - this.o.search;
      if (r && Math.abs(p.x - r.x) * s < keep && Math.abs(p.y - r.y) * s < keep) return;
      if (!this.rendering.has(id)) {
        const size = 2 * (this.o.tplRadius + this.o.margin);
        const at = { x: p.x, y: p.y };
        this.rendering.set(id, this.render(layer, at.x, at.y, s, size).then((img) => {
          const cv = this.cv;
          const f = mapSignal(cv, img.data, img.width, img.height, this.signalKind(layer));
          const old = this.regions.get(id);
          if (old) old.mat.delete();
          // Ebene inzwischen gewechselt (Probe, Anker): das Bild gehört niemandem mehr
          this.regions.set(id, { x: at.x, y: at.y, size, mat: f, layer });
        }).finally(() => { this.rendering.delete(id); }));
      }
      if (wait) await this.rendering.get(id);
    }

    // Vergleich bei Zoomstufe s um die letzte Position → { corr, x, y } oder null (Kachelbild fehlt/zu klein)
    match(tpl, s, S, pos = this.pos, layer = this.layer) {
      const cv = this.cv;
      const R = this.o.tplRadius;
      const reg = this.regions.get(`${layer}|${s}`);
      if (!reg) return null;
      const half = reg.size / 2;
      const px = half + (pos.x - reg.x) * s;
      const py = half + (pos.y - reg.y) * s;
      const x0 = Math.max(0, Math.round(px - R - S));
      const y0 = Math.max(0, Math.round(py - R - S));
      const x1 = Math.min(reg.size, Math.round(px + R + S));
      const y1 = Math.min(reg.size, Math.round(py + R + S));
      if (x1 - x0 <= 2 * R || y1 - y0 <= 2 * R) return null;
      const win = reg.mat.roi(new cv.Rect(x0, y0, x1 - x0, y1 - y0));
      const out = new cv.Mat();
      cv.matchTemplate(win, tpl, out, cv.TM_CCOEFF_NORMED, layer === 0 && this.altMask ? this.altMask : this.mask);
      const mm = cv.minMaxLoc(out);
      // Sub-Pixel: Parabel durch die Nachbarn der Spitze
      const at = (x, y) => out.floatAt(y, x);
      const { x: mxl, y: myl } = mm.maxLoc;
      let fx = 0;
      let fy = 0;
      if (mxl > 0 && mxl < out.cols - 1) {
        const a = at(mxl - 1, myl), b = at(mxl, myl), c = at(mxl + 1, myl);
        const d = a - 2 * b + c;
        if (d < 0) fx = Math.max(-0.5, Math.min(0.5, (a - c) / (2 * d)));
      }
      if (myl > 0 && myl < out.rows - 1) {
        const a = at(mxl, myl - 1), b = at(mxl, myl), c = at(mxl, myl + 1);
        const d = a - 2 * b + c;
        if (d < 0) fy = Math.max(-0.5, Math.min(0.5, (a - c) / (2 * d)));
      }
      win.delete();
      out.delete();
      // Mitte des Treffers im Kachelbild → Kartenpixel
      return { corr: mm.maxVal, x: reg.x + (x0 + mxl + fx + R - half) / s, y: reg.y + (y0 + myl + fy + R - half) / s };
    }

    // Zoomstufen, die auf der Ebene in Frage kommen (Zusatzkarten: eigene Maßstäbe)
    layerScales(layer) {
      const def = this.layers && this.layers.layers[layer];
      // Stockwerk einer Zusatzkarte: Zoom der Stockwerke dort unbekannt (Höhlen 2,4, Karte oft viel kleiner) → alle Stufen
      if (def && def.kind === 'floor' && def.parent) return GEOMETRY.mapScales;
      if (!def || def.kind !== 'map') return GEOMETRY.scales;
      // bekannte Karte: nur ihr Zoom, solange die Figur nicht verloren ist (spart Rechenzeit); sonst alle Stufen
      const hint = MAP_HINTS[def.key];
      if (!hint || this.recovering) return GEOMETRY.mapScales;
      return hint.floorScale ? [hint.scale, hint.floorScale] : [hint.scale];
    }

    // Zoomstufen, mit denen eine andere Ebene beim Prüfen verglichen wird
    probeScales(layer) {
      const def = this.layers.layers[layer];
      const map = def.kind === 'floor' ? def.parent : def.index;
      const hint = map ? MAP_HINTS[this.layers.layers[map].key] : null;
      if (hint) return [hint.scale, hint.floorScale || hint.scale * 2];
      // Zusatzkarte ohne gemessenen Zoom: alle Stufen (sie sind dort viel kleiner als auf der Oberfläche)
      if (map) return GEOMETRY.mapScales;
      return this.scale ? [this.scale] : GEOMETRY.scales;
    }

    // Farbsignal der Ebene: Oberfläche Rot/Blau, Stockwerke Grün/Blau + Rot/Blau, Zusatzkarten je nach Karte
    signalKind(layer) {
      if (!layer) return 'rb';
      const def = this.layers && this.layers.layers[layer];
      const hint = def && def.kind === 'map' ? MAP_HINTS[def.key] : null;
      return hint ? hint.signal : 'gb';
    }

    // Vergleichsmaske dieses Bildes: der Kreis, ohne die Stellen, an denen das Overlay selbst Symbole auf die Minimap zeichnet
    // (icons: flach x, y, Breite, Höhe in Pixeln der Ecke; sie sind im aufgenommenen Bild mit drin). null = keine.
    // Es bleiben mindestens iconKeep des Kreises übrig, sonst sind die Werte der Korrelation unbrauchbar
    frameMask(icons) {
      if (!icons || icons.length < 4) return null;
      const side = 2 * this.o.tplRadius;
      const ox = GEOMETRY.cx - this.o.tplRadius;
      const oy = GEOMETRY.cy - this.o.tplRadius;
      const pad = this.o.iconPad;
      if (!this.maskBits) {
        this.maskBits = Uint8Array.from(this.mask.data);
        this.maskArea = this.maskBits.reduce((n, v) => n + (v ? 1 : 0), 0);
      }
      const keep = new Uint8Array(this.maskBits);
      let left = this.maskArea;
      const floor = this.maskArea * this.o.iconKeep;
      let any = false;
      for (let i = 0; i + 3 < icons.length; i += 4) {
        const x0 = Math.max(0, Math.floor(icons[i] - ox - pad));
        const y0 = Math.max(0, Math.floor(icons[i + 1] - oy - pad));
        const x1 = Math.min(side, Math.ceil(icons[i] + icons[i + 2] - ox + pad));
        const y1 = Math.min(side, Math.ceil(icons[i + 1] + icons[i + 3] - oy + pad));
        if (x1 <= x0 || y1 <= y0) continue;
        let gain = 0;
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (keep[y * side + x]) gain++;
        if (!gain) continue;
        if (left - gain < floor) continue;
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) keep[y * side + x] = 0;
        left -= gain;
        any = true;
      }
      if (!any) return null;
      const mask = this.mask.clone();
      mask.data.set(keep);
      return mask;
    }

    // corner = Ecke oben links in 1080p-Pixeln ({ data (RGBA), width, height }), now in ms,
    // icons = Stellen der Overlay-Symbole in der Ecke (frameMask) oder null
    async step(corner, now, icons = null) {
      if (!this.pos) return { ok: false };
      const cv = this.cv;
      const R = this.o.tplRadius;
      // erster Schritt nach dem Anker: weiter suchen (Figur kann sich beim Schließen der Karte schon bewegt haben)
      const S = this.fresh ? (this.arrival ? 12 : this.o.search * (this.layer === 0 ? 2 : 4)) : this.needsConfirmation ? this.o.search
        : Math.min(this.o.search, Math.ceil(4 + (now - this.lastGood) * 0.025));
      // nach Anker/Verlust alle Zoomstufen, sonst die aktuelle und ab und zu die anderen (Stadt betreten/verlassen)
      this.steps++;
      const sure = this.scale && !this.fresh && !this.recovering && this.lastCorr >= this.o.zoomCheckBelow;
      let scales = [this.scale];
      if (!(sure && this.steps % this.o.zoomCheckEvery)) {
        scales = this.layerScales(this.layer);
        if (this.scale && !scales.includes(this.scale)) scales = [this.scale, ...scales];
      }
      await Promise.all(scales.map((s) => this.ensureRegion(this.pos, s, this.o.waitRender)));

      // Vergleichsbild je Signalart (die Ebene bestimmt sie; beim Prüfen anderer Ebenen kann die zweite dazukommen)
      const templates = {};
      const templateFor = (kind) => {
        if (!templates[kind]) {
          const signal = mapSignal(cv, corner.data, corner.width, corner.height, kind);
          templates[kind] = signal.roi(new cv.Rect(GEOMETRY.cx - R, GEOMETRY.cy - R, 2 * R, 2 * R));
          signal.delete();
        }
        return templates[kind];
      };
      const tpl = templateFor(this.signalKind(this.layer));
      let frameMask = this.frameMask(icons);
      const base = { mask: this.mask, motionMask: this.motionMask };
      if (frameMask) {
        this.mask = frameMask;
        this.motionMask = frameMask.roi(this.motionRect);
      }
      try {
        this.frameCorr = NaN;
        this.altMask = this.o.gameIconMask ? this.gameIconMask(corner) : null;
        let result = this.locate(tpl, scales, S, now);
        // mit Maske nichts Brauchbares: noch einmal ohne (Symbole stören dann, aber besser als gar nichts)
        if (frameMask && !Number.isFinite(this.frameCorr)) {
          this.motionMask.delete();
          this.mask = base.mask;
          this.motionMask = base.motionMask;
          frameMask.delete();
          frameMask = null;
          if (this.altMask) this.altMask.delete();
          this.altMask = this.o.gameIconMask ? this.gameIconMask(corner) : null;
          result = this.locate(tpl, scales, S, now);
        }
        const out = await this.probeLayers(tpl, result, now, templateFor) || result;
        this.trace(out, now);
        return out;
      } finally {
        if (this.altMask) {
          this.altMask.delete();
          this.altMask = null;
        }
        if (frameMask) {
          this.motionMask.delete();
          this.mask = base.mask;
          this.motionMask = base.motionMask;
          frameMask.delete();
        }
        for (const t of Object.values(templates)) t.delete();
      }
    }

    // Maske für die Oberfläche ohne die Symbole des Spiels in der Minimap (helles Cyan: Wegpunkte, Domänen, Statuen; Weiß: Stecknadeln,
    // Stern, Pfeile), mit Rand gameIconPad. Basis ist die aktuelle Vergleichsmaske (Kreis ohne Pfeil, ggf. ohne Overlay-Symbole).
    // → cv.Mat oder null (zu wenig Symbole: die normale Maske genügt; zu viele: Werte wären unbrauchbar)
    gameIconMask(corner) {
      const cv = this.cv;
      const R = this.o.tplRadius;
      const side = 2 * R;
      const ox = GEOMETRY.cx - R;
      const oy = GEOMETRY.cy - R;
      this.maskInfo = '';
      const base = this.mask.data;
      const icon = new Uint8Array(side * side);
      let area = 0;
      let hits = 0;
      for (let y = 0; y < side; y++) {
        const row = ((oy + y) * corner.width + ox) * 4;
        for (let x = 0; x < side; x++) {
          const i = y * side + x;
          if (!base[i]) continue;
          area++;
          const r = corner.data[row + x * 4];
          const g = corner.data[row + x * 4 + 1];
          const b = corner.data[row + x * 4 + 2];
          if ((b > 200 && g > 170 && r < 150) || (r > 230 && g > 230 && b > 230)) {
            icon[i] = 1;
            hits++;
          }
        }
      }
      if (!area || hits < area * this.o.gameIconMin) return null;
      // Rand: erst waagerecht, dann senkrecht (Rechteck um jeden Treffer)
      const pad = this.o.gameIconPad;
      const wide = new Uint8Array(side * side);
      for (let y = 0; y < side; y++) {
        let last = -Infinity;
        const next = new Float64Array(side).fill(Infinity);
        for (let x = side - 1, n = Infinity; x >= 0; x--) {
          if (icon[y * side + x]) n = x;
          next[x] = n;
        }
        for (let x = 0; x < side; x++) {
          if (icon[y * side + x]) last = x;
          if (x - last <= pad || next[x] - x <= pad) wide[y * side + x] = 1;
        }
      }
      const keep = new Uint8Array(base);
      let left = area;
      for (let x = 0; x < side; x++) {
        let last = -Infinity;
        const next = new Float64Array(side).fill(Infinity);
        for (let y = side - 1, n = Infinity; y >= 0; y--) {
          if (wide[y * side + x]) n = y;
          next[y] = n;
        }
        for (let y = 0; y < side; y++) {
          if (wide[y * side + x]) last = y;
          if ((y - last <= pad || next[y] - y <= pad) && keep[y * side + x]) {
            keep[y * side + x] = 0;
            left--;
          }
        }
      }
      if (left < area * this.o.gameIconKeep) return null;
      this.maskInfo = `${Math.round(100 * (1 - left / area))}% of the circle left out as game icons`;
      const mask = new cv.Mat(side, side, cv.CV_8U);
      mask.data.set(keep);
      return mask;
    }

    // Nur zur Fehlersuche auf Stockwerken/Zusatzkarten: Übergang „folgt“ ↔ „folgt nicht“ und alle 3 s der Stand ins Log
    trace(out, now) {
      // Oberfläche: nur ein Start, der nach 2,5 s nicht angenommen ist, oder eine verlorene Spur (je Fall einmal, nach 10 s noch
      // einmal; 40 je Sitzung), damit solche Stellen im Log stehen
      if (out && out.ok) this.surfaceTraced = 0;
      if (this.o.log && this.layers && this.layer === 0 && this.pos && (this.fresh || this.recovering) && !(out && out.ok) &&
        now - this.lastGood > 2500 && this.surfaceLogs < 40 &&
        (this.surfaceTraced === 0 || (this.surfaceTraced === 1 && now - this.surfaceTracedAt > 10000))) {
        this.surfaceTraced++;
        this.surfaceTracedAt = now;
        this.surfaceLogs++;
        const corr = Number.isFinite(this.frameCorr) ? this.frameCorr.toFixed(2) : 'none';
        const probe = this.fresh ? '' : ` probe=${this.lastProbeInfo || '-'}`;
        this.o.log(`minimap: teyvat ${this.fresh ? 'start not accepted' : 'lost'} corr=${corr}${probe} zoom ${this.scaleInfo || '-'}${this.maskInfo ? ` (${this.maskInfo})` : ''}`);
      }
      if (!this.o.log || !this.layers || this.layer === 0 || !this.pos) {
        this.traceOk = null;
        return;
      }
      const key = this.layers.layers[this.layer].key;
      const ok = !!(out && out.ok);
      const corr = Number.isFinite(this.frameCorr) ? this.frameCorr.toFixed(2) : 'none';
      if (ok !== this.traceOk) {
        this.traceOk = ok;
        this.traceAt = now;
        this.o.log(`minimap: ${key} ${ok ? 'tracking' : 'not tracking'} corr=${corr}${this.fresh ? ' (start)' : ''}${ok ? '' : ` probe=${this.lastProbeInfo || '-'} zoom ${this.scaleInfo || '-'}`}`);
      } else if (!ok && now - this.traceAt > 3000) {
        this.traceAt = now;
        this.o.log(`minimap: ${key} still not tracking corr=${corr} probe=${this.lastProbeInfo || '-'} zoom ${this.scaleInfo || '-'}${this.recovering ? ' (searching)' : ''}`);
      }
    }

    // Ebenen, die an der Stelle der Figur in Frage kommen: die Karte (Oberfläche oder Zusatzkarte) und ihre Stockwerke
    // teilen Kartenpixel, andere Karten nicht
    layerCandidates(reach = 0) {
      const L = this.layers;
      if (!L || !this.pos) return [];
      const def = L.layers[this.layer];
      const map = def.kind === 'floor' ? def.parent : def.index;
      // reach > 0 (Start/Verlust, der Anker kann daneben liegen): auch Stockwerke, deren Bild bis reach Kartenpixel entfernt liegt,
      // die mit der Stelle darin zuerst, dann nach Abstand
      const dist = (l) => {
        const r = L.layers[l].rect;
        return Math.hypot(Math.max(r.x - this.pos.x, 0, this.pos.x - (r.x + r.w)), Math.max(r.y - this.pos.y, 0, this.pos.y - (r.y + r.h)));
      };
      const near = L.floorsNear(this.pos.x, this.pos.y, reach, map);
      if (reach > 0) near.sort((a, b) => dist(a) - dist(b));
      const list = [map, ...near];
      return list.filter((l, i) => l !== this.layer && list.indexOf(l) === i).slice(0, 8);
    }

    // Passt die aktuelle Ebene schlecht (Figur taucht, geht in ein Verlies), die anderen Ebenen an derselben Stelle prüfen.
    // → neues Ergebnis bei Wechsel, sonst null
    async probeLayers(tpl, result, now, templateFor) {
      // schwach: unter minCorr, oder beim Start nicht angenommen (Stockwerke vergleichen oft nur halbwegs, ohne dass sie stimmen)
      const weak = !(this.frameCorr >= this.o.minCorr) || (this.fresh && !(result && result.ok));
      if (!weak || !this.pos) {
        this.probeSince = null;
        this.layerVote = null;
        return null;
      }
      this.probeSince ??= now;
      if (now - this.probeSince < this.o.probeAfterMs || now - this.lastProbe < this.o.probeEveryMs) return null;
      const wide = this.fresh || this.recovering;
      const candidates = this.layerCandidates(wide ? this.o.probeWideMap : 0);
      if (!candidates.length) return null;
      this.lastProbe = now;
      let best = null;
      const scalesOf = new Map(candidates.map((layer) => [layer, this.probeScales(layer)]));
      for (const layer of candidates) {
        for (const s of scalesOf.get(layer)) {
          await this.ensureRegion(this.pos, s, true, layer);
          // beim Start/nach Verlust: mindestens probeWideMap Kartenpixel weit (der Anker kann daneben liegen), nie über den Rand des Kachelbilds
          const search = wide ? Math.min(this.o.margin, Math.max(this.o.probeSearchWide, Math.ceil(this.o.probeWideMap * s))) : this.o.probeSearch;
          const m = this.match(templateFor(this.signalKind(layer)), s, search, this.pos, layer);
          if (m && Number.isFinite(m.corr) && m.corr <= 1.001 && (!best || m.corr > best.corr)) best = { ...m, s, layer };
        }
      }
      this.lastProbeInfo = best ? `${this.layers.layers[best.layer].key} ${best.corr.toFixed(2)}` : 'none';
      const gain = best ? best.corr - (this.frameCorr > 0 ? this.frameCorr : 0) : 0;
      const switchCorr = best && this.layers.layers[best.layer].kind === 'floor' ? this.o.floorSwitchCorr : this.o.layerSwitchCorr;
      const clear = !!best && best.corr >= switchCorr && gain >= this.o.layerSwitchMargin;
      this.layerVote = clear ? (this.layerVote && this.layerVote.layer === best.layer
        ? { layer: best.layer, n: this.layerVote.n + 1 } : { layer: best.layer, n: 1 }) : null;
      const switching = clear && this.layerVote.n >= 2;
      // Kachelbilder der geprüften Ebenen wieder freigeben (die gewählte behalten)
      for (const layer of candidates) {
        if (switching && layer === best.layer) continue;
        for (const s of scalesOf.get(layer)) {
          const id = `${layer}|${s}`;
          const region = this.regions.get(id);
          if (region) {
            region.mat.delete();
            this.regions.delete(id);
          }
        }
      }
      if (!switching) return null;
      if (this.o.log) this.o.log(`minimap: layer ${this.layers.layers[this.layer].key} → ${this.layers.layers[best.layer].key} corr=${best.corr.toFixed(2)} (was ${Number.isFinite(this.frameCorr) ? this.frameCorr.toFixed(2) : 'none'})`);
      this.setLayer(best.layer);
      this.pos = { x: best.x, y: best.y };
      this.scale = best.s;
      this.lastCorr = best.corr;
      this.lastGood = now;
      this.recovering = false;
      this.fresh = false;
      this.needsConfirmation = false;
      this.confirmSince = null;
      this.confirmPosition = null;
      this.arrival = false;
      this.rememberMotion(templateFor(this.signalKind(this.layer)), now);
      return { ok: true, x: best.x, y: best.y, scale: best.s, corr: best.corr, layer: this.layer };
    }

    locate(tpl, scales, S, now) {
      const motion = this.predictMotion(tpl, now);
      let best = null;
      let current = null;
      const info = [];
      for (const s of scales) {
        const predicted = motion && s === this.scale;
        const m = predicted ? this.match(tpl, s, 10, motion) : this.match(tpl, s, S);
        const correction = predicted && m ? Math.hypot(m.x - motion.x, m.y - motion.y) * s : 0;
        if (correction > 10 || (correction > 5 && m.corr < 0.7)) continue;
        if (!m || !Number.isFinite(m.corr) || m.corr > 1.001) continue;
        info.push(`${s}:${m.corr.toFixed(2)}`);
        if (s === this.scale) current = { ...m, s };
        if (!best || m.corr > best.corr) best = { ...m, s };
      }
      this.scaleInfo = info.join(' ');
      if (!best) return this.useMotion(tpl, now, motion, NaN);
      this.frameCorr = best.corr;
      // Zoom nur wechseln, wenn die andere Stufe deutlich besser passt, und das zweimal hintereinander
      // (sonst springt die Figur bei unscharfer Minimap, z. B. 768p, auf einen Zufallstreffer)
      if (this.scale && !this.fresh && best.s !== this.scale) {
        const clear = best.corr >= this.o.zoomSwitchCorr && best.corr - (current ? current.corr : 0) >= this.o.zoomSwitchMargin;
        if (!(clear && this.zoomVote === best.s)) {
          this.zoomVote = clear ? best.s : null;
          if (current) best = current;
          else return this.useMotion(tpl, now, motion, best.corr);
        } else {
          this.zoomVote = null;
        }
      } else {
        this.zoomVote = null;
      }
      this.lastCorr = best.corr;
      const jump = Math.hypot(best.x - this.pos.x, best.y - this.pos.y) * best.s;
      const layerDef = this.layers && this.layer ? this.layers.layers[this.layer] : null;
      const freshThreshold = this.arrival ? 0.5 : layerDef && layerDef.kind === 'floor' ? this.o.floorFreshCorr : 0.7;
      const minCorr = this.fresh ? Math.max(this.o.minCorr, freshThreshold) : this.o.minCorr;
      if (best.corr < minCorr) return this.useMotion(tpl, now, motion, best.corr);
      if (!this.fresh && best.s === this.scale && jump > this.o.maxJump) return this.unsure(now, best.corr);
      // Isolated matches after an interruption can come from a different, similar-looking area.
      if (this.needsConfirmation) {
        if (this.arrival && this.confirmPosition &&
          (best.s !== this.confirmPosition.s ||
            Math.hypot(best.x - this.confirmPosition.x, best.y - this.confirmPosition.y) * best.s > 8)) {
          this.confirmSince = null;
        }
        this.confirmSince ??= now;
        if (this.arrival) this.confirmPosition = best;
        if (now - this.confirmSince < this.o.reacquireMs) return { ok: false, corr: best.corr };
        this.needsConfirmation = false;
        this.confirmSince = null;
        this.confirmPosition = null;
        this.arrival = false;
      }
      this.pos = { x: best.x, y: best.y };
      this.scale = best.s;
      this.lastGood = now;
      this.recovering = false;
      this.fresh = false;
      this.rememberMotion(tpl, now);
      return { ok: true, x: best.x, y: best.y, scale: best.s, corr: best.corr, layer: this.layer };
    }

    useMotion(tpl, now, motion, corr) {
      if (!motion || now - this.lastGood > this.o.motionMaxAgeMs) return this.unsure(now, corr);
      this.pos = motion;
      this.rememberMotion(tpl, now);
      return { ok: true, ...motion, scale: this.scale, corr, layer: this.layer };
    }

    unsure(now, corr) {
      this.clearMotion();
      const sinceMatch = now - this.lastGood;
      // Keep the confirmed pose briefly through weak frames. The loading-screen
      // detector stops the tracker immediately when the old pose is invalid.
      if (!this.needsConfirmation && sinceMatch <= this.o.holdMs) {
        return { ok: true, x: this.pos.x, y: this.pos.y, scale: this.scale, corr, layer: this.layer };
      }
      // Nach einem Menü ist die letzte Position weiterhin ein brauchbarer Suchanker.
      this.recovering = sinceMatch > this.o.lostMs;
      this.needsConfirmation = true;
      this.confirmSince = null;
      this.confirmPosition = null;
      return { ok: false, corr, lost: this.recovering };
    }
  }

  return { MinimapTracker, GEOMETRY, DEFAULTS, MAP_HINTS, LOADING_SAMPLE, isLoadingScreen, mapSignal };
});
