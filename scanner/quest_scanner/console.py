"""Printing for the console: what was read, what is missing, what was saved."""

from __future__ import annotations

from pathlib import Path

import cv2

from .exportfile import save
from .reader import CRUMB_CROP, PANEL_CROP
from .session import Session, missing_report


def log(msg: str) -> None:
    print(msg, flush=True)


def _save_crops(frame, folder: Path, n: int) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    h, w = frame.shape[:2]
    for name, (x0, y0, x1, y1) in (("panel", PANEL_CROP), ("crumb", CRUMB_CROP)):
        crop = frame[int(y0 * h):int(y1 * h), int(x0 * w):int(x1 * w)]
        ok, buf = cv2.imencode(".png", crop)
        if ok:
            (folder / f"{n:04d}-{name}.png").write_bytes(buf.tobytes())


def _report(events) -> None:
    for ev in events:
        if ev.kind == "list-started":
            log(f"\nFound the list: {ev.text}")
        elif ev.kind == "row":
            log("    " + ev.text)
        elif ev.kind == "jump":
            log("  ! " + ev.text)
        else:
            log("  " + ev.text)


def _missing(session: Session, book, key=None, say=log) -> bool:
    """Say what is still missing from the list (default: the one last read). True if anything was said."""
    lst = session.lists.get(key or session.last_key)
    if lst is None:
        return False
    lines = missing_report(lst, book)
    for line in lines:
        say("  " + line)
    return bool(lines)


def _verbose(fr) -> None:
    for r in fr.rows:
        tag = "" if r.matched else "  (not on the list of known names)"
        log(f"    {r.state:13s} {r.name!r}  [{r.raw!r} {r.ratio:.2f}; status {r.status_text!r}]{tag}")
    if fr.skipped:
        log(f"    ({fr.skipped} cut-off row(s) left for the next scroll)")


def finish(session: Session, out: Path, fresh: bool, book=None, say=log) -> int:
    """Write the file and say what was saved. `say` takes one line at a time (the console prints it)."""
    if not session.anything():
        say("\nNo quests were read, nothing saved.")
        return 1
    doc = save(session, out, merge=not fresh)
    done = sum(1 for q in doc["quests"] if q["status"] == "done")
    say(f"\nSaved {len(doc['quests'])} quests ({done} done) to {out.resolve()}")
    incomplete = [(k, l) for k, l in session.lists.items() if not l.complete]
    for k, l in incomplete:
        say(f"  Not finished: {l.region_text or l.region} / {l.category} ({len(l.believed_rows())} rows read). "
            f"The rows that were read are saved; run again and scroll through the rest to finish it.")
        _missing(session, book, k, say)
    return 0
