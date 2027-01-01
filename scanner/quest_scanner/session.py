"""Collecting rows over many frames while the player scrolls.

Each quest is seen on several frames; a row is only believed once it has been read well enough. A list is
"complete" when the number of rows read equals the total in the game's own header ("23/25"), and the number of
claimed rows is then checked against the header's first number.

What is "a row"?
- A title on the closed list of names is that quest. Two rows can carry the same title (Liyue has two rows called
  "Treasure Lost, Treasure Found"). Each time such a title is read, what stands directly above and below it is
  noted; from all of those notes the rows are worked out again (see `_groups`), so each row of a repeated title is
  counted and read separately, and a view that shows only one neighbour can't mislead the count.
- A title that is not on the list (the list is not complete for every region) is a row of its own; its readings are
  grouped by similarity, because OCR never reads an unfamiliar title exactly the same way twice.
- Two rows seen in the same frame are never the same row.
"""

from __future__ import annotations

import difflib
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field

from .names import REGION_NAMES, NameBook, compatible, norm_key
from .reader import CLAIMED, NOT_ACHIEVED, FrameRead

# A title that is not on the closed list is believed after this many readings, or after one reading whose
# text recognition score is at least SINGLE_SCORE.
UNMATCHED_MIN_SIGHTINGS = 2
SINGLE_SCORE = 0.90
# Readings of an unknown title that are at least this alike are the same row.
CLUSTER_RATIO = 0.88
# Two rows of one frame that both read as the same listed title are really two rows when both match this well;
# a weaker one is a look-alike that is not on the list.
EXACT = 0.97


def _typical(reads: Counter) -> str:
    """Of the ways a list's name was read, the one the others are closest to (the odd garbled reading loses)."""
    variants = [t for t, _ in reads.most_common(12)]
    if len(variants) == 1:
        return variants[0]

    def support(t: str) -> float:
        return sum(n * difflib.SequenceMatcher(None, norm_key(t), norm_key(u)).ratio() for u, n in reads.items())

    return max(variants, key=lambda t: (support(t), reads[t]))


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


REC_LIMIT = 1500  # readings kept per listed title


def _dominant(recs) -> str:
    return Counter(r.state for r in recs).most_common(1)[0][0]


