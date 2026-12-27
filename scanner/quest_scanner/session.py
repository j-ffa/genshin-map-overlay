"""Collecting rows over many frames while the player scrolls.

Each quest is seen on several frames; a row is only believed once it has been read consistently. A list is
"complete" when the number of rows read equals the total in the game's own header ("23/25"), and the number of
claimed rows is then checked against the header's first number.
"""

from __future__ import annotations

import difflib
from collections import Counter
from dataclasses import dataclass, field

from .names import norm_key
from .reader import CLAIMED, NOT_ACHIEVED, FrameRead

# A row whose title is not on the closed list could be a quest we do not know, or noise. It is believed only
# after this many frames read it the same way.
UNMATCHED_MIN_SIGHTINGS = 2


@dataclass
class RowState:
    name: str
    matched: bool
    states: Counter = field(default_factory=Counter)
    sightings: int = 0
    raw_examples: Counter = field(default_factory=Counter)

    def believed(self) -> bool:
        return self.matched or self.sightings >= UNMATCHED_MIN_SIGHTINGS

    def state(self) -> str:
        """done / open / unknown. A tie or a mix of 'other' readings is unknown, never done."""
        if not self.states:
            return "unknown"
        (top, n), *rest = self.states.most_common()
        if rest and rest[0][1] == n:
            return "unknown"
        return {CLAIMED: "done", NOT_ACHIEVED: "open"}.get(top, "unknown")

    @property
    def conflicting(self) -> bool:
        return CLAIMED in self.states and NOT_ACHIEVED in self.states


@dataclass
class ListState:
    region: str
    region_text: str
    category: str
    counts: Counter = field(default_factory=Counter)  # (done, total) as read from the header
    rows: dict[str, RowState] = field(default_factory=dict)
    frames: int = 0
    category_reads: Counter = field(default_factory=Counter)  # the breadcrumb is misread now and then
    region_reads: Counter = field(default_factory=Counter)

    def header_counts(self) -> tuple[int, int] | None:
        for (done, total), _ in self.counts.most_common():
            if done is not None:
                return done, total
        return None

    def believed_rows(self) -> list[RowState]:
        return [r for r in self.rows.values() if r.believed()]

    @property
    def done_rows(self) -> int:
        return sum(1 for r in self.believed_rows() if r.state() == "done")

    @property
    def complete(self) -> bool:
        counts = self.header_counts()
        return counts is not None and len(self.believed_rows()) == counts[1]

    @property
    def checks_out(self) -> bool:
        """Complete, and the claimed rows add up to the header's first number."""
        counts = self.header_counts()
        return self.complete and counts is not None and self.done_rows == counts[0]


@dataclass
class Event:
    kind: str  # "list-started" | "progress" | "complete"
    key: tuple[str, str]
    text: str


class Session:
    def __init__(self):
        self.lists: dict[tuple[str, str], ListState] = {}
        self.dirty = False
        self.last_key: tuple[str, str] | None = None

    def add(self, fr: FrameRead) -> list[Event]:
        if not fr.is_list or fr.header is None:
            return []
        h = fr.header
        key = self._find_list(h)
        events: list[Event] = []
        lst = self.lists.get(key)
        if lst is None:
            lst = self.lists[key] = ListState(h.region or key[0], h.region_text, h.category)
            events.append(Event("list-started", key, f"{h.region_text} / {h.category}".strip(" /")))
        lst.category_reads[h.category] += 1
        lst.region_reads[h.region_text] += 1
        lst.category = lst.category_reads.most_common(1)[0][0]
        lst.region_text = lst.region_reads.most_common(1)[0][0]
        before = (len(lst.believed_rows()), lst.done_rows, lst.complete)
        lst.frames += 1
        self.last_key = key
        lst.counts[(h.done, h.total)] += 1
        for r in fr.rows:
            k = r.name if r.matched else norm_key(r.name)
            if not k:
                continue
            rs = lst.rows.get(k)
            if rs is None:
                rs = lst.rows[k] = RowState(r.name, r.matched)
            rs.sightings += 1
            rs.states[r.state] += 1
            rs.raw_examples[r.raw] += 1
        after = (len(lst.believed_rows()), lst.done_rows, lst.complete)
        if after != before:
            self.dirty = True
            events.append(Event("complete" if lst.complete and not before[2] else "progress", key, describe(lst)))
        return events

    def _find_list(self, h) -> tuple[str, str]:
        """The breadcrumb text wobbles between frames ("Mondstadt Quests" / "MondstadtQuests"), so a header joins
        an existing list of the same region when its category is close enough."""
        region, cat = h.list_key
        cat_key = norm_key(h.category)
        for (r, c) in self.lists:
            if r == region and (c == cat_key or difflib.SequenceMatcher(None, c, cat_key).ratio() >= 0.8):
                return (r, c)
        return (region, cat_key)

    def anything(self) -> bool:
        return any(l.believed_rows() for l in self.lists.values())


def describe(lst: ListState) -> str:
    counts = lst.header_counts()
    rows = len(lst.believed_rows())
    title = f"{lst.region_text or lst.region} / {lst.category}".strip(" /")
    if counts is None:
        return f"{title}: {rows} rows read ({lst.done_rows} claimed); the game's own count was not readable yet"
    done, total = counts
    if lst.complete:
        if lst.checks_out:
            return f"{title}: all {total} rows read, {lst.done_rows} claimed, which matches the game's {done}/{total}. Complete."
        return (f"{title}: all {total} rows read, but {lst.done_rows} claimed against the game's {done}/{total}. "
                f"Saved, but {abs(lst.done_rows - done)} row(s) need a look (an unclaimed or unreadable status?).")
    if rows > total:
        return f"{title}: {rows} rows read but the game says {total}. Some text was misread; saved only what was read cleanly."
    return f"{title}: {rows} of {total} rows read ({lst.done_rows} claimed so far). Keep scrolling."
