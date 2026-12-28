"""What the status window tells the player: one headline, a progress bar, one line per list, and hints.

Pure functions of the scanner's state, so the wording can be tested without a window.
"""

from __future__ import annotations

import time
from dataclasses import dataclass

from .names import norm_key, region_slug
from .session import ListState, describe

# tones: "wait" (nothing to do yet), "work" (reading), "good" (done), "warn" (needs a look), "bad" (cannot go on)
HINT_LINES = 4
HINT_WIDTH = 200
SHOW_HINTS_FROM = 0.6  # show what is missing once this share of the rows has been read, or when progress stalls


@dataclass(frozen=True)
class ListLine:
    title: str
    rows: int
    total: int | None
    claimed: int
    complete: bool
    checks_out: bool
    current: bool

    @property
    def text(self) -> str:
        if self.total is None:
            return f"{self.title}: {self.rows} rows read"
        if self.complete:
            return f"{self.title}: all {self.total} rows read, {self.claimed} claimed"
        return f"{self.title}: {self.rows} of {self.total} rows"


@dataclass(frozen=True)
class Status:
    tone: str = "wait"
    headline: str = ""
    detail: str = ""
    progress: float | None = None  # 0..1 for the list on screen
    lists: tuple = ()
    hints: tuple = ()
    finished: bool = False
    result: tuple = ()  # what was saved, once finished
    completions: int = 0  # grows by one whenever a list completes (the window beeps)


def region_name(lst: ListState) -> str:
    text = lst.region_text.strip()
    if text and region_slug(text) == lst.region:
        return text
    return lst.region.replace("-", " ").title() if lst.region else (text or "List")


def list_title(lst: ListState) -> str:
    base, cat = region_name(lst), lst.category.strip()
    if cat and norm_key(cat) not in (norm_key(base + " Quests"), norm_key(base + "Quests")):
        return f"{base} / {cat}"
    return base


def list_line(lst: ListState, current: bool) -> ListLine:
    counts = lst.header_counts()
    return ListLine(list_title(lst), len(lst.believed_rows()), counts[1] if counts else None, lst.done_rows,
                    lst.complete, lst.checks_out, current)


def _short(names: list[str], limit: int = 3) -> str:
    shown = ", ".join(f"\u201c{n}\u201d" for n in names[:limit])
    return shown + (f" and {len(names) - limit} more" if len(names) > limit else "")


def _hints(lst: ListState, book, stalled: bool) -> tuple:
    """What is still missing, in the window's own words (the console has the long version)."""
    counts = lst.header_counts()
    if counts is None or lst.complete:
        return ()
    total, rows = counts[1], len(lst.believed_rows())
    out: list[str] = []
    if rows > total:
        return (f"{rows - total} more rows than the game's {total}: a title was probably read in two ways. "
                f"What was read is saved as it is.",)
    for above, below, _ in sorted(lst.unresolved_gaps(), key=lambda g: -g[2])[:2]:
        out.append(f"A card between \u201c{above}\u201d and \u201c{below}\u201d can't be read: scroll it to the middle "
                   f"and keep still for a second.")
    for before, now in lst.unresolved_jumps()[:2]:
        a, b = lst.token_name(before[-1]), lst.token_name(now[0])
        out.append(f"Rows may be skipped between \u201c{a}\u201d and \u201c{b}\u201d: scroll over that stretch slowly.")
    if (stalled or rows >= SHOW_HINTS_FROM * total) and book is not None and lst.region in book.lists:
        seen = {r.base for r in lst.believed_rows() if r.matched}
        unseen = [n for n in book.lists[lst.region] if n not in seen]
        if unseen:
            out.append(f"Not seen yet: {_short(unseen)}.")
    if not out and stalled:
        out.append("Nothing specific is missing yet: scroll a little further.")
    if out:
        out.insert(0, f"{total - rows} more to find.")
    return tuple(l if len(l) <= HINT_WIDTH else l[:HINT_WIDTH - 1] + "\u2026" for l in out[:HINT_LINES])


def build_status(scan) -> Status:
    """`scan` is a LiveScan; only plain attributes are read from it."""
    session, book = scan.session, scan.book
    now = time.monotonic()
    key = session.last_key
    cur = session.lists.get(key) if key else None
    lines = tuple(list_line(l, l is cur) for l in session.lists.values() if l.believed_rows())
    base = dict(lists=lines, completions=scan.completions)

    if scan.finished:
        if not session.anything():
            return Status("warn", "Nothing was read, nothing saved", finished=True, result=tuple(scan.result), **base)
        open_lists = [l for l in lines if not l.complete]
        head = "Saved" if not open_lists else f"Saved, but {len(open_lists)} list(s) not finished"
        return Status("good" if not open_lists else "warn", head, finished=True, result=tuple(scan.result), **base)
    if scan.problem:
        return Status("bad", scan.problem, "Fix that in the game's graphics settings; the scanner carries on by itself.", **base)
    if scan.phase == "no-game":
        return Status("wait", "Waiting for the Genshin Impact window",
                      "Start the game in windowed or borderless mode, 16:9, and keep it on screen.", **base)
    if cur is None or not cur.believed_rows():
        if scan.phase == "list":
            return Status("work", "Reading the list \u2026", "Hold still for a second.", **base)
        return Status("wait", "Open a region's reputation list",
                      "The screen headed \u201cN/M Completion Progress\u201d. Then scroll it slowly with the mouse wheel.", **base)

    counts = cur.header_counts()
    total = counts[1] if counts else None
    rows = len(cur.believed_rows())
    progress = (min(1.0, rows / total) if total else None)
    name = list_title(cur)
    on_list = scan.phase == "list"
    if cur.complete and cur.checks_out:
        detail = ("Open another region's list, or press Finish and save." if on_list or scan.phase == "no-list" else "")
        return Status("good", f"{name} is complete",
                      f"{rows} rows read, {cur.done_rows} claimed: the game says {counts[0]}/{counts[1]}. {detail}".strip(),
                      progress=1.0, **base)
    if cur.complete:
        return Status("warn", f"{name}: all rows read, but the count differs", describe(cur), progress=1.0, **base)
    if now - scan.last_jump < 8.0 and on_list:
        return Status("warn", "Scrolled too far \u2014 scroll back a little",
                      "The last view shared no quest with the one before, so rows in between may have been skipped. "
                      "Scroll slowly, so each view overlaps the last.", progress=progress,
                      hints=_hints(cur, book, scan.stalled), **base)
    hints = _hints(cur, book, scan.stalled)
    if not on_list:
        return Status("wait", f"{name}: {rows} of {total or '?'} rows read",
                      "The list is not on screen. Open it again to carry on, or press Finish and save.",
                      progress=progress, hints=hints, **base)
    detail = "Scroll slowly with the mouse wheel." if not scan.stalled else "Progress has stalled: see below."
    return Status("work", f"Reading {name}: {rows} of {total or '?'} rows", detail, progress=progress, hints=hints, **base)
