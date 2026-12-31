// "Recently marked": the markers marked one by one (right-click, the spot card, Alt+E) since the app started, newest first,
// per profile. Only in memory: it never touches found.json or the profile files. The overlay lists it under Settings with an
// Undo button per entry. An entry disappears when its marker is no longer found, whoever unmarked it (including an import undo).

const MAX_ENTRIES = 20;

class FoundHistory {
  constructor({ max = MAX_ENTRIES, now = Date.now } = {}) {
    this.max = max;
    this.now = now;
    this.byProfile = new Map();
  }

  entries(profile) {
    let list = this.byProfile.get(profile);
    if (!list) {
      list = [];
      this.byProfile.set(profile, list);
    }
    return list;
  }

  // A marker was just marked: it goes to the top (marked again later = one entry, with the newer time)
  record(profile, id) {
    const n = Number(id);
    if (!Number.isFinite(n)) return;
    const list = this.entries(profile).filter((e) => e.id !== n);
    list.unshift({ id: n, at: this.now() });
    list.length = Math.min(list.length, this.max);
    this.byProfile.set(profile, list);
  }

  forget(profile, id) {
    const n = Number(id);
    const list = this.entries(profile);
    const next = list.filter((e) => e.id !== n);
    if (next.length !== list.length) this.byProfile.set(profile, next);
  }

  // Drops entries whose marker is not found any more; returns the rest (newest first)
  list(profile, isFound) {
    const list = this.entries(profile).filter((e) => isFound(e.id));
    this.byProfile.set(profile, list);
    return list.map((e) => ({ id: e.id, at: e.at }));
  }

  clearProfile(profile) {
    this.byProfile.delete(profile);
  }
}

module.exports = { FoundHistory, MAX_ENTRIES };
