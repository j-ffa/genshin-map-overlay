"""The live scan of the game window, one step at a time.

`LiveScan.step()` grabs one picture, reads it when it is worth reading, and keeps track of what the player should be
told. The console loop (`cli.run_live`) and the status window (`window.py`) both drive it; each step also leaves a
`Status` in `LiveScan.status` that the window draws.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from pathlib import Path

from . import __version__
from .capture import aspect_warning
from .console import _missing, _report, _save_crops, _verbose, finish, log
from .exportfile import save
from .scanlog import ScanLog
from .session import Session, missing_report
from .status import Status, build_status
from .watch import Gate, process

STALL_AFTER = 20.0  # seconds without a new row on an unfinished list before the missing report is offered
STALL_EVERY = 45.0  # ... and at most this often
JUMP_SHOWN = 8.0  # seconds a "scrolled too far" warning stays on the status window
AUTOSAVE_EVERY = 5.0


@dataclass
class Options:
    out: Path
    fresh: bool = False
    verbose: bool = False
    save_crops: Path | None = None
    log_path: Path | None = None


class LiveScan:
    def __init__(self, opts: Options, engine, book, session: Session, source, say=log):
        self.opts, self.engine, self.book, self.session, self.source = opts, engine, book, session, source
        self.say = say  # where the console lines go: the console, or nowhere when a window shows it all
        self.scanlog = ScanLog(opts.log_path)
        self.scanlog.note(f"quest-scanner {__version__} started")
        self.gate = Gate()
        now = time.monotonic()
        self.last_new_row = self.last_report = self.last_save = now
        self.frames_at_report = 0
        self.warned_aspect = self.warned_black = False
        self.waiting_noted = False
        self.n = 0
        self.report_now = False
        self.phase = "starting"  # starting | no-game | no-list | list
        self.problem = ""  # a standing problem with the picture (black, not 16:9)
        self.last_jump = -1e9
        self.stalled = False
        self.completions = 0  # lists completed so far, for a sound
        self.finished = False
        self.result: list[str] = []
        self.status: Status = build_status(self)

    # ---- one step ----------------------------------------------------------------------------------------
    def step(self) -> None:
        frame = self.source.grab()
        if frame is None:
            if not self.waiting_noted:
                self.say("Genshin Impact window not found (closed or minimised?). Waiting ...")
                self.waiting_noted = True
            self.phase = "no-game"
            self._publish()
            time.sleep(1.0)
            return
        if self.waiting_noted:
            self.say(f"Game window found ({frame.shape[1]}x{frame.shape[0]}).")
            self.waiting_noted = False
        if not self.warned_aspect:
            msg = aspect_warning(frame.shape[1], frame.shape[0])
            if msg:
                self.say("Warning: " + msg)
                self.problem = msg
            self.warned_aspect = True
        if not self.warned_black and frame.mean() < 2.0:
            msg = ("The captured picture is black. Set the game to windowed or borderless "
                   "(exclusive fullscreen cannot be captured).")
            self.say("Warning: " + msg)
            self.problem = msg
            self.warned_black = True
        elif self.warned_black and frame.mean() >= 2.0:
            self.problem = ""
        if self.gate.should_read(frame):
            self._read(frame)
        reason = self.gate.last_reason
        if reason == "not the list screen":
            self.phase = "no-list"
        elif reason != "cooling down":
            self.phase = "list"
        self._stall_report()
        now = time.monotonic()
        if self.session.dirty and now - self.last_save > AUTOSAVE_EVERY:
            save(self.session, self.opts.out, merge=not self.opts.fresh)
            self.session.dirty = False
            self.last_save = time.monotonic()
        self._publish()

    def _read(self, frame) -> None:
        t0 = time.monotonic()
        fr = process(frame, self.engine, self.book, self.gate)
        if self.opts.verbose:
            self.say(f"  read in {time.monotonic() - t0:.1f}s, list={fr.is_list}, rows={len(fr.rows)}")
        events = self.session.add(fr) if fr.is_list else []
        self.scanlog.frame(fr, "", events)
        if not fr.is_list:
            return
        self.n += 1
        if self.opts.verbose:
            _verbose(fr)
        if self.opts.save_crops and self.n <= 200:
            _save_crops(frame, self.opts.save_crops, self.n)
        _report(events)
        now = time.monotonic()
        if any(e.kind == "row" for e in events):
            self.last_new_row = now
        if any(e.kind == "jump" for e in events):
            self.last_jump = now
        self.completions += sum(1 for e in events if e.kind == "complete")

    def _stall_report(self) -> None:
        """Stuck for a while on an unfinished list: say what is missing, once in a while."""
        now = time.monotonic()
        session = self.session
        cur = session.lists.get(session.last_key) if session.last_key else None
        asked = self.report_now
        self.stalled = bool(cur is not None and not cur.complete and now - self.last_new_row > STALL_AFTER)
        if cur is not None and not cur.complete and (
                asked or (self.stalled and now - self.last_report > STALL_EVERY and cur.frames > self.frames_at_report)):
            self.report_now = False
            self.last_report, self.frames_at_report = now, cur.frames
            if not asked:
                self.say("\n  Progress has stalled. What is missing:")
            if not _missing(session, self.book, say=self.say) and asked:
                self.say("  Nothing to report yet for this list.")
            self.scanlog.note("missing report: " + " | ".join(missing_report(cur, self.book)))
        elif asked:
            self.report_now = False
            self.say("  This list is complete." if cur is not None else "  No list has been read yet.")

    def _publish(self) -> None:
        self.status = build_status(self)

    # ---- the end -----------------------------------------------------------------------------------------
    def request_report(self) -> None:
        self.report_now = True

    def close(self) -> int:
        """Stop, write the file, say what was saved. Returns the exit code."""
        try:
            self.source.close()
        except Exception:
            pass
        self.scanlog.close()
        lines: list[str] = []

        def say(line: str) -> None:
            lines.append(line.strip("\n"))
            self.say(line)

        code = finish(self.session, self.opts.out, self.opts.fresh, self.book, say)
        self.result = [ln for ln in lines if ln.strip()]
        self.finished = True
        self._publish()
        return code
