// Is the game world on screen, with its interface? Looks for three fixed pieces of the interface in the top-left corner: the Paimon
// icon and the two round icons beside the minimap (the "eye" and the "ring with a star"). They sit at the same place in every
// world view, whatever is behind them, and none of them shows in menus, the map, the login screen, loading screens, dialogues or
// cutscenes, which is what the hint "Position unknown, open the map" must not sit on top of. Without it the app can only say
// something after a loading screen it recognised; at the first launch it said nothing (see minimap-status.js, worldUi).
// It answers two questions: is the world on screen (the hint "Position unknown" after the game started), and has it positively
// gone (the ring and the hints beside the minimap must not sit on the Paimon menu, a quest list, the big map or a loading screen,
// where the minimap is not there). The tracker asks it of the minimap corner it grabs anyway (all three icons lie inside it) and of
// the whole frame when it reads one; nothing extra is captured.
// Pure pixel logic without Electron: tracker.js asks it for frames it grabs anyway, tools/world-ui-test.js checks it against
// real corner strips of the game (tools/samples/worldui).
//
// Compared are small grey pictures (half the size of a 1280-wide frame, 2x2 pixels averaged), reduced to their edges (minus the
// average of the 3x3 around each pixel, so a bright sky behind the white icons matters little), with a correlation that ignores
// brightness and contrast. Measured on 8 in-world pictures (day, night, cave, forest, with and without the overlay drawn in) and
// a bright-sky screenshot against 24 other pictures (map, profile, login, white screens, dialogue, update notice): worlds 0.70-1.00
// for every piece, the others at most 0.19. Two of the three pieces are enough, so a change to one icon in a game update does
// not blind it. If the game moves or redraws all of them, the detector says "no world" and the hint stays as it was: quiet.
// Frames are 1280 wide for a 16:9 screen; the interface scales with the height of the window and hangs on the left, so
// everything scales with height / 720.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WorldUi = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // x, y, w, h in half-size pixels of a 1280x720 frame; data = w*h grey values, base64
  const PIECES = [
    { name: 'paimon', x: 9, y: 3, w: 24, h: 27,
      data: 'Q0NERkVGS0ZHRkVFRERFREdIRkdHREVHQ0JFREVFR0dNSEZFREVHSFVbRkhIR0ZFQUBCREdFRUaTo610YoXDqctiREVFRkVFQUJCQkRERURjy8rIy6KxycGXQ0NERUVFQUJCQkJCQ0NIZX6cur+ox8LLXkRCQ0FDQkJCQUFCVqLf+fz7x7bIxYueWkRFRUJBQUJCQkOI8f//////o6q/w8zMjk1HRERDQUBAQ4/8///c////q8nCkqPCvpFEQ0RGRkRAZvf///+E9///rrml6fZ3wcpoQUBFQ0NExP////9cb/H+rc/+//+/a72aSj9BQUFU9////9U+P0Kn///////6YEZGQ0RGPj93////9GFETHX7////////oEpKR0ZSPkCl//7e///MX73/////////3klESFVNPVfG+v/E2P//zsP//////////45GU0xESq3N3/3m4MX//97/1/////////iJUUFHksjNyLnd39X/////orH9///////+wkNEQXfOpjO4pt7/////wHDG+f///+7eXkFFQqLOaZ3w8ej/////01T+/////FVISURFR7TQRGTx7PD///n9xEjw////7UhFTE5HQq/MNTCR2////67tp07v////t0lMUFNXQoPQRJfb////7m/wZXT+///zX0xNU1dYP1CWjW3T+eyyfZSf0Pb///qESE9RVllXP0RbZ2NgXl5dWkxn1P//8XxGSk9WV1BsQUFER0NOZGNjV1hWha2dWENITFJYWFh9QD5CUGFsa2lpaEpER0lVRURNT1RYVG9QQ0FHZHFwcG5nTkRFRVJOR0ZKUldaU4FaRkZESE1WVUpBQ0RGRFZGR0hJVFhZVmxb' },
    { name: 'eye', x: 82, y: 5, w: 22, h: 20,
      data: 'TExNTk1KSkpKTUxLSUpMTFBSW2JsckxNTU5PTElJSEtcS0tMTktRUE9VX2hLTE1NTU9ZSkdm3lNNZFpNTU9QT1JZS0tMTFR9VEtuz/+4ZE1OXE9NUU9OTkxMTE1hT2nU/f////vAXVBuTk5OTU5MTUxzTXTz//fPvdf6/+RfWm1LTE1OTExXb1Xr/75gTExKadb/zUxyTUxNTU1MYE6a/JtNSmiEXExRuvx2W2JOTk5MTE1U2JxLToHuyu1pT067vE9nTk1OUUyE7aBLTFHOjkiyqUxKT8LfgU1NTlJRVqzGVUlOvbRe0pZMS2vTmFZNTU1PVE5IvtZVUWTR9r5USmbqnEtPTU9RXFRYS3r92mZSUlBPT3bt9l9ZVE1OUVlfUlFMwv/vnmlabqz4/55JZ01PUE9QXVphWVbL/v///v///bJQYFhKUVBOUlJfVW1YUJHX/P/4zHpOVl5JSU5NT1NSVF9RYWVRUaD9gVBOTFVMSkpOSFFUU1FZW1BXYVhZrlRnWE1RTktOSkpPVFdSUV5UUVFRUVFRUFJPUU9KTkpPUVZVVFBTXlBRUFBRUU9QUVBPUk5KVVE=' },
    { name: 'ring', x: 112, y: 5, w: 19, h: 19,
      data: 'aGlqaWdnZmptcHJvbm1tbGtqa2ppaWloZmZpbW50cG5tbWxraWpubGxqaWhndn95cnRrbG1ta2trcW1sa3Oz7Pz+++Ssb2pra2xra3RwbIXs+NS0q7jb/Nx3aWlqamp2c4Dy6au82ODTs7Pz4G9qamppcXfT86zg/vz3/f3Ss/u0a2pqaWmD/sbZ/uTe5Nzq/8fY8W9qamllpPu2/Onw/cj+5/Lzuf+JampqXbH3w//m/9OF5v7m/rr/mWpqalWr+Mf+6rqCfoHL6//B/5psa2pOi/7K/vL9xYPZ/PP5zv2Eb21rTVnz5ez9/Py9//r+3vHdZXVtbU9Po/7m+v//6f//9ur9iV9qcW1NTVHJ//r+8JX7/vr+rlhZXWxtTk5MUbD7/rB4y/71nFZVVFVbaE5OT09QaZttbnifZlhVUFFTUVtQT0xOT1VPUFFUWVhWVFBTVU5QVVJMTk9YUk9PUFBTU1BUXFRQTw==' },
  ];
  const MIN_SCORE = 0.5;
  const MIN_PIECES = 2;
  // A piece is found within this many half-size pixels (2 px of a 720p frame) of where it should be: rounding, window sizes
  const SEARCH = 3;

  // Each value minus the mean of the 3x3 around it (edges repeated): what is left is the drawing, not the light behind it
  function edges(grid, cols, rows) {
    const out = new Float32Array(grid.length);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        let sum = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = Math.min(rows - 1, Math.max(0, y + dy));
          for (let dx = -1; dx <= 1; dx++) sum += grid[yy * cols + Math.min(cols - 1, Math.max(0, x + dx))];
        }
        out[y * cols + x] = grid[y * cols + x] - sum / 9;
      }
    }
    return out;
  }

  // Decoded on first use, not when the script loads: loading must not need atob/Buffer (tools/renderer-scripts-test.js
  // loads every tracker script in a bare context)
  let decodedPieces = null;
  function decoded() {
    if (!decodedPieces) decodedPieces = PIECES.map(decodePiece);
    return decodedPieces;
  }

  function decodePiece(p) {
    const text = typeof atob === 'function' ? atob(p.data) : Buffer.from(p.data, 'base64').toString('binary');
    const raw = new Float32Array(p.w * p.h);
    for (let i = 0; i < raw.length; i++) raw[i] = text.charCodeAt(i);
    const grey = edges(raw, p.w, p.h);
    let sum = 0;
    for (let i = 0; i < grey.length; i++) sum += grey[i];
    const mean = sum / grey.length;
    let norm = 0;
    for (let i = 0; i < grey.length; i++) {
      grey[i] -= mean;
      norm += grey[i] * grey[i];
    }
    return { ...p, grey, norm: Math.sqrt(norm) };
  }

  // Grey values of the top-left region of the frame, each cell the mean of a (2 * k) x (2 * k) px block; the blocks start
  // (shiftX, shiftY) px in, so a picture that sits one pixel off is also seen at the right phase
  function cells(data, width, height, cols, rows, step, shiftX, shiftY) {
    const out = new Float32Array(cols * rows);
    for (let cy = 0; cy < rows; cy++) {
      const y0 = Math.min(height - 1, Math.round(shiftY + cy * step));
      const y1 = Math.max(y0 + 1, Math.min(height, Math.round(shiftY + (cy + 1) * step)));
      for (let cx = 0; cx < cols; cx++) {
        const x0 = Math.min(width - 1, Math.round(shiftX + cx * step));
        const x1 = Math.max(x0 + 1, Math.min(width, Math.round(shiftX + (cx + 1) * step)));
        let sum = 0;
        for (let y = y0; y < y1; y++) {
          let i = (y * width + x0) * 4;
          for (let x = x0; x < x1; x++, i += 4) sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        }
        out[cy * cols + cx] = sum / ((y1 - y0) * (x1 - x0));
      }
    }
    return out;
  }

  // Best correlation of one piece around its place, -1..1
  function bestScore(piece, grid, cols, rows) {
    let best = -1;
    const n = piece.w * piece.h;
    for (let dy = -SEARCH; dy <= SEARCH; dy++) {
      for (let dx = -SEARCH; dx <= SEARCH; dx++) {
        const x0 = piece.x + dx;
        const y0 = piece.y + dy;
        if (x0 < 0 || y0 < 0 || x0 + piece.w > cols || y0 + piece.h > rows) continue;
        let sum = 0;
        for (let y = 0; y < piece.h; y++) {
          const row = (y0 + y) * cols + x0;
          for (let x = 0; x < piece.w; x++) sum += grid[row + x];
        }
        const mean = sum / n;
        let dot = 0;
        let norm = 0;
        for (let y = 0; y < piece.h; y++) {
          const row = (y0 + y) * cols + x0;
          const trow = y * piece.w;
          for (let x = 0; x < piece.w; x++) {
            const v = grid[row + x] - mean;
            dot += v * piece.grey[trow + x];
            norm += v * v;
          }
        }
        const d = Math.sqrt(norm) * piece.norm;
        if (d > 1e-6 && dot / d > best) best = dot / d;
      }
    }
    return best;
  }

  // The four sampling phases: one pixel (of a 720p frame) in each direction, because the 2x2 averaging cuts the picture at a
  // different place when the interface sits an odd number of pixels off
  function phases(k) {
    return [[0, 0], [k, 0], [0, k], [k, k]];
  }

  // Correlation of each piece, in the order of PIECES (a frame too small for the pieces gives -1). data is the whole frame, or
  // just its top-left part (the minimap corner the tracker grabs anyway): then scaleHeight is the height of the whole frame
  // the part was cut from, and width x height the size of the part
  function scores(data, width, height, scaleHeight = height) {
    const pieces = decoded();
    const k = scaleHeight / 720;
    const step = 2 * k;
    if (!(step > 0) || width < 160 * k || height < 40) return pieces.map(() => -1);
    const cols = Math.ceil(Math.max(...pieces.map((p) => p.x + p.w + SEARCH)));
    const rows = Math.ceil(Math.max(...pieces.map((p) => p.y + p.h + SEARCH)));
    const best = pieces.map(() => -1);
    for (const [sx, sy] of phases(k)) {
      const grid = edges(cells(data, width, height, cols, rows, step, sx, sy), cols, rows);
      pieces.forEach((p, i) => {
        const v = bestScore(p, grid, cols, rows);
        if (v > best[i]) best[i] = v;
      });
    }
    return best;
  }

  // data: RGBA → true when the interface of the game world is on screen. The same verdict as scores() gives, but it stops at the
  // first sampling phase that has enough pieces: in the world that is mostly the first one, a quarter of the work
  function detect(data, width, height, scaleHeight = height) {
    const pieces = decoded();
    const k = scaleHeight / 720;
    const step = 2 * k;
    if (!(step > 0) || width < 160 * k || height < 40) return false;
    const cols = Math.ceil(Math.max(...pieces.map((p) => p.x + p.w + SEARCH)));
    const rows = Math.ceil(Math.max(...pieces.map((p) => p.y + p.h + SEARCH)));
    const best = pieces.map(() => -1);
    for (const [sx, sy] of phases(k)) {
      const grid = edges(cells(data, width, height, cols, rows, step, sx, sy), cols, rows);
      pieces.forEach((p, i) => {
        const v = bestScore(p, grid, cols, rows);
        if (v > best[i]) best[i] = v;
      });
      if (best.filter((v) => v >= MIN_SCORE).length >= MIN_PIECES) return true;
    }
    return false;
  }

  // What the detector has said over time. Three questions for the tracker: has the world just been on screen (`present`: the
  // hint "Position unknown" may come up), has it positively gone (`gone`: a menu, the map or a loading screen covers it, so the
  // ring and the hints beside the minimap must not be drawn), and neither (after the map was closed or a loading screen ended,
  // while the interface fades back in). `gone` needs proof and stays false until the interface was seen once this session, so a
  // game whose icons the detector cannot find (another version, another layout) keeps showing the hints as before.
  // A hit counts after two in a row (one odd frame says nothing), a miss run is not broken by a single hit either.
  const SEEN_HOLD_MS = 1500; // `present` this long after the last sure sighting
  const GONE_AFTER_MS = 300; // misses this long (and at least 2) make `gone`
  const GRACE_MS = 1500; // after `grace()`: no claim that it is gone: the interface of a world that just came back takes a moment
  class Watch {
    constructor() {
      this.reset();
    }

    reset() {
      this.streak = 0;
      this.seenAt = -Infinity;
      this.everSeen = false;
      this.missSince = null;
      this.misses = 0;
      this.graceUntil = -Infinity;
    }

    // A loading screen starts: what was seen no longer holds. (That the interface was seen in this session stays)
    forget() {
      this.streak = 0;
      this.seenAt = -Infinity;
      this.missSince = null;
      this.misses = 0;
      this.graceUntil = -Infinity;
    }

    // The world is known to be coming back (big map closed, loading screen ended): forget what the last frames said, and don't
    // call it gone until it had time to fade in
    grace(now) {
      this.streak = 0;
      this.missSince = null;
      this.misses = 0;
      this.graceUntil = now + GRACE_MS;
    }

    // hit: the detector found the interface in this frame
    sample(hit, now) {
      if (hit) {
        if (++this.streak >= 2) {
          this.seenAt = now;
          this.everSeen = true;
          this.missSince = null;
          this.misses = 0;
        }
        return;
      }
      this.streak = 0;
      if (now < this.graceUntil) return;
      this.missSince ??= now;
      this.misses++;
    }

    present(now) {
      return now - this.seenAt < SEEN_HOLD_MS;
    }

    gone(now) {
      return this.everSeen && this.missSince !== null && this.misses >= 2 && now - this.missSince >= GONE_AFTER_MS;
    }
  }

  return { detect, scores, Watch, MIN_SCORE, MIN_PIECES, SEEN_HOLD_MS, GONE_AFTER_MS, GRACE_MS };
});
