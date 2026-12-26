// Is the big map on screen? Looks for the "+" and "-" diamonds at both ends of the map's zoom slider (middle of the left edge).
// They are cream-white outlines on whatever the map shows, they sit at the same spot in every map view, and nothing in the
// game world looks like them. The matcher cannot tell "map open but not recognised" from "no map at all": both give no match.
// Pure pixel logic without Electron: tracker.js asks it for frames it grabs anyway, tools/map-ui-test.js checks it against
// real map pictures.
//
// Measured on shay's 1280x720 pictures of the map: the diamond outlines are about 2 px thick, their corners are 7 px from the
// centre, the centres are 31.5 px from the left edge and 64 px above and below the middle of the picture. Genshin scales its
// interface with the height of the window and hangs these on the left edge, so everything scales with height / 1080.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MapUi = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // 1080p design values (the 720p measurements divided by 2/3)
  // radius: corner distance of the outline from the centre, margin: how far outside it the map next to it is sampled
  const DIAMOND = { x: 47.25, dy: 96, radius: 10.5, margin: 6.75 };
  // Points along the outline (per diamond) and how many of them must be bright
  const SAMPLES_PER_SIDE = 6;
  const MIN_BRIGHT = 0.85;
  const BRIGHT_LUM = 150;
  // The outline against the map next to it
  const MIN_CONTRAST = 45;
  // Too colourful for the cream of the interface (water, grass, markers)
  const MAX_SATURATION = 70;
  // The diamond is found within this many pixels of where it should be (rounding, window sizes that do not divide evenly)
  const SEARCH_PX = 1.5;

  function lum(data, i) {
    return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }

  // Brightest cream-coloured pixel in the 3x3 around (x, y); 0 when there is none
  function brightest(data, width, height, x, y) {
    let best = 0;
    const xi = Math.round(x);
    const yi = Math.round(y);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const px = xi + dx;
        const py = yi + dy;
        if (px < 0 || py < 0 || px >= width || py >= height) continue;
        const i = (py * width + px) * 4;
        if (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) > MAX_SATURATION) continue;
        const l = lum(data, i);
        if (l > best) best = l;
      }
    }
    return best;
  }

  function lumAt(data, width, height, x, y) {
    const px = Math.min(width - 1, Math.max(0, Math.round(x)));
    const py = Math.min(height - 1, Math.max(0, Math.round(y)));
    return lum(data, (py * width + px) * 4);
  }

  // Outline of the diamond with its centre at (cx, cy) and corners r px away (|dx| + |dy| = r)
  function outline(cx, cy, r) {
    const points = [];
    for (let k = 0; k < SAMPLES_PER_SIDE; k++) {
      const t = (k + 0.5) / SAMPLES_PER_SIDE; // 0..1 along one side
      const a = r * t;
      const b = r * (1 - t);
      points.push([cx + a, cy - b], [cx + b, cy + a], [cx - a, cy + b], [cx - b, cy - a]);
    }
    return points;
  }

  function diamondAt(data, width, height, cx, cy, k) {
    const r = DIAMOND.radius * k;
    const ring = outline(cx, cy, r);
    const around = outline(cx, cy, r + DIAMOND.margin * k);
    let bright = 0;
    let ringSum = 0;
    for (const [x, y] of ring) {
      const l = brightest(data, width, height, x, y);
      if (l >= BRIGHT_LUM) bright++;
      ringSum += l;
    }
    if (bright < ring.length * MIN_BRIGHT) return false;
    let aroundSum = 0;
    for (const [x, y] of around) aroundSum += lumAt(data, width, height, x, y);
    return ringSum / ring.length - aroundSum / around.length >= MIN_CONTRAST;
  }

  // 0, 1 or 2 diamonds of the zoom slider found in an RGBA frame
  function diamonds(data, width, height) {
    const k = height / 1080;
    if (height < 360) return 0;
    const cx = DIAMOND.x * k;
    const middle = (height - 1) / 2;
    let found = 0;
    for (const sign of [-1, 1]) {
      const cy = middle + sign * DIAMOND.dy * k;
      let hit = false;
      for (let dy = -SEARCH_PX; dy <= SEARCH_PX && !hit; dy += 0.75) {
        for (let dx = -SEARCH_PX; dx <= SEARCH_PX && !hit; dx += 0.75) {
          hit = diamondAt(data, width, height, cx + dx, cy + dy, k);
        }
      }
      if (hit) found++;
    }
    return found;
  }

  // The map screen is up when both diamonds are there. One alone is not enough: icons of the map itself (pins, waypoints, the
  // floor buttons) have cream outlines too, and shifted copies of real map pictures fooled a single diamond in 2% of the cases
  function detect(data, width, height) {
    return diamonds(data, width, height) >= 2;
  }

  return { detect, diamonds, DIAMOND };
});
