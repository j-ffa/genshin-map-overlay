// Merkt sich, ob Genshin lief und seit wann es weg ist, und sagt, was das Overlay dann tun soll.
// Reine Logik ohne Electron und ohne Prozessabfrage (main.js liefert „läuft“ / „läuft nicht“ / „unbekannt“).
//
// Gefragt wird nur, wenn das Spiel vorher gesehen wurde: wer das Overlay ohne Spiel startet (z. B. mit Windows),
// bekommt keine Abfrage. Eine Pause kurz nach dem Ende (Absturz, Neustart über den Launcher) zählt noch nicht.
const PROMPT_AFTER_MS = 10 * 1000;
// Wer „beenden“ gemerkt hat, soll nicht mitten im Neustart nach einem Absturz ohne Overlay dastehen
const QUIT_AFTER_MS = 60 * 1000;

const MODES = ['ask', 'tray', 'quit'];

class GameWatch {
  constructor({ promptAfterMs = PROMPT_AFTER_MS, quitAfterMs = QUIT_AFTER_MS } = {}) {
    this.promptAfterMs = promptAfterMs;
    this.quitAfterMs = quitAfterMs;
    this.reset();
  }

  reset() {
    // Spiel lief, seit das Overlay läuft (oder war schon da)
    this.seen = false;
    this.goneSince = null;
    // Abfrage ist gerade offen
    this.prompting = false;
  }

  // running: true / false, null = nicht feststellbar (Abfrage fehlgeschlagen).
  // mode: 'ask' | 'tray' | 'quit' (Einstellung onGameClose).
  // Ergebnis: null (nichts tun) | 'prompt' (Abfrage zeigen) | 'dismiss' (Abfrage schließen) | 'quit' (beenden)
  update(running, now, mode) {
    if (mode === 'tray') {
      // „Im Tray lassen“ gemerkt: nichts beobachten, eine offene Abfrage verschwindet
      const wasPrompting = this.prompting;
      this.reset();
      return wasPrompting ? 'dismiss' : null;
    }
    if (running === null) return null;
    if (running) {
      const wasPrompting = this.prompting;
      this.seen = true;
      this.goneSince = null;
      this.prompting = false;
      return wasPrompting ? 'dismiss' : null;
    }
    if (!this.seen) return null;
    if (this.goneSince === null) this.goneSince = now;
    const gone = now - this.goneSince;
    if (mode === 'quit') {
      if (this.prompting) {
        // Einstellung wurde bei offener Abfrage auf „beenden“ gestellt
        this.prompting = false;
        return 'dismiss';
      }
      return gone >= this.quitAfterMs ? 'quit' : null;
    }
    if (!this.prompting && gone >= this.promptAfterMs) {
      this.prompting = true;
      return 'prompt';
    }
    return null;
  }

  // Abfrage beantwortet oder weggeklickt: erst beim nächsten Spielstart wieder fragen
  answered() {
    this.reset();
  }
}

module.exports = { GameWatch, MODES, PROMPT_AFTER_MS, QUIT_AFTER_MS };
