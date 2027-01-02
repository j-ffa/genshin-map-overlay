// What the minimap markers are waiting for, as one word for the overlay to turn into a hint next to the minimap.
// Pure logic without Electron: tracker.js tells it each loop what the minimap tracker is doing, tools/minimap-status-test.js
// checks it with made-up timelines.
//
// kind:
// - 'locating'  the minimap tracker is working on a position (after the map was closed, after a teleport): "determining position".
//               `quiet`: the first moment after the map was closed or a loading screen ended, before the words come (the overlay
//               draws only a faint ring around the minimap, so there is never a moment with nothing at all to show)
// - 'lost'      it has been searching for a while without finding the player: open the map and close it again
// - 'needs-map' it has no starting point at all (after a loading screen without a known waypoint, a teleport arrival
//               that did not check out, or the first start of the game: the world is on screen and nothing has been found):
//               the markers cannot show until the big map was opened once
// - 'map-unrecognised' the big map is open but the app cannot read it, so it cannot give the minimap a starting point:
//               change the zoom or move the map (`long`: it has been that way for a while)
// null          nothing to say (markers are showing, the big map is open and read, loading screen, minimap switched off, or the
//               interface of the game world is gone: a menu or a dialogue covers the place of the minimap)
//
// The hints stay until the situation changes: markers show, a loading screen starts, the map gets read. A timeout would take
// the advice away while the player still needs it (Fortress of Meropide: markers never came, the hint went after 30 s).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MinimapStatus = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // Not tracking for less than this says nothing: the map just closed, or one weak frame
  const SHOW_DELAY_MS = 400;
  // Searching this long without a position: stop saying "determining", ask for the map. Real starts after closing the map
  // took 1.3-2.2 s to show markers in shay's logs
  const LOST_AFTER_MS = 5000;
  // A map that has been open this long without being read gets the hint. Reading it takes 0.5-2 s in shay's logs, plus the
  // game's opening animation
  const UNRECOGNISED_AFTER_MS = 3000;
  // After this long the hint adds that the spot may simply not be supported
  const UNRECOGNISED_LONG_MS = 20000;
  // The interface of the game world has been on screen this long with nothing found (first start of the game, no loading
  // screen to start from): "open the map". Short enough not to wait, long enough not to flash while the world is still loading in
  const WORLD_UI_AFTER_MS = 2000;

  class MinimapStatus {
    constructor() {
      this.reset();
    }

    reset() {
      this.prevLoading = false;
      this.prevSearching = false;
      this.prevMapOpen = false;
      this.settling = false;
      this.notOkSince = null;
      this.mapUiSince = null;
      this.worldUiSince = null;
      this.needsMap = false;
    }

    // o = {
    //   now (ms), enabled (minimap switched on), mapOpen (big map read, or it was a moment ago), mapUi (the big map is on
    //   screen, read or not), worldUi (the interface of the game world is on screen, see world-ui.js), worldGone (it is
    //   positively not on screen: a menu, a dialogue or the map covers the minimap), loading (loading screen), tracking (markers
    //   are showing),
    //   searching (the minimap tracker runs or has a starting point waiting), area (name of the non-Teyvat map, or null)
    // } → { kind, area, long?, quiet? } or null
    update(o) {
      const { now } = o;
      const loadingEnded = this.prevLoading && !o.loading;
      const searchEnded = this.prevSearching && !o.searching;
      const mapClosed = this.prevMapOpen && !o.mapOpen;
      this.prevLoading = o.loading;
      this.prevSearching = o.searching;
      this.prevMapOpen = o.mapOpen;

      if (!o.enabled) {
        this.reset();
        return null;
      }
      // How long the interface of the game world has been on screen without a break
      if (o.worldUi) this.worldUiSince ??= now;
      else this.worldUiSince = null;
      // A loading screen ended without a starting point, or the minimap tracker was stopped by the arrival check: nothing will
      // show until the big map is opened
      if ((loadingEnded || searchEnded) && !o.searching && !o.loading) this.needsMap = true;

      if (o.tracking) {
        this.notOkSince = null;
        this.mapUiSince = null;
        this.needsMap = false;
        this.settling = false;
        return null;
      }
      if (o.loading || o.mapOpen) {
        // Nothing to see through a loading screen or a big map that is being read; the waiting time starts when they are gone
        this.notOkSince = null;
        this.mapUiSince = null;
        this.settling = false;
        return null;
      }
      if (o.mapUi) {
        // The map is on screen but the app cannot read it
        this.notOkSince = null;
        this.mapUiSince ??= now;
        this.settling = false;
        const waited = now - this.mapUiSince;
        return waited < UNRECOGNISED_AFTER_MS ? null : { kind: 'map-unrecognised', area: null, long: waited >= UNRECOGNISED_LONG_MS };
      }
      this.mapUiSince = null;
      if (o.worldGone) {
        // No minimap to point at: a menu, a dialogue, the map that is opening. Neither the ring nor the words belong there (the
        // Paimon menu, the quest lists and the map that is about to be read used to carry them). What is waiting stays, but the
        // waiting time starts again when the interface is back
        this.notOkSince = null;
        this.settling = false;
        return null;
      }

      if (o.searching) {
        this.needsMap = false;
        this.notOkSince ??= now;
        // The map has just been closed (or the loading screen has just ended) with a starting point waiting: the ring starts
        // now. A weak frame while walking is no such moment and stays silent
        if (mapClosed || loadingEnded) this.settling = true;
        const waited = now - this.notOkSince;
        if (waited < SHOW_DELAY_MS) return this.settling ? { kind: 'locating', area: o.area || null, quiet: true } : null;
        return waited >= LOST_AFTER_MS ? { kind: 'lost', area: null } : { kind: 'locating', area: o.area || null };
      }
      this.settling = false;
      this.notOkSince = null;
      if (this.needsMap) return { kind: 'needs-map', area: null };
      // No loading screen was seen (the game was started, or the app was), but the world is on screen and nothing is being
      // worked on: the same advice. It goes with the interface (menus, dialogues, the map), and comes back with it
      return this.worldUiSince !== null && now - this.worldUiSince >= WORLD_UI_AFTER_MS ? { kind: 'needs-map', area: null } : null;
    }
  }

  return { MinimapStatus, SHOW_DELAY_MS, LOST_AFTER_MS, UNRECOGNISED_AFTER_MS, UNRECOGNISED_LONG_MS, WORLD_UI_AFTER_MS };
});
