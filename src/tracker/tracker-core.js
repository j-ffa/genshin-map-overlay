// Ablauf des Trackers ohne Aufnahme und IPC: Fluss nachführen, ORB verankern, Drift prüfen.
// Läuft im Tracker-Fenster und in der Messbank (Node).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./matcher-core'));
  else root.TrackerCore = factory(root.MatcherCore);
})(typeof self !== 'undefined' ? self : this, function (MatcherCore) {
  // Optischer Fluss trägt die offene Karte; ORB nur zum Verankern und gegen Drift:
  // - Abgleich alle checkMs, neu verankern erst bei zweimal > driftPx (einzelne ORB-Ausreißer ignorieren)
  // - lostAfter Fehlbilder hintereinander → verloren (einzelne Aussetzer beim schnellen Ziehen nicht)
  const DEFAULTS = {
    checkMs: 1000,
    driftPx: 5,
    lostAfter: 3,
    // Keep the last pose briefly after tracking loss, while continuing global search.
    recoverMs: 5000,
    recoverIntervalMs: 250,
    exclude: null,
    // Einstellungen für die Symbol-Maske (uiMask), gilt für den Fluss
    mask: null,
    // Worker-Prüfung mit so vielen Inliern gilt als sicher → schon beim ersten Treffer korrigieren (0 = aus)
    trustInliers: 0,
    // (img, prior) → Promise<Ergebnis wie Matcher.locate>, z. B. Worker; null = im selben Bild prüfen
    check: null,
    // Farbverteilung so weit weg vom letzten Kartenbild → Karte zu, sofort loslassen (0 = aus).
    // Aufnahmen: Ziehen/Zoomen ≤ 0,28, Karte schließen 0,56–0,76
    sceneCut: 0.4,
    // So viele Prüfungen hintereinander müssen eine andere Ebene sehen, bevor die Ebene wechselt
    layerChecks: 2,
    // (img, now) → Ergebnis wie Matcher.locate oder null: letzter Versuch, wenn die Suche nichts fand (Stockwerke)
    hint: null,
    // (img) → true when the frame shows the game world's own interface (Paimon and the icons at the top left, world-ui.js). That
    // is never the big map, so a match on such a frame is refused, and a held lock is let go when it is seen twice in a row
    // (asked every worldUiEveryMs). Without this a weak match on the world itself (sea, sky) stayed for a minute: the optical
    // flow follows a world that stands still just like a map that stands still. null = off
    worldUi: null,
    worldUiEveryMs: 150,
    worldUiReleaseHits: 2,
  };

  // Grobe Farbverteilung (4×4×4 Fächer), jedes 8. Pixel
  function colorHist(data, width, height) {
    const h = new Float32Array(64);
    let n = 0;
    for (let y = 0; y < height; y += 8) {
      for (let x = 0; x < width; x += 8) {
        const i = (y * width + x) * 4;
        h[((data[i] >> 6) << 4) | ((data[i + 1] >> 6) << 2) | (data[i + 2] >> 6)]++;
        n++;
      }
    }
    for (let k = 0; k < 64; k++) h[k] /= n;
    return h;
  }

  // Bhattacharyya-Abstand: 0 gleich … 1 ganz verschieden
  function histDistance(a, b) {
    let s = 0;
    for (let k = 0; k < 64; k++) s += Math.sqrt(a[k] * b[k]);
    return Math.sqrt(Math.max(0, 1 - s));
  }

  // Ansicht als Abbildung Karte → Bild: p = s * m + t
  function compose(a, b) {
    return { s: a.s * b.s, tx: a.s * b.tx + a.tx, ty: a.s * b.ty + a.ty };
  }

  function invert(a) {
    return { s: 1 / a.s, tx: -a.tx / a.s, ty: -a.ty / a.s };
  }

  class TrackerCore {
    constructor(cv, matcher, options) {
      this.o = { ...DEFAULTS, ...(options || {}) };
      this.matcher = matcher;
      this.flow = new MatcherCore.FlowTracker(cv, { exclude: this.o.exclude, mask: this.o.mask });
      this.seq = 0;
      this.reset();
    }

    reset() {
      this.prior = null;
      // Ebene der Karte (0 = Oberfläche), layerHits: Prüfungen hintereinander, die eine andere Ebene sehen
      this.layer = 0;
      this.layerHits = 0;
      this.layerHitsOf = null;
      this.recovery = null;
      this.hist = null;
      this.lostFrames = 0;
      this.lastCheck = -Infinity;
      this.driftHits = 0;
      this.pending = null;
      this.correction = null;
      this.worldHits = 0;
      this.worldAt = -Infinity;
      this.flow.reset();
    }

    get locked() {
      return !!this.prior;
    }

    // img = { data (RGBA), width, height }, now in ms → Ergebnis wie Matcher.locate
    step(img, now) {
      const { data, width, height } = img;
      const hist = this.o.sceneCut > 0 ? colorHist(data, width, height) : null;
      if (this.prior && hist && this.hist && histDistance(this.hist, hist) > this.o.sceneCut) {
        // Karte zu: nicht erst lostAfter Fehlbilder abwarten, Marker sonst ~0,7 s über der Welt
        this.lose();
        return { ok: false, scene: true };
      }
      if (this.recovery && (now >= this.recovery.until ||
        (hist && this.recovery.hist && histDistance(this.recovery.hist, hist) > this.o.sceneCut))) {
        this.recovery = null;
      }
      let res = this.prior && this.flow.active ? this.follow(img, now) : null;
      if (res && res.ok && this.worldUiHeld(img, now)) return this.letGoForWorld();
      if (!res || !res.ok) {
        if (this.recovery && now >= this.recovery.next) {
          this.recovery.next = now + this.o.recoverIntervalMs;
          res = this.matcher.locate(data, width, height, this.recovery.prior, true);
        }
        if (!res || !res.ok) res = this.matcher.locate(data, width, height, this.prior);
        // Nachführen gescheitert (z. B. schneller Zoom) → gleich im selben Bild neu suchen
        if (!res.ok && this.prior) res = this.matcher.locate(data, width, height, null);
        // Nichts auf Oberfläche/Zusatzkarten: Stockwerke nahe der letzten Position versuchen
        if (!res.ok && this.o.hint) {
          const hinted = this.o.hint(img, now);
          if (hinted && hinted.ok) res = hinted;
        }
        if (res.ok && this.o.worldUi && this.o.worldUi(img)) return this.letGoForWorld(res);
        if (res.ok) {
          this.anchor(img, res, now);
          // The frame was just looked at: the held lock is asked again after worldUiEveryMs
          this.worldHits = 0;
          this.worldAt = now;
        }
      }
      if (res.ok) {
        this.recovery = null;
        // Treffer aus der Suche bringen die Ebene mit (Stimmen der Inlier), Nachführen behält sie
        if (res.layer === undefined) res.layer = this.layer;
        else this.layer = res.layer;
        this.layerHits = 0;
        this.prior = res;
        this.hist = hist;
        this.lostFrames = 0;
      } else if (this.prior && ++this.lostFrames < this.o.lostAfter) {
        // Aussetzer: Ansicht halten
      } else {
        const prior = this.prior;
        this.lose();
        if (prior && this.o.recoverMs > 0) {
          this.recovery = { prior, hist, until: now + this.o.recoverMs, next: now };
        } else if (this.recovery) {
          this.recovery.hist = hist;
        }
      }
      return res;
    }

    lose() {
      this.prior = null;
      this.hist = null;
      this.pending = null;
      this.correction = null;
      this.worldHits = 0;
      this.flow.reset();
    }

    // A held lock while the frame shows the game world's interface (worldUi): true after worldUiReleaseHits sightings in a row
    worldUiHeld(img, now) {
      if (!this.o.worldUi || !this.prior || now - this.worldAt < this.o.worldUiEveryMs) return false;
      this.worldAt = now;
      this.worldHits = this.o.worldUi(img) ? this.worldHits + 1 : 0;
      return this.worldHits >= this.o.worldUiReleaseHits;
    }

    // Not the map: what a search found (res) or what was held is dropped, as if the map had closed
    letGoForWorld(res) {
      this.recovery = null;
      this.lose();
      return { ok: false, scene: true, world: true, refused: !!res, mode: res ? res.mode : undefined, inliers: res ? res.inliers : 0, spread: res ? res.spread : undefined };
    }

    anchor(img, res, now) {
      this.flow.anchor(img.data, img.width, img.height, res);
      this.lastCheck = now;
      this.driftHits = 0;
      this.pending = null;
      this.correction = null;
    }

    follow(img, now) {
      let res = this.flow.track(img.data, img.width, img.height);
      if (!res.ok) return res;
      res.layer = this.layer;
      if (this.correction) {
        // Prüfung aus dem Worker: Fehler von damals auf das jetzige Bild übertragen
        res = { ...res, ...compose(res, this.correction), mode: 'check', layer: this.layer };
        this.anchor(img, res, now);
        return res;
      }
      if (now - this.lastCheck < this.o.checkMs) return res;
      return this.o.check ? this.checkLater(img, res, now) : this.checkNow(img, res, now);
    }

    // Bisheriger Weg: ORB im selben Bild, blockiert den Fluss (~100 ms)
    checkNow(img, res, now) {
      this.lastCheck = now;
      const orb = this.matcher.locate(img.data, img.width, img.height, res);
      if (orb.ok) {
        this.checkLayer(orb);
        res.layer = this.layer;
      }
      if (!orb.ok || MatcherCore.fitDistance(res, orb, img.width, img.height) <= this.o.driftPx) {
        this.driftHits = 0;
        return res;
      }
      if (++this.driftHits < 2) return res;
      this.anchor(img, orb, now);
      return orb;
    }

    // Prüfung sieht eine andere Ebene (z. B. Stockwerk statt Oberfläche) → erst nach zwei gleichen Prüfungen wechseln,
    // das Bild bleibt dasselbe (Karten teilen Kartenpixel), nur die Marker ändern sich
    checkLayer(orb) {
      if (orb.layer === undefined || orb.layer === this.layer) {
        this.layerHits = 0;
        this.layerHitsOf = null;
        return;
      }
      this.layerHits = this.layerHitsOf === orb.layer ? this.layerHits + 1 : 1;
      this.layerHitsOf = orb.layer;
      if (this.layerHits < this.o.layerChecks) return;
      this.layer = orb.layer;
      if (this.prior) this.prior = { ...this.prior, layer: this.layer };
      this.layerHits = 0;
      this.layerHitsOf = null;
    }

    // Worker prüft das Bild, der Fluss läuft weiter
    checkLater(img, res, now) {
      if (this.pending) return res;
      this.lastCheck = now;
      const id = ++this.seq;
      this.pending = { id, then: res, width: img.width, height: img.height };
      this.o.check(img, res).then(
        (orb) => this.checked(id, orb),
        () => { if (this.pending && this.pending.id === id) this.pending = null; },
      );
      return res;
    }

    // Fehlschläge zählen nicht und setzen auch nichts zurück (sonst hält ein Wechsel ok/nein eine Drift ewig)
    checked(id, orb) {
      const p = this.pending;
      if (!p || p.id !== id) return;
      this.pending = null;
      if (!orb || !orb.ok || !this.prior) return;
      this.checkLayer(orb);
      if (MatcherCore.fitDistance(p.then, orb, p.width, p.height) <= this.o.driftPx) {
        this.driftHits = 0;
        return;
      }
      const sure = this.o.trustInliers > 0 && orb.inliers >= this.o.trustInliers;
      if (!sure && ++this.driftHits < 2) return;
      this.driftHits = 0;
      // Karte (echt) → Karte (laut Fluss); im nächsten Bild: Fluss ∘ Korrektur
      this.correction = compose(invert(p.then), orb);
    }
  }

  return { TrackerCore, DEFAULTS, compose, invert };
});
