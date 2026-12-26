// Pfeil der Spielfigur auf der großen Karte: Position der Figur, auch wenn die Karte verschoben wurde.
// Der Pfeil ist ein leuchtend türkiser Pfeilkopf (≈ 0/236/255), deutlich größer als alles andere in dieser Farbe
// (Teleporter-Kern, Domäne, Wasserränder sind klein oder weniger gesättigt).
// Ohne Pfeil im Bild (Figur außerhalb des Ausschnitts) → null. Läuft im Tracker-Fenster und in den Test-Tools (Node).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlayerArrow = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // Maße gemessen an einem echten Screenshot (1371×857): Pfeil 48×45 px, 1052 Pixel in dieser Farbe, das nächstgrößere
  // türkise Teil (Teleporter-Kern) 120 Pixel. Alle Größen sind auf ein 720 px hohes Bild bezogen und skalieren mit der Höhe;
  // die Grenzen sind weit, weil der Maßstab des Screenshots zur Aufnahme nicht bekannt ist.
  const DEFAULTS = {
    maxRed: 60,
    minGreen: 190,
    minBlue: 225,
    minArea: 130,
    maxArea: 1900,
    minSide: 12,
    maxSide: 85,
    minFill: 0.2,
    maxFill: 0.85,
    maxAspect: 1.8,
  };

  // data: RGBA, exclude: [[x0, y0, x1, y1]] (Bedienelemente), → { x, y, area, w, h } in Bildpixeln oder null
  function find(data, width, height, exclude, options) {
    const o = { ...DEFAULTS, ...(options || {}) };
    const k = height / 720;
    const minArea = o.minArea * k * k;
    const maxArea = o.maxArea * k * k;
    const minSide = o.minSide * k;
    const maxSide = o.maxSide * k;
    const size = width * height;
    // 1 = Kandidat, 2 = schon besucht
    const mask = new Uint8Array(size);
    let candidates = 0;
    for (let p = 0, i = 0; p < size; p++, i += 4) {
      if (data[i] < o.maxRed && data[i + 1] > o.minGreen && data[i + 2] > o.minBlue) {
        mask[p] = 1;
        candidates++;
      }
    }
    if (candidates < minArea) return null;

    const queue = new Int32Array(candidates);
    let best = null;
    for (let start = 0; start < size; start++) {
      if (mask[start] !== 1) continue;
      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      mask[start] = 2;
      let sumX = 0;
      let sumY = 0;
      let x0 = width;
      let y0 = height;
      let x1 = -1;
      let y1 = -1;
      while (head < tail) {
        const p = queue[head++];
        const x = p % width;
        const y = (p - x) / width;
        sumX += x;
        sumY += y;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            const q = ny * width + nx;
            if (mask[q] === 1) {
              mask[q] = 2;
              queue[tail++] = q;
            }
          }
        }
      }
      const area = tail;
      if (area < minArea || area > maxArea) continue;
      const w = x1 - x0 + 1;
      const h = y1 - y0 + 1;
      if (Math.min(w, h) < minSide || Math.max(w, h) > maxSide) continue;
      if (Math.max(w, h) / Math.min(w, h) > o.maxAspect) continue;
      const fill = area / (w * h);
      if (fill < o.minFill || fill > o.maxFill) continue;
      const cx = sumX / area;
      const cy = sumY / area;
      if (exclude && exclude.some(([ax0, ay0, ax1, ay1]) => cx >= ax0 && cx <= ax1 && cy >= ay0 && cy <= ay1)) continue;
      if (!best || area > best.area) best = { x: cx, y: cy, area, w, h };
    }
    return best;
  }

  return { DEFAULTS, find };
});
