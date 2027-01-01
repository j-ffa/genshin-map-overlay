"""Command line: live scan of the game window, or a folder of screenshots."""

from __future__ import annotations

import argparse
import sys
import threading
import time
from pathlib import Path

from . import __version__
from .capture import ScreenSource, folder_frames
from .console import _missing, _report, _save_crops, _verbose, finish, log  # noqa: F401  (re-exported)
from .live import LiveScan, Options
from .names import NameBook
from .scanlog import ScanLog
from .session import Session
from .watch import process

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
Type ? and press Enter at any time to see what is still missing from the list you are on.
What was read is also written to {log} (quest names only), in case something goes wrong.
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
    p.add_argument("--no-window", action="store_true",
                   help="show progress in the console only, without the small status window over the game")
    p.add_argument("--no-sound", action="store_true", help="no beep when a list is complete")
    p.add_argument("--window-self-test", action="store_true", help=argparse.SUPPRESS)
    p.add_argument("--interval", type=float, default=0.4, help="seconds between captures (default 0.4)")
    p.add_argument("--verbose", "-v", action="store_true", help="print every row read from every frame")
    p.add_argument("--no-log", action="store_true", help="do not write the .log file next to the output file")
    p.add_argument("--save-crops", type=Path, metavar="DIR",
                   help="also save the list crops that were read (no UID in them), for bug reports")
    p.add_argument("--version", action="version", version=f"quest-scanner {__version__}")
    return p.parse_args(argv)


def log_path(args, out: Path) -> Path | None:
    return None if args.no_log else out.with_suffix(".log")


def run_folder(args, out: Path, engine, book, session: Session) -> int:
    if not args.images.is_dir():
        log(f"Not a folder: {args.images}")
        return 2
    n = 0
    scanlog = ScanLog(log_path(args, out))
    try:
        for name, frame in folder_frames(args.images):
            n += 1
            fr = process(frame, engine, book)
            log(f"{name}: " + ("list screen" if fr.is_list else "no reputation list found"))
            events = session.add(fr) if fr.is_list else []
            scanlog.frame(fr, name, events)
            if fr.is_list:
                if args.verbose:
                    _verbose(fr)
                _report(events)
                if args.save_crops:
                    _save_crops(frame, args.save_crops, n)
    finally:
        scanlog.close()
    if n == 0:
        log(f"No images found in {args.images}")
        return 1
    return finish(session, out, args.fresh, book)


def _options(args, out: Path) -> Options:
    return Options(out=out, fresh=args.fresh, verbose=args.verbose, save_crops=args.save_crops, log_path=log_path(args, out))


def _console_loop(args, scan: LiveScan, stop: threading.Event) -> int:
    log("Waiting for the game ... (press Enter to save and quit, ? + Enter to see what is missing)")
    watch_console(stop, scan)
    try:
        while not stop.is_set():
            scan.step()
            time.sleep(args.interval)
    except KeyboardInterrupt:
        pass
    return scan.close()


def run_live(args, out: Path, engine, book, session: Session) -> int:
    """The live scan with console output only."""
    log(INTRO.format(version=__version__, out=out.name, log=out.with_suffix(".log").name))
    try:
        source = ScreenSource(whole_screen=args.screen)
    except Exception as exc:  # screen capture library missing or no display
        log(f"Cannot capture the screen: {exc}")
        return 2
    scan = LiveScan(_options(args, out), engine, book, session, source)
    return _console_loop(args, scan, threading.Event())


WINDOW_INTRO = """Quest scanner {version}
A small status window opened next to the game: it shows what to do, how far the list is, and what is missing.
Open a region's reputation list in the game, scroll through it slowly with the mouse wheel, repeat for the other
regions, then press "Finish and save" in that window. The result is {out}.
This console only repeats what the window says; you can leave it minimised. What was read is also written to {log}.
"""


def run_live_window(args, out: Path, engine, book, session: Session) -> int:
    """The live scan with the small status window; falls back to the console when there is no window system."""
    if sys.platform == "win32":
        from .capture import _dpi_aware

        _dpi_aware()  # before the first window exists: the picture is read in physical pixels, so is the window
    try:
        source = ScreenSource(whole_screen=args.screen)
    except Exception as exc:
        log(f"Cannot capture the screen: {exc}")
        return 2
    stop = threading.Event()
    scan = LiveScan(_options(args, out), engine, book, session, source)
    try:
        from .window import StatusWindow, hide_own_console, restore_own_console

        win = StatusWindow(scan, stop, sound=not args.no_sound)
    except Exception as exc:  # tkinter missing, or no window system
        log(f"Cannot open the status window ({exc}); showing progress in the console instead.")
        log(INTRO.format(version=__version__, out=out.name, log=out.with_suffix(".log").name))
        return _console_loop(args, scan, stop)
    args.window_used = True
    log(WINDOW_INTRO.format(version=__version__, out=out.name, log=out.with_suffix(".log").name))
    watch_console(stop, scan)
    codes: list[int] = []
    errors: list[BaseException] = []

    def work():
        try:
            while not stop.is_set():
                scan.step()
                time.sleep(args.interval)
        except BaseException as exc:  # shown in the console, the file is still written
            errors.append(exc)
        finally:
            codes.append(scan.close())

    worker = threading.Thread(target=work, daemon=True)
    worker.start()
    hide_own_console()
    try:
        win.run()
    finally:
        stop.set()
        worker.join(timeout=30)
    if errors:
        restore_own_console()
        import traceback

        traceback.print_exception(errors[0])
        return 1
    return codes[0] if codes else 1


def window_self_test() -> int:
    """Open the status window for a moment with nothing behind it (used to check the packaged program)."""
    from .window import StatusWindow

    class Idle:
        last_area = None

        def grab(self):
            return None

        def close(self):
            pass

    scan = LiveScan(Options(out=Path("self-test.json")), None, NameBook.load(), Session(), Idle(), say=lambda s: None)
    win = StatusWindow(scan, threading.Event(), sound=False)
    win.root.after(1200, win.root.destroy)
    win.run()
    print("status window ok")
    return 0


def watch_console(stop: threading.Event, scan: LiveScan) -> None:
    """A plain Enter in the console ends the run; any typed text (e.g. "?") asks what is missing."""

    def watch():
        while not stop.is_set():
            try:
                line = input()
            except (EOFError, OSError):  # no console attached: only Ctrl+C ends the run
                return
            if line.strip():
                scan.request_report()
            else:
                stop.set()

    threading.Thread(target=watch, daemon=True).start()


def main(argv: list[str] | None = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    args = parse_args(argv)
    if args.window_self_test:
        return window_self_test()
    out = args.out or default_out()
    from .ocr import RapidEngine

    log("Loading the text recognition ...")
    engine = RapidEngine()
    book = NameBook.load()
    session = Session()
    args.window_used = False
    if args.images:
        code = run_folder(args, out, engine, book, session)
    elif args.no_window:
        code = run_live(args, out, engine, book, session)
    else:
        code = run_live_window(args, out, engine, book, session)
    if not args.images and not args.window_used and getattr(sys, "frozen", False) and sys.platform == "win32":
        input("\nPress Enter to close.")
    return code