def _groups(recs: list) -> list[list]:
    """Which readings of one listed title are the same row?

    A row has one row above it and one below. Readings that show the same neighbour are the same row, and a
    reading that shows both neighbours joins them. Often a reading shows only one neighbour (the card on the
    other side was cut off), so the groups that come out are of three kinds: seen with both neighbours, seen
    with only the one above, seen with only the one below. A title that stands once ends as a single group
    (the "above only" and "below only" groups are the same row, seen from two sides). Where a title stands on
    several rows, those half-seen groups can't be told from each other until a reading shows both neighbours;
    until then each upper half is paired with one lower half (preferring the one with the same status) so the
    rows are counted, and rows that were paired wrongly show a mixed status, which counts as unknown."""
    parent: dict[str, str] = {}

    def find(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for r in recs:
        if r.up is not None and r.down is not None:
            parent[find("u:" + r.up)] = find("d:" + r.down)
    comps: dict[str, list] = {}
    free = []
    for r in recs:
        if r.up is not None:
            comps.setdefault(find("u:" + r.up), []).append(r)
        elif r.down is not None:
            comps.setdefault(find("d:" + r.down), []).append(r)
        else:
            free.append(r)
    both, upper, lower = [], [], []
    for group in comps.values():
        has_up = any(r.up is not None for r in group)
        has_down = any(r.down is not None for r in group)
        (both if has_up and has_down else upper if has_up else lower).append(group)
    first = lambda g: min(r.seq for r in g)
    both.sort(key=first)
    upper.sort(key=first)
    lower.sort(key=first)
    rows = list(both)
    free_lower = list(lower)
    for up in upper:
        mate = next((d for d in free_lower if _dominant(d) == _dominant(up)), free_lower[0] if free_lower else None)
        if mate is None:
            rows.append(up)
        else:
            free_lower.remove(mate)
            rows.append(up + mate)
    rows.extend(free_lower)
    if not rows:
        rows = [free] if free else []
    rows.sort(key=first)
    return rows


@dataclass(eq=False)
class Rec:
    """One reading of a listed title: what stood directly above and below it (None = unknown or not a listed
    title) and what status it showed."""
    up: str | None
    down: str | None
    state: str
    score: float
    seq: int


@dataclass
class RowState:
    id: str  # unique: the title for the first row with it, "title #2" for a repeated one, "~N" for an unknown title
    matched: bool
    base: str = ""  # the title (rows with the same title share it); "~N" for an unknown title
    occurrence: int = 1  # 2 for the second row that carries the same title
    texts: Counter = field(default_factory=Counter)  # cleaned titles as read
    keys: Counter = field(default_factory=Counter)  # normalised titles as read
    states: Counter = field(default_factory=Counter)
    sightings: int = 0
    best_score: float = 0.0

    def __post_init__(self):
        if not self.base:
            self.base = self.id

    @property
    def name(self) -> str:
        return self.base if self.matched else self.texts.most_common(1)[0][0]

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
    multi: bool = False  # the region has several lists (Natlan's tribes, meeting points): names are not tied to one
    counts: Counter = field(default_factory=Counter)  # (done, total) as read from the header
    rows: dict[str, RowState] = field(default_factory=dict)
    records: dict[str, list] = field(default_factory=dict)  # listed title -> its readings (Rec)
    seq: int = 0
    frames: int = 0
    category_reads: Counter = field(default_factory=Counter)  # the breadcrumb is misread now and then
    region_reads: Counter = field(default_factory=Counter)
    # The next four are about positions in the list, so they name rows by title ("~N" for an unlisted one); a
    # repeated title is one node there, which can only make two views look more connected than they are for
    # that one title.
    successors: dict[str, set] = field(default_factory=dict)  # title -> titles seen directly below it
    gaps: Counter = field(default_factory=Counter)  # (title above, title below) -> times an unread card sat between
    next_cluster: int = 1
    last_ids: list = field(default_factory=list)  # titles of the previous frame, in screen order
    jumps: list = field(default_factory=list)  # (previous view, this view) that shared no row

    @property
    def label(self) -> str:
        """'Mondstadt / Mondstadt Quests', 'Natlan / Tlalocan: Flower-Feather Clan', or the list's own name alone
        when its region is not known."""
        region = REGION_NAMES.get(self.region) or (self.region_text if self.region == "unknown" else "")
        return f"{region} / {self.category}".strip(" /") if region else (self.category or self.region_text or "List")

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
            if not self.successors.get(a):
                out.append((self.token_name(a), self.token_name(b), n))
        return out

    def token_name(self, token: str) -> str:
        rs = self.rows.get(token) if token.startswith("~") else None
        return rs.name if rs else token

    def connected(self, a, b) -> bool:
        """Is some row of `a` linked to some row of `b` through rows seen directly next to each other?
        If so, everything between them has been on screen."""
        a, b = set(a), set(b)
        if a & b:
            return True
        edges = defaultdict(set)
        for x, ys in self.successors.items():
            for y in ys:
                edges[x].add(y)
                edges[y].add(x)
        seen, todo = set(a), list(a)
        while todo:
            for nxt in edges[todo.pop()]:
                if nxt in b:
                    return True
                if nxt not in seen:
                    seen.add(nxt)
                    todo.append(nxt)
        return False

    def unresolved_jumps(self) -> list[tuple[list, list]]:
        """Pairs of consecutive views that shared no row and are still not linked by any chain of neighbours:
        quests between them may never have been on screen."""
        return [(a, b) for a, b in self.jumps if not self.connected(a, b)]


@dataclass
class Event:
    kind: str  # "list-started" | "row" | "progress" | "complete" | "jump"
    key: tuple[str, str]
    text: str


class Session:
    def __init__(self):
        self.lists: dict[tuple[str, str], ListState] = {}
        self.dirty = False
        self.last_key: tuple[str, str] | None = None
        self.collisions = 0  # readings where a look-alike title would have taken the place of a listed one

    def add(self, fr: FrameRead) -> list[Event]:
        if not fr.is_list or fr.header is None:
            return []
        h = fr.header
        if not fr.rows:
            # "57/200 Completion Progress" also heads other screens (the big map shows "Natlan: Tablet of Tona"):
            # a list always has a row on screen, so a header alone is not a list
            return []
        key = self._find_list(h, fr.rows)
        events: list[Event] = []
        lst = self.lists.get(key)
        if lst is None:
            lst = self.lists[key] = ListState(h.region or key[0], h.region_text, h.category, h.multi)
            events.append(Event("list-started", key, lst.label))
        if h.region and lst.region not in REGION_NAMES:  # a later reading could tell the region (from the quests on it)
            lst.region = h.region
        lst.category_reads[h.category] += 1
        lst.region_reads[h.region_text] += 1
        lst.category = _typical(lst.category_reads)
        lst.region_text = lst.region_reads.most_common(1)[0][0]
        before_ids = {r.id for r in lst.believed_rows()}
        before = (len(before_ids), lst.done_rows, lst.complete)
        lst.frames += 1
        self.last_key = key
        lst.counts[(h.done, h.total)] += 1

        rows = fr.rows
        n = len(rows)
        gapped = {(g.above, g.below) for g in fr.gaps}
        rs_for: dict[int, RowState] = {}
        bases: dict[int, str] = {}
        used: set[str] = set()

        # 1. Which readings are listed titles, which are titles that are not on the list? Two readings of one
        #    frame that snapped to the same title are two rows if both match it exactly; a weaker one is a
        #    look-alike that is not on the list.
        groups: dict[str, list[int]] = defaultdict(list)
        for i, r in enumerate(rows):
            if r.matched:
                groups[r.name].append(i)
        look_alikes: set[int] = set()
        for idxs in groups.values():
            if len(idxs) > 1:
                strong = [i for i in idxs if rows[i].ratio >= EXACT] or [max(idxs, key=lambda i: rows[i].ratio)]
                for i in idxs:
                    if i not in strong:
                        look_alikes.add(i)
                        self.collisions += 1
        # 2. Unknown titles: rows of their own, grouped by similarity.
        for i, r in enumerate(rows):
            if not r.matched or i in look_alikes:
                rs = self._cluster_for(lst, r, used)
                used.add(rs.id)
                rs_for[i], bases[i] = rs, rs.base
        for i, r in enumerate(rows):
            if i not in rs_for:
                bases[i] = r.name
        # 3. Listed titles: note each reading with its neighbours, then work the rows of those titles out again.
        recs: dict[int, Rec] = {}
        for i, r in enumerate(rows):
            if i in rs_for:
                continue
            up = bases[i - 1] if i > 0 and (i - 1, i) not in gapped else None
            down = bases[i + 1] if i < n - 1 and (i, i + 1) not in gapped else None
            lst.seq += 1
            rec = Rec(None if up is None or up.startswith("~") else up,
                      None if down is None or down.startswith("~") else down, r.state, r.title_score, lst.seq)
            recs[i] = rec
            lst.records.setdefault(r.name, []).append(rec)
        row_of: dict[int, RowState] = {}
        for name in {rows[i].name for i in recs}:
            row_of.update(self._regroup(lst, name))
        for i, rec in recs.items():
            rs_for[i] = row_of.get(id(rec)) or lst.rows.get(rows[i].name) or RowState(rows[i].name, True, rows[i].name)

        for i, r in enumerate(rows):
            if i in recs:
                continue  # listed titles were counted from their readings in _regroup
            rs = rs_for[i]
            rs.sightings += 1
            rs.states[r.state] += 1
            rs.texts[_clean(r.raw)] += 1
            rs.keys[norm_key(r.raw)] += 1
            rs.best_score = max(rs.best_score, r.title_score)
        # neighbours: who sits directly below whom, and where an unread card sat between two rows
        for i in range(n - 1):
            if (i, i + 1) in gapped:
                lst.gaps[(bases[i], bases[i + 1])] += 1
            else:
                lst.successors.setdefault(bases[i], set()).add(bases[i + 1])

        # a view that shares no row with the previous one: rows in between may have been scrolled past
        cur_ids = [bases[i] for i in range(n)]
        jumped = None
        if cur_ids and lst.last_ids and not set(cur_ids) & set(lst.last_ids):
            lst.jumps.append((list(lst.last_ids), cur_ids))
            del lst.jumps[:-300]
            if not lst.connected(lst.last_ids, cur_ids):
                jumped = (list(lst.last_ids), cur_ids)
        if cur_ids:
            lst.last_ids = cur_ids

        after_rows = lst.believed_rows()
        announced: set[str] = set()
        for i in range(n):  # in the order they stand on screen
            rs = rs_for[i]
            if rs.believed() and rs.id not in before_ids and rs.id not in announced:
                announced.add(rs.id)
                again = f"  (row {rs.occurrence} with this title)" if rs.occurrence > 1 else ""
                events.append(Event("row", key, f"+ {rs.name}  [{_state_word(rs.state())}]{again}"))
        after = (len(after_rows), lst.done_rows, lst.complete)
        if after != before:
            self.dirty = True
            events.append(Event("complete" if lst.complete and not before[2] else "progress", key, describe(lst)))
        if jumped and not lst.complete:
            events.append(Event("jump", key, jump_text(lst, *jumped)))
        return events

    def _regroup(self, lst: ListState, name: str) -> dict[int, RowState]:
        """Work out again which rows carry this listed title, from every reading of it so far, and put each
        row's statistics together. Returns, per reading (by id), the row it belongs to."""
        recs = lst.records[name]
        del recs[:-REC_LIMIT]
        groups = _groups(recs)
        have = [rid for rid, rs in lst.rows.items() if rs.matched and rs.base == name]
        ids = [name if k == 0 else f"{name} #{k + 1}" for k in range(len(groups))]
        for rid in have:
            if rid not in ids:
                del lst.rows[rid]
        out: dict[int, RowState] = {}
        for k, (rid, group) in enumerate(zip(ids, groups)):
            rs = lst.rows.get(rid)
            if rs is None:
                rs = lst.rows[rid] = RowState(rid, True, name)
            rs.occurrence = k + 1
            rs.states = Counter(r.state for r in group)
            rs.sightings = len(group)
            rs.best_score = max(r.score for r in group)
            rs.texts = Counter({name: len(group)})
            for r in group:
                out[id(r)] = rs
        return out

    def _cluster_for(self, lst: ListState, r, used: set[str]) -> RowState:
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

    def _find_list(self, h, rows=()) -> tuple[str, str]:
        """The breadcrumb text wobbles between frames ("Mondstadt Quests" / "MondstadtQuests"), so a header joins
        an existing list of the same region when its category is close enough.

        Where a region has several lists (Natlan's tribes, meeting points) the list's own name is read off a
        busy picture and is misread more often; a quest stands on one list only, so the quests on screen decide
        first, and the name only when none of them has been seen."""
        region, cat = h.list_key
        cat_key = norm_key(h.category)
        if not h.multi:
            for (r, c) in self.lists:
                if r == region and (c == cat_key or difflib.SequenceMatcher(None, c, cat_key).ratio() >= 0.8):
                    return (r, c)
            return (region, cat_key)
        known = region in REGION_NAMES
        mine = [(k, l) for k, l in self.lists.items() if l.multi and (not known or k[0] == region or k[0] not in REGION_NAMES)]
        scored = [(self._overlap(l, rows), k) for k, l in mine]
        scored = [(n, k) for n, k in scored if n > 0]
        if scored:
            scored.sort(reverse=True)
            if len(scored) == 1 or scored[0][0] > scored[1][0]:
                return scored[0][1]
        best, best_ratio = None, 0.0
        for k, l in mine:
            if known and k[0] != region and k[0] in REGION_NAMES:
                continue
            ratio = 1.0 if k[1] == cat_key else difflib.SequenceMatcher(None, k[1], cat_key).ratio()
            if ratio > best_ratio:
                best, best_ratio = k, ratio
        if best is not None and best_ratio >= 0.75:
            return best
        return (region, cat_key)

    @staticmethod
    def _overlap(lst: ListState, rows) -> int:
        """How many of these rows are quests already read on this list."""
        have = {rs.base for rs in lst.rows.values() if rs.matched}
        unmatched = [k for rs in lst.rows.values() if not rs.matched for k, _ in rs.keys.most_common(2)]
        n = 0
        for r in rows:
            if r.matched:
                n += r.name in have
            else:
                key = norm_key(r.raw)
                n += any(compatible(key, k) and difflib.SequenceMatcher(None, key, k).ratio() >= CLUSTER_RATIO
                         for k in unmatched)
        return n

    def anything(self) -> bool:
        return any(l.believed_rows() for l in self.lists.values())


def _state_word(state: str) -> str:
    return {"done": "claimed", "open": "not achieved"}.get(state, "unknown status")


def _view(lst: ListState, ids: list) -> str:
    names = [lst.rows[i].name for i in ids if i in lst.rows]
    if not names:
        return "?"
    return f'"{names[0]}"' if len(names) == 1 else f'"{names[0]}" ... "{names[-1]}"'


def jump_text(lst: ListState, before: list, now: list) -> str:
    return (f"Scrolled too far? This view shares no quest with the previous one (before: {_view(lst, before)}; "
            f"now: {_view(lst, now)}). Quests in between may have been skipped: scroll back a little, slowly, "
            f"until two views overlap.")


def describe(lst: ListState) -> str:
    counts = lst.header_counts()
    rows = len(lst.believed_rows())
    title = lst.label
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
        jumps = lst.unresolved_jumps()
        for before, now in jumps[:6]:
            lines.append(f"  Never seen together: the view {_view(lst, before)} and the view {_view(lst, now)} "
                         f"shared no quest, so rows between them may have been skipped. Scroll over that stretch slowly.")
        if len(jumps) > 6:
            lines.append(f"  ... and {len(jumps) - 6} more places like that.")
        if book is not None and lst.region in book.lists and not lst.multi:
            seen = {r.base for r in rows if r.matched}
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
