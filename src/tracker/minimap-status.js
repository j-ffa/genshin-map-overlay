// What the minimap markers are waiting for, as one word for the overlay to turn into a hint next to the minimap.
// Pure logic without Electron: tracker.js tells it each loop what the minimap tracker is doing, tools/minimap-status-test.js
// checks it with made-up timelines.
//
// kind:
// - 'locating'  the minimap tracker is working on a position (after the map was closed, after a teleport): "determining position"
// - 'lost'      it has been searching for a while without finding the player: open the map and close it again
// - 'needs-map' it has no starting point at all (after a loading screen without a known waypoint, or a teleport arrival
//               that did not check out): the markers cannot show until the big map was opened once
// null          nothing to say (markers are showing, the big map is open, loading screen, minimap switched off)
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MinimapStatus = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // Not tracking for less than this says nothing: the map just closed, or one weak frame
  const SHOW_DELAY_MS = 400;
  // Searching this long without a position: stop saying "determining", ask for the map. Real starts after closing the map
  // took 1.3-2.2 s to show markers in shay's logs
  const LOST_AFTER_MS = 5000;
  // The advice stays up this long, then goes away until the next loading screen or loss. The overlay sits on top of every
  // window, so it must not nag when the player is in a menu or in another program
  const ADVICE_MS = 30000;

  class MinimapStatus {
    constructor() {
      this.reset();
    }

    reset() {
      this.prevLoading = false;
      this.prevSearching = false;
      this.notOkSince = null;
      this.lostSince = null;
      this.adviceUntil = 0;
    }

    // o = {
    //   now (ms), enabled (minimap switched on), mapOpen (big map recognised), loading (loading screen),
    //   tracking (markers are showing), searching (the minimap tracker runs or has a starting point waiting),
    //   area (name of the non-Teyvat map, or null)
    // } → { kind, area } or null
    update(o) {
      const { now } = o;
      const loadingEnded = this.prevLoading && !o.loading;
      const searchEnded = this.prevSearching && !o.searching;
      this.prevLoading = o.loading;
      this.prevSearching = o.searching;

      if (!o.enabled) {
        this.reset();
        return null;
      }
      // A loading screen ended without a starting point, or the minimap tracker was stopped by the arrival check: nothing will
      // show until the big map is opened
      if ((loadingEnded || searchEnded) && !o.searching && !o.loading) this.adviceUntil = now + ADVICE_MS;

      if (o.tracking) {
        this.notOkSince = null;
        this.lostSince = null;
        this.adviceUntil = 0;
        return null;
      }
      if (o.loading || o.mapOpen) {
        // Nothing to see through a loading screen or the big map; the waiting time starts when they are gone
        this.notOkSince = null;
        this.lostSince = null;
        return null;
      }

      if (o.searching) {
        this.adviceUntil = 0;
        this.notOkSince ??= now;
        const waited = now - this.notOkSince;
        if (waited < SHOW_DELAY_MS) return null;
        if (waited >= LOST_AFTER_MS) {
          this.lostSince ??= now;
          return now - this.lostSince < ADVICE_MS ? { kind: 'lost', area: null } : null;
        }
        return { kind: 'locating', area: o.area || null };
      }
      this.notOkSince = null;
      this.lostSince = null;
      return now < this.adviceUntil ? { kind: 'needs-map', area: null } : null;
    }
  }

  return { MinimapStatus, SHOW_DELAY_MS, LOST_AFTER_MS, ADVICE_MS };
});
