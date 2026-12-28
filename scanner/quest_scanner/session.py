"""Collecting rows over many frames while the player scrolls.

Each quest is seen on several frames; a row is only believed once it has been read well enough. A list is
"complete" when the number of rows read equals the total in the game's own header ("23/25"), and the number of
claimed rows is then checked against the header's first number.

Row identity: a title that matches the closed list of names is that quest. A title that does not (the list is not
complete for every region) is tracked as a row of its own, and its readings are grouped by similarity, because OCR
never reads an unfamiliar title exactly the same way twice. Two rows seen in the same frame are never the same row.
"""

from __future__ import annotations

import difflib
import re
from collections import Counter
from dataclasses import dataclass, field

from .names import NameBook, compatible, norm_key
from .reader import CLAIMED, NOT_ACHIEVED, FrameRead

# A title that is not on the closed list is believed after this many readings, or after one reading whose
# text recognition score is at least SINGLE_SCORE.
UNMATCHED_MIN_SIGHTINGS = 2
SINGLE_SCORE = 0.90
# Readings of an unknown title that are at least this alike are the same row.
CLUSTER_RATIO = 0.88


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


@dataclass
class RowState:
    id: str  # canonical name for a known quest, "~N" for an unknown title
    matched: bool
    texts: Counter = field(default_factory=Counter)  # cleaned titles as read
    keys: Counter = field(default_factory=Counter)  # normalised titles as read
    states: Counter = field(default_factory=Counter)
    sightings: int = 0
    best_score: float = 0.0

    @property
    def name(self) -> str:
        return self.id if self.matched else self.texts.most_common(1)[0][0]

    def believed(self) -> bool:
        return self.matched or self.sightings >= UNMATCHED_MIN_SIGHTINGS or self.best_score >= SINGLE_SCORE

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
    successors: dict[str, set] = field(default_factory=dict)  # row id -> ids seen directly below it
    gaps: Counter = field(default_factory=Counter)  # (id above, id below) -> times an unread card sat between
    next_cluster: int = 1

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

    def unresolved_gaps(self) -> list[tuple[str, str, int]]:
        """Places where a card was on screen between two rows that were read, and no later frame showed
        what stands below the upper row."""
        out = []
        for (a, b), n in self.gaps.items():
            if a in self.rows and b in self.rows and not self.successors.get(a):
                out.append((self.rows[a].name, self.rows[b].name, n))
        return out


@dataclass
class Event:
    kind: str  # "list-started" | "row" | "progress" | "complete"
    key: tuple[str, str]
    text: str


class Session:
    def __init__(self):
        self.lists: dict[tuple[str, str], ListState] = {}
        self.dirty = False
        self.last_key: tuple[str, str] | None = None
        self.collisions = 0  # readings where two rows of one frame came out as the same quest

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
        before_ids = {r.id for r in lst.believed_rows()}
        before = (len(before_ids), lst.done_rows, lst.complete)
        lst.frames += 1
        self.last_key = key
        lst.counts[(h.done, h.total)] += 1

        # Which row is each reading? Exact (known) titles first, so a look-alike cannot take their place.
        order = sorted(range(len(fr.rows)), key=lambda i: (not fr.rows[i].matched, -fr.rows[i].ratio))
        used: set[str] = set()
        ids: dict[int, str] = {}
        for i in order:
            r = fr.rows[i]
            rs = self._row_for(lst, r, used)
            used.add(rs.id)
            ids[i] = rs.id
            rs.sightings += 1
            rs.states[r.state] += 1
            rs.texts[_clean(r.raw) if not rs.matched else rs.id] += 1
            rs.keys[norm_key(r.raw)] += 1
            rs.best_score = max(rs.best_score, r.title_score)
        # neighbours: who sits directly below whom, and where an unread card sat between two rows
        gapped = {(g.above, g.below) for g in fr.gaps}
        for i in range(len(fr.rows) - 1):
            a, b = ids[i], ids[i + 1]
            if (i, i + 1) in gapped:
                lst.gaps[(a, b)] += 1
            else:
                lst.successors.setdefault(a, set()).add(b)

        after_rows = lst.believed_rows()
        announced: set[str] = set()
        for i in range(len(fr.rows)):  # in the order they stand on screen
            rs = lst.rows[ids[i]]
            if rs.believed() and rs.id not in before_ids and rs.id not in announced:
                announced.add(rs.id)
                events.append(Event("row", key, f"+ {rs.name}  [{_state_word(rs.state())}]"))
        after = (len(after_rows), lst.done_rows, lst.complete)
        if after != before:
            self.dirty = True
            events.append(Event("complete" if lst.complete and not before[2] else "progress", key, describe(lst)))
        return events

    def _row_for(self, lst: ListState, r, used: set[str]) -> RowState:
        if r.matched and r.name not in used:
            rs = lst.rows.get(r.name)
            if rs is None:
                rs = lst.rows[r.name] = RowState(r.name, True)
            return rs
        if r.matched:  # two rows of one frame snapped to one name: the second one is something else
            self.collisions += 1
        key = norm_key(r.raw)
        best, best_ratio = None, 0.0
        for rs in lst.rows.values():
            if rs.matched or rs.id in used:
                continue
            for k, _ in rs.keys.most_common(3):
                if not compatible(key, k):
                    continue
                ratio = difflib.SequenceMatcher(None, key, k).ratio()
                if ratio > best_ratio:
                    best, best_ratio = rs, ratio
        if best is not None and best_ratio >= CLUSTER_RATIO:
            return best
        rid = f"~{lst.next_cluster}"
        lst.next_cluster += 1
        rs = lst.rows[rid] = RowState(rid, False)
        return rs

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


def _state_word(state: str) -> str:
    return {"done": "claimed", "open": "not achieved"}.get(state, "unknown status")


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
        return (f"{title}: {rows} rows read but the game says {total}. Some title was read two different ways; "
                f"the rows that were read are saved as they are.")
    return f"{title}: {rows} of {total} rows read ({lst.done_rows} claimed so far). Keep scrolling."


def missing_report(lst: ListState, book: NameBook | None = None, limit: int = 12) -> list[str]:
    """What is still missing from a list that is not complete, as lines for the console."""
    counts = lst.header_counts()
    if counts is None:
        return []
    total = counts[1]
    rows = lst.believed_rows()
    lines: list[str] = []
    if len(rows) < total:
        lines.append(f"{total - len(rows)} of the game's {total} rows still not read.")
        for above, below, n in sorted(lst.unresolved_gaps(), key=lambda g: -g[2]):
            lines.append(f"  A card between \"{above}\" and \"{below}\" is on screen but could not be read ({n}x). "
                         f"Scroll it into the middle of the list and keep still for a second.")
        if book is not None and lst.region in book.lists:
            seen = {r.id for r in rows if r.matched}
            unseen = [n for n in book.lists[lst.region] if n not in seen]
            if unseen:
                shown = ", ".join(f'"{n}"' for n in unseen[:limit]) + (f" and {len(unseen) - limit} more" if len(unseen) > limit else "")
                lines.append(f"  Known quests of this region not seen yet ({len(unseen)}): {shown}")
        loose = [r for r in lst.rows.values() if not r.believed()]
        if loose:
            lines.append("  Read once, not counted yet: " + ", ".join(f'"{r.name}"' for r in loose[:limit]))
    elif len(rows) > total:
        unknown = [r for r in rows if not r.matched]
        lines.append(f"{len(rows) - total} more rows than the game's {total}: one title was probably read in two ways.")
        if unknown:
            lines.append("  Titles not on the known list: " + ", ".join(f'"{r.name}"' for r in unknown[:limit]))
    return lines
