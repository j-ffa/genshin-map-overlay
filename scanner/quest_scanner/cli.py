"""Command line: live scan of the game window, or a folder of screenshots."""

from __future__ import annotations

import argparse
import sys
import threading
import time
from pathlib import Path

import cv2

from . import __version__
from .capture import ScreenSource, aspect_warning, folder_frames
from .exportfile import save
from .names import NameBook
from .reader import CRUMB_CROP, PANEL_CROP
from .session import Session
from .watch import Gate, process

DEFAULT_NAME = "genshin-quests.json"

INTRO = """Quest scanner {version}
Reads the finished quests from the in-game reputation quest lists and writes {out}
for the Genshin Map Overlay's "Import quests" step.

It only looks at the picture of the game window (screen capture + text recognition). It does not touch the game's
files, memory or network traffic, and it presses no keys and moves no mouse.

How to use it:
  1. Keep the game in English, 16:9, windowed or borderless (not exclusive fullscreen).
  2. In game, open a region's reputation list (the screen headed "N/M Completion Progress").
  3. Scroll through it slowly with the mouse wheel until this window says the list is complete.
  4. Repeat for the other regions you want, then press Enter here to save and quit.
"""


def default_out() -> Path:
    base = Path(sys.executable).parent if getattr(sys, "frozen", False) else Path.cwd()
    return base / DEFAULT_NAME


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(prog="quest-scanner", description=__doc__)
    p.add_argument("--out", type=Path, default=None, help=f"file to write (default: {DEFAULT_NAME} next to the program)")
    p.add_argument("--fresh", action="store_true", help="ignore an existing output file instead of adding to it")
    p.add_argument("--images", type=Path, help="read screenshots from this folder instead of watching the game")
    p.add_argument("--screen", action="store_true", help="capture the whole primary monitor instead of the game window")
    p.add_argument("--interval", type=float, default=0.4, help="seconds between captures (default 0.4)")
    p.add_argument("--verbose", "-v", action="store_true", help="print every row read from every frame")
    p.add_argument("--save-crops", type=Path, metavar="DIR",
                   help="also save the list crops that were read (no UID in them), for bug reports")
    p.add_argument("--version", action="version", version=f"quest-scanner {__version__}")
    return p.parse_args(argv)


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


def _report(events, verbose_rows=None) -> None:
    for ev in events:
        if ev.kind == "list-started":
            log(f"\nFound the list: {ev.text}")
        else:
            log("  " + ev.text)


def _verbose(fr) -> None:
    for r in fr.rows:
        tag = "" if r.matched else "  (not on the list of known names)"
        log(f"    {r.state:13s} {r.name!r}  [{r.raw!r} {r.ratio:.2f}; status {r.status_text!r}]{tag}")
    if fr.skipped:
        log(f"    ({fr.skipped} cut-off row(s) left for the next scroll)")


def run_folder(args, out: Path, engine, book, session: Session) -> int:
    if not args.images.is_dir():
        log(f"Not a folder: {args.images}")
        return 2
    n = 0
    for name, frame in folder_frames(args.images):
        n += 1
        fr = process(frame, engine, book)
        log(f"{name}: " + ("list screen" if fr.is_list else "no reputation list found"))
        if fr.is_list:
            if args.verbose:
                _verbose(fr)
            _report(session.add(fr))
            if args.save_crops:
                _save_crops(frame, args.save_crops, n)
    if n == 0:
        log(f"No images found in {args.images}")
        return 1
    return finish(session, out, args.fresh)


def finish(session: Session, out: Path, fresh: bool) -> int:
    if not session.anything():
        log("\nNo quests were read, nothing saved.")
        return 1
    doc = save(session, out, merge=not fresh)
    done = sum(1 for q in doc["quests"] if q["status"] == "done")
    log(f"\nSaved {len(doc['quests'])} quests ({done} done) to {out.resolve()}")
    incomplete = [l for l in session.lists.values() if not l.complete]
    for l in incomplete:
        log(f"  Not finished: {l.region_text or l.region} / {l.category} ({len(l.believed_rows())} rows read). "
            f"The rows that were read are saved; run again and scroll through the rest to finish it.")
    return 0


def run_live(args, out: Path, engine, book, session: Session) -> int:
    log(INTRO.format(version=__version__, out=out.name))
    try:
        source = ScreenSource(whole_screen=args.screen)
    except Exception as exc:  # screen capture library missing or no display
        log(f"Cannot capture the screen: {exc}")
        return 2
    stop = threading.Event()

    def wait_for_enter():
        try:
            input()
        except (EOFError, OSError):  # no console attached: only Ctrl+C ends the run
            return
        stop.set()

    threading.Thread(target=wait_for_enter, daemon=True).start()
    gate = Gate()
    warned_aspect = warned_black = False
    waiting_noted = False
    last_save = time.monotonic()
    n = 0
    log("Waiting for the game ... (press Enter to save and quit)")
    try:
        while not stop.is_set():
            frame = source.grab()
            if frame is None:
                if not waiting_noted:
                    log("Genshin Impact window not found (closed or minimised?). Waiting ...")
                    waiting_noted = True
                time.sleep(1.0)
                continue
            if waiting_noted:
                log(f"Game window found ({frame.shape[1]}x{frame.shape[0]}).")
                waiting_noted = False
            if not warned_aspect:
                msg = aspect_warning(frame.shape[1], frame.shape[0])
                if msg:
                    log("Warning: " + msg)
                warned_aspect = True
            if not warned_black and frame.mean() < 2.0:
                log("Warning: the captured picture is black. Set the game to windowed or borderless "
                    "(exclusive fullscreen cannot be captured).")
                warned_black = True
            if gate.should_read(frame):
                t0 = time.monotonic()
                fr = process(frame, engine, book, gate)
                if args.verbose:
                    log(f"  read in {time.monotonic() - t0:.1f}s, list={fr.is_list}, rows={len(fr.rows)}")
                if fr.is_list:
                    n += 1
                    if args.verbose:
                        _verbose(fr)
                    if args.save_crops and n <= 200:
                        _save_crops(frame, args.save_crops, n)
                    _report(session.add(fr))
            if session.dirty and time.monotonic() - last_save > 5.0:
                save(session, out, merge=not args.fresh)
                session.dirty = False
                last_save = time.monotonic()
            time.sleep(args.interval)
    except KeyboardInterrupt:
        pass
    finally:
        source.close()
    return finish(session, out, args.fresh)


def main(argv: list[str] | None = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    args = parse_args(argv)
    out = args.out or default_out()
    from .ocr import RapidEngine

    log("Loading the text recognition ...")
    engine = RapidEngine()
    book = NameBook.load()
    session = Session()
    code = run_folder(args, out, engine, book, session) if args.images else run_live(args, out, engine, book, session)
    if not args.images and getattr(sys, "frozen", False) and sys.platform == "win32":
        input("\nPress Enter to close.")
    return code
