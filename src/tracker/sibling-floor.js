// Welches Stockwerk zeigt die große Karte? Der Abgleich verwechselt Stockwerke, die an derselben Stelle liegen (Gruppe übereinander
// oder ein großes Stockwerk wie Fontaines Tiefe neben den kleinen Ebenen darin): bei wenigen Inliern gewinnt oft eine abgedunkelte
// Nachbarebene, obwohl die helle, gewählte Ebene eine andere ist. Zwei Hinweise müssen sich einig sein, sonst bleibt es beim Abgleich:
//  1. Die Spielfigur (Pfeil auf der Karte) steht auf dem Bild genau eines anderen Stockwerks derselben Karte, aber nicht auf dem der
//     gewählten Ebene.
//  2. Das Bild dieses Stockwerks ist im Screenshot hell, das der gewählten Ebene abgedunkelt oder gar nicht zu sehen (das Spiel
//     zeichnet die gewählte Ebene hell und die anderen gedimmt; verglichen nur dort, wo kein anderes der Stockwerke darüber/darunter liegt).
// Läuft im Tracker-Fenster und in den Test-Tools (Node); die Bildpunkte der Stockwerke kommen von außen (pixels(index)).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SiblingFloor = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const DEFAULTS = {
    // Kartenpixel um die Figur, in denen ein deckendes Bildpixel des Stockwerks liegen muss
    arrowReach: 3,
    // der Abgleich ist nur bei wenigen Inliern unsicher genug, um ihn zu überstimmen
    maxInliers: 60,
    // Helligkeit des Stockwerk-Bilds im Screenshot, bezogen auf das Bild selbst: 90. Perzentil (hell ≈ 1, gedimmt ≈ 0,65)
    brightMin: 0.85,
    brightGap: 0.15,
    minSamples: 120,
    maxSamples: 40000,
  };

  const lum = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

  // Deckt das Bild des Stockwerks (alpha ≥ 128) die Kartenstelle x/y, mit reach Kartenpixeln Spielraum?
  function covers(floor, px, x, y, reach) {
    const r = floor.rect;
    const kx = px.width / r.w;
    const ky = px.height / r.h;
    const u0 = Math.floor((x - reach - r.x) * kx);
    const u1 = Math.ceil((x + reach - r.x) * kx);
    const v0 = Math.floor((y - reach - r.y) * ky);
    const v1 = Math.ceil((y + reach - r.y) * ky);
    for (let v = Math.max(0, v0); v <= Math.min(px.height - 1, v1); v++) {
      for (let u = Math.max(0, u0); u <= Math.min(px.width - 1, u1); u++) {
        if (px.data[(v * px.width + u) * 4 + 3] >= 128) return true;
      }
    }
    return false;
  }

  // Deckt das Bild des Stockwerks die Kartenstelle mx/my (alpha ≥ 128)?
  function opaqueAt(floor, px, mx, my) {
    const r = floor.rect;
    const u = Math.floor(((mx - r.x) / r.w) * px.width);
    const v = Math.floor(((my - r.y) / r.h) * px.height);
    return u >= 0 && v >= 0 && u < px.width && v < px.height && px.data[(v * px.width + u) * 4 + 3] >= 128;
  }

  // Helligkeit des Stockwerks im Screenshot: 90. Perzentil von Screenshot-Helligkeit / Helligkeit des Bilds, über die deckenden
  // Bildpunkte, die im Screenshot (außerhalb der Bedienelemente `exclude`) liegen. Nur Punkte, die kein anderes Stockwerk der
  // Gruppe (`others`: [{ floor, px }]) deckt, sonst zeigt das Bild die helle Nachbarebene darunter; null bei zu wenigen Punkten
  function brightness(floor, px, view, shot, exclude, o, others = []) {
    const r = floor.rect;
    const stride = Math.max(1, Math.ceil(Math.sqrt((px.width * px.height) / o.maxSamples)));
    const ratios = [];
    for (let v = 0; v < px.height; v += stride) {
      for (let u = 0; u < px.width; u += stride) {
        const i = (v * px.width + u) * 4;
        if (px.data[i + 3] < 250) continue;
        const own = lum(px.data, i);
        if (own < 30) continue;
        const mx = r.x + ((u + 0.5) / px.width) * r.w;
        const my = r.y + ((v + 0.5) / px.height) * r.h;
        const sx = Math.round(mx * view.s + view.tx);
        const sy = Math.round(my * view.s + view.ty);
        if (sx < 8 || sy < 8 || sx >= shot.width - 8 || sy >= shot.height - 8) continue;
        if (exclude.some((e) => sx >= e[0] && sx < e[2] && sy >= e[1] && sy < e[3])) continue;
        if (others.some((other) => opaqueAt(other.floor, other.px, mx, my))) continue;
        ratios.push(lum(shot.data, (sy * shot.width + sx) * 4) / own);
      }
    }
    if (ratios.length < o.minSamples) return null;
    ratios.sort((a, b) => a - b);
    return ratios[Math.floor(ratios.length * 0.9)];
  }

  // Stockwerke, die in Frage kommen: das gewählte, seine Geschwister (Gruppe) und alle Stockwerke derselben Karte, deren Bildrechteck
  // die Stelle der Figur enthält (z. B. das große Stockwerk 78 von Fontaine neben den Seen-Ebenen darin)
  function pool(layers, voted, arrow) {
    const def = layers.layers[voted];
    const list = [voted, ...(layers.siblings(voted) || []), ...layers.floorsNear(arrow.x, arrow.y, 0, def.parent)];
    return list.filter((l, i) => list.indexOf(l) === i);
  }

  // layers: Registry (layers[], siblings(), floorsNear()), voted: Ebene, die der Abgleich wählte, inliers: seine Inlier,
  // view: { s, tx, ty } (Bildpixel = Kartenpixel * s + t), shot: Screenshot { data, width, height } RGBA,
  // arrow: Figur in Kartenpixeln, exclude: [[x0, y0, x1, y1]] Bedienelemente, pixels(index) → { data, width, height } | null
  // → { layer, reason, ratio, votedRatio }: layer = Stockwerk, das statt der gewählten Ebene gezeigt werden soll, sonst null
  // (beim Abgleich bleiben) mit dem Grund im Klartext; null, wenn gar nicht geprüft wird (keine Prüfung nötig)
  function decide(args, options) {
    const o = { ...DEFAULTS, ...(options || {}) };
    const { layers, voted, inliers, view, shot, arrow, pixels } = args;
    const exclude = args.exclude || [];
    const def = layers.layers[voted];
    if (!def || def.kind !== 'floor' || !arrow || !(inliers < o.maxInliers)) return null;
    const own = pixels(voted);
    if (!own) return { layer: null, reason: 'floor image not available' };
    if (covers(def, own, arrow.x, arrow.y, o.arrowReach)) return { layer: null, reason: 'arrow is on its art' };
    const group = [{ index: voted, floor: def, px: own }];
    for (const index of pool(layers, voted, arrow)) {
      const px = index === voted ? null : pixels(index);
      if (px) group.push({ index, floor: layers.layers[index], px });
    }
    const candidates = group.filter((g) => g.index !== voted && covers(g.floor, g.px, arrow.x, arrow.y, o.arrowReach));
    if (!candidates.length) return { layer: null, reason: 'no other floor under the arrow' };
    // genau ein Kandidat: bei mehreren (Ebenen übereinander) sagt die Figur nicht, welche
    if (candidates.length !== 1) return { layer: null, reason: `several floors under the arrow (${candidates.map((c) => c.floor.key).join(', ')})` };
    const overlaps = (me) => group.filter((g) => g !== me);
    const me = candidates[0];
    // zu wenig Bildpunkte des gewählten Stockwerks im Screenshot: sein Bild ist dort gar nicht zu sehen (z. B. ein großes Stockwerk,
    // dessen Bild an dieser Stelle durchsichtig ist), dann zählt es als nicht hell
    const votedMeasured = brightness(def, own, view, shot, exclude, o, overlaps(group[0]));
    const votedRatio = votedMeasured === null ? 0 : votedMeasured;
    const ratio = brightness(me.floor, me.px, view, shot, exclude, o, overlaps(me));
    if (ratio === null) return { layer: null, reason: `${me.floor.key} too little in view to judge`, votedRatio: votedMeasured };
    if (ratio < o.brightMin || ratio < votedRatio + o.brightGap) {
      return { layer: null, reason: `${me.floor.key} not brighter (${ratio.toFixed(2)} against ${votedMeasured === null ? 'not in view' : votedRatio.toFixed(2)})`, ratio, votedRatio: votedMeasured };
    }
    return { layer: me.index, reason: 'arrow on its art, drawn bright', ratio, votedRatio: votedMeasured };
  }

  // wie decide, nur das Stockwerk (oder null), für die Tests
  function choose(args, options) {
    const d = decide(args, options);
    return d && d.layer !== null ? d : null;
  }

  return { decide, choose, pool, covers, opaqueAt, brightness, DEFAULTS };
});
