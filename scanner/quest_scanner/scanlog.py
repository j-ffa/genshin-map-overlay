"""A plain-text log of what the scanner read, written next to the output file.

For finding out why a row was missed. Quest names, statuses and numbers only: no pixels, no UID (the text
recognition never looks at that part of the screen).
"""

from __future__ import annotations

import time
from pathlib import Path

from .reader import FrameRead
from .session import Event

CAP_BYTES = 3_000_000


class ScanLog:
    def __init__(self, path: Path | None):
        self.path = path
        self.t0 = time.monotonic()
        self.written = 0
        self.n = 0
        self._f = None
        if path is not None:
            try:
                path.parent.mkdir(parents=True, exist_ok=True)
                self._f = open(path, "w", encoding="utf-8", newline="\n")
            except OSError:
                self._f = None

    def line(self, text: str) -> None:
        if self._f is None or self.written > CAP_BYTES:
            return
        data = f"{text}\n"
        self._f.write(data)
        self.written += len(data)
        if self.written > CAP_BYTES:
            self._f.write("... log full, further frames are not written ...\n")

    def note(self, text: str) -> None:
        self.line(f"[{time.monotonic() - self.t0:7.1f}s] {text}")
        self.flush()

    def flush(self) -> None:
        """Written to disk at once: the file may be copied while the scanner is still running."""
        if self._f is not None:
            try:
                self._f.flush()
            except OSError:
                pass

    def frame(self, fr: FrameRead, source: str = "", events: list[Event] | None = None) -> None:
        self.n += 1
        if not fr.is_list or fr.header is None:
            self.note(f"#{self.n} {source} not a list ({len(fr.boxes)} text boxes)")
            return
        h = fr.header
        self.note(f"#{self.n} {source} list {h.region_text!r} / {h.category!r} {h.done}/{h.total}: "
                  f"{len(fr.rows)} rows, {fr.skipped} cut-off, {len(fr.gaps)} unreadable [{h.region} {h.layout}] "
                  f"title read as {h.crumb!r}")
        for r in fr.rows:
            tag = "" if r.matched else "  (unknown title)"
            self.line(f"    y={r.y:.3f} {r.state:12s} {r.name!r} <- {r.raw!r} ratio {r.ratio:.2f} "
                      f"title score {r.title_score:.2f}, status {r.status_text!r}{tag}")
        for g in fr.gaps:
            a, b = fr.rows[g.above], fr.rows[g.below]
            self.line(f"    UNREADABLE: {g.hidden} card(s) between {a.name!r} and {b.name!r}; text boxes there:")
            for bx in fr.boxes:
                if a.y + 0.07 < bx.yc < b.y - 0.03:
                    self.line(f"      x {bx.x0:.3f}-{bx.x1:.3f} y {bx.y0:.3f}-{bx.y1:.3f} score {bx.score:.2f} {bx.text!r}")
        for e in events or []:
            if e.kind in ("list-started", "complete", "jump"):
                self.note(e.text)
        self.flush()

    def close(self) -> None:
        if self._f is not None:
            self._f.close()
            self._f = None
