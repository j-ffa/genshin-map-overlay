// TEST BUILD ONLY (branch test/hud-sampler, never for main or a release).
// Decides WHEN to save a small picture of the game's top-left corner, so the corner of the game (minimap ring, Paimon icon,
// login and loading screens, menus) can be looked at later and a "the game world is on screen" detector can be tried on real pictures.
// Pure logic without Electron: tools/hud-sample-test.js checks it with made-up timelines.
//
// Flow, asked on every frame the tracker reads: step(now) says 'ask' (ask the main process whether the game is the window in
// front) or 'take' (cut the corner out of THIS frame and send it). The main process checks again before it writes the file, so a
// picture is only kept when the game was in front before and after it was taken.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HudSample = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const MAX_PER_SESSION = 40;
  // the first 20 pictures come fast (start-up, login, loading, first minutes in the world), then one a minute
  const FAST_COUNT = 20;
  const FAST_MS = 15000;
  const SLOW_MS = 60000;
  // the game is not in front: ask again soon
  const RETRY_MS = 10000;
  // an answer that never came, or a 'yes' that found no frame
  const ASK_TIMEOUT_MS = 5000;
  const ARMED_MS = 3000;

  class Schedule {
    constructor() {
      this.count = 0;
      this.nextAt = 0;
      this.state = 'idle';
      this.since = 0;
    }

    step(now) {
      if (this.count >= MAX_PER_SESSION) return null;
      if (this.state === 'asking' && now - this.since > ASK_TIMEOUT_MS) this.fail(now);
      if (this.state === 'armed') {
        if (now - this.since > ARMED_MS) {
          this.fail(now);
          return null;
        }
        return 'take';
      }
      if (this.state === 'idle' && now >= this.nextAt) {
        this.state = 'asking';
        this.since = now;
        return 'ask';
      }
      return null;
    }

    // the answer of the main process: is the game the window in front?
    answered(ok, now) {
      if (this.state !== 'asking') return;
      if (!ok) {
        this.fail(now);
        return;
      }
      this.state = 'armed';
      this.since = now;
    }

    // the picture of this frame was cut out and sent
    taken(now) {
      this.count++;
      this.state = 'idle';
      this.nextAt = now + (this.count < FAST_COUNT ? FAST_MS : SLOW_MS);
    }

    fail(now) {
      this.state = 'idle';
      this.nextAt = now + RETRY_MS;
    }
  }

  // Top-left corner of a frame: a quarter of the width, a third of the height (1280x720 → 320x240, which is 480x360 at 1080p:
  // the minimap circle, the Paimon icon and the icons beside it). Returns { data, width, height } or null for a frame that is too small
  function cropCorner(frame) {
    const width = Math.round(frame.width * 0.25);
    const height = Math.round(frame.height / 3);
    if (width < 16 || height < 16 || width > frame.width || height > frame.height) return null;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      const from = y * frame.width * 4;
      data.set(frame.data.subarray(from, from + width * 4), y * width * 4);
    }
    return { data, width, height };
  }

  return { Schedule, cropCorner, MAX_PER_SESSION, FAST_COUNT, FAST_MS, SLOW_MS, RETRY_MS, ASK_TIMEOUT_MS, ARMED_MS };
});
