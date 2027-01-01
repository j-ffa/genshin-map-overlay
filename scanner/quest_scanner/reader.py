"""Reading one frame of the reputation quest list.

Layout (all as fractions of the frame, measured on the English client at 2560x1440 and checked at 1920x1080 and
1280x720; the UI scales with the height of a 16:9 window):

    breadcrumb   top left     "Mondstadt / Mondstadt Quests"
    header       top right    "23/25  Completion Progress"
    list         right panel  one card per quest: title, reputation reward, status ("Claimed" / "Not achieved")
    UID          bottom right never read: the crop stops above it, and nothing below y = 0.90 is ever recognised

`parse` is pure (boxes in, rows out) so it can be tested without the OCR models; `read_frame` runs the OCR.
"""

from __future__ import annotations

import difflib
import re
from collections import Counter
from dataclasses import dataclass, field

import numpy as np

from .names import REGIONS, REGION_NAMES, NameBook, meeting_point_region, norm_key, region_in, region_slug, tidy_list_name
from .ocr import Box, sample_glyph_rgb

# Crops handed to the OCR (x0, y0, x1, y1 as fractions of the frame).
PANEL_CROP = (0.52, 0.0, 1.0, 0.90)
CRUMB_CROP = (0.03, 0.01, 0.48, 0.09)

HEADER_BOTTOM = 0.095  # boxes above this line belong to the header, not the list
LIST_TOP = 0.105  # a row counts only when its title starts below this ...
LIST_BOTTOM = 0.885  # ... and its status ends above this (cards cut by the list edge are read on the next scroll)
TITLE_X = (0.595, 0.645)  # left edge of the quest title
STATUS_X0 = 0.80  # status text sits at the right end of the card
STATUS_X1 = 0.99
STATUS_DY = (0.03, 0.10)  # status line centre is this far below the title line centre
CARD_PITCH = 0.1533  # distance from one card to the next, fraction of the frame height
MEETING_PITCH = 0.138  # the same on a meeting point's list (Nod-Krai, Snezhnaya): the header sits lower
MEETING_HEADER = (HEADER_BOTTOM, 0.20)  # ... at y 0.126 to 0.163 instead of 0.02 to 0.06
SAME_LINE = 0.012  # text boxes whose centres are this close vertically are one line

CLAIMED = "claimed"
NOT_ACHIEVED = "not_achieved"
OTHER = "other"  # anything the scanner does not recognise (e.g. a finished-but-unclaimed state)


@dataclass
class Header:
    region: str | None  # slug, e.g. "mondstadt"
    region_text: str  # as read
    category: str  # the list's own name: "Mondstadt Quests"; a tribe ("Tlalocan: Flower-Feather Clan") or a meeting point
    done: int | None
    total: int | None
    multi: bool = False  # the region has several lists (Natlan's tribes, Nod-Krai's and Snezhnaya's meeting points)
    layout: str = "classic"  # "classic", or "meeting": header lower on the screen, cards closer together
    crumb: str = ""  # the title text top left exactly as read (for the log; a misreading shows up there first)

    @property
    def pitch(self) -> float:
        return MEETING_PITCH if self.layout == "meeting" else CARD_PITCH

    @property
    def list_key(self) -> tuple[str, str]:
        return (self.region or slug_from_text(self.region_text), norm_key(self.category))


@dataclass
class RowRead:
    name: str  # canonical name if matched, else the cleaned text as read
    raw: str
    matched: bool
    ratio: float
    state: str  # CLAIMED / NOT_ACHIEVED / OTHER
    status_text: str
    title_score: float
    y: float = 0.0  # vertical centre of the title line, fraction of the frame height
    region: str | None = None  # region whose list the title was matched on (None if it was not matched)


@dataclass
class Gap:
    """Two rows read one after the other whose distance says that `hidden` cards sit between them: cards that were
    on screen, fully inside the list, and could not be read."""

    above: int  # index into FrameRead.rows
    below: int
    hidden: int


@dataclass
class FrameRead:
    is_list: bool = False
    header: Header | None = None
    rows: list[RowRead] = field(default_factory=list)
    skipped: int = 0  # title lines seen without a complete card (cut by the list edge, or no status found)
    gaps: list[Gap] = field(default_factory=list)
    boxes: list[Box] = field(default_factory=list)  # everything recognised in the panel (for the log)


def slug_from_text(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-") or "unknown"


# ---- status ---------------------------------------------------------------------------------------------

def _ratio(a: str, b: str) -> float:
    return difflib.SequenceMatcher(None, a, b).ratio()


def text_state(text: str) -> str:
    """What the status words say. Strict on purpose: 'Claim' (a button?) or 'Achieved' must not pass for
    'Claimed' / 'Not achieved'."""
    key = norm_key(text)
    if not key:
        return OTHER
    s_claimed, s_claim = _ratio(key, "claimed"), _ratio(key, "claim")
    if s_claimed >= 0.85 and s_claimed > s_claim:
        return CLAIMED
    s_not, s_ach = _ratio(key, "notachieved"), _ratio(key, "achieved")
    if s_not >= 0.75 and s_not > s_ach + 0.02:
        return NOT_ACHIEVED
    # meeting point lists say "Not completed" where the reputation lists say "Not achieved"
    s_nc, s_comp = _ratio(key, "notcompleted"), _ratio(key, "completed")
    if s_nc >= 0.75 and s_nc > s_comp + 0.02:
        return NOT_ACHIEVED
    return OTHER


def colour_class(rgb: tuple[int, int, int] | None) -> str | None:
    """'green' (Claimed), 'grey' (Not achieved: a warm grey), or 'other'."""
    if rgb is None:
        return None
    r, g, b = rgb
    if g > r + 25 and g > b + 25:
        return "green"
    mx, mn = max(rgb), min(rgb)
    if mx > 0 and (mx - mn) / mx < 0.30:
        return "grey"
    return "other"


def decide_state(status_text: str, rgb: tuple[int, int, int] | None) -> str:
    """Words and colour must agree. A disagreement is 'other' (reported as unknown, never as done)."""
    words, colour = text_state(status_text), colour_class(rgb)
    if words == CLAIMED:
        return CLAIMED if colour in (None, "green") else OTHER
    if words == NOT_ACHIEVED:
        return NOT_ACHIEVED if colour in (None, "grey") else OTHER
    return OTHER


# ---- parsing --------------------------------------------------------------------------------------------

_COUNTS = re.compile(r"(\d{1,3})\s*/\s*(\d{1,3})")


def split_breadcrumb(text: str) -> tuple[str, str]:
    """"Mondstadt / Mondstadt Quests" -> ("Mondstadt", "Mondstadt Quests"). At low resolution the slash and the
    spaces can drop out ("MondstadtMondstadtQuests"): then the known region names are tried as a prefix."""
    parts = [p.strip() for p in re.split(r"\s*[/|\\]\s*", text.strip(), maxsplit=1)]
    if len(parts) == 2:
        return parts[0], parts[1]
    for name in sorted(REGIONS, key=len, reverse=True):
        m = re.match(r"\s*(" + re.escape(name).replace(r"\ ", r"\s*") + r")\s*", text, re.IGNORECASE)
        if m and text[m.end():].strip():
            return m.group(1), text[m.end():].strip()
    return text.strip(), ""


_REGION_QUESTS_TAIL = re.compile(
    r"(?i)^(.*?)[\s/|\\Il1!]*(" + "|".join(re.escape(n).replace(r"\ ", r"\s*") for n in sorted(REGIONS, key=len, reverse=True))
    + r")\s*quests?\s*$")


# "Meeting Point:" as the OCR gives it, also with a stray letter in it ("Meeting g Point") or no space.
_MEETING_POINT = re.compile(r"(?i)^\s*meet\w{0,4}\s*[a-z]?\s*point\s*[:;.,]?")


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip(" :;/|\\")


def parse_breadcrumb(text: str) -> tuple[str | None, str, str, bool]:
    """(region slug, region as read, the list's own name, region has several lists) from the text top left.

    "Mondstadt / Mondstadt Quests"                   -> one list per region: the list is "Mondstadt Quests"
    "Tlalocan: Flower-Feather Clan / Natlan Quests"  -> Natlan's tribes: the list is the tribe
    "Meeting Point: Frostmoon Enclave"               -> Nod-Krai / Snezhnaya: the list is the meeting point"""
    text = text.strip()
    meeting = _MEETING_POINT.match(text)
    if meeting:
        name = _clean(text[meeting.end():])
        region = meeting_point_region(name)
        return region, REGION_NAMES.get(region, ""), name, True
    left, right = split_breadcrumb(text)
    if right and region_slug(left) is None:  # "<tribe> / Natlan Quests" (the region may be unreadable: see parse())
        region = region_in(right)
        return region, REGION_NAMES.get(region, ""), tidy_list_name(_clean(left)), True
    if not right:  # the slash was lost: "<tribe>Natlan Quests"
        m = _REGION_QUESTS_TAIL.match(text)
        if m and _clean(m.group(1)):
            region = region_slug(m.group(2))
            return region, REGION_NAMES.get(region, m.group(2)), tidy_list_name(_clean(m.group(1))), True
    return region_slug(left), left, right, False


def header_boxes(panel: list[Box]) -> tuple[list[Box], str]:
    """The boxes of the "N/M Completion Progress" line and which layout it belongs to. Usually it is top right; on
    a meeting point's list it sits lower, above the first card."""
    top = sorted((b for b in panel if b.y1 < HEADER_BOTTOM and b.x0 > 0.5), key=lambda b: b.x0)
    if any(_is_completion(b) for b in top):
        return top, "classic"
    for b in panel:
        if b.x0 > 0.5 and MEETING_HEADER[0] <= b.y0 and b.y1 <= MEETING_HEADER[1] and _is_completion(b):
            line = [c for c in panel if c.x0 > 0.5 and abs(c.yc - b.yc) < SAME_LINE]
            return sorted(line, key=lambda c: c.x0), "meeting"
    return top, "classic"


def reading_order(boxes: list[Box]) -> list[Box]:
    """Top line first, left to right within a line (a long title can wrap onto a second line)."""
    lines: list[list[Box]] = []
    for b in sorted(boxes, key=lambda b: b.yc):
        if lines and b.yc - lines[-1][0].yc <= 1.5 * SAME_LINE:
            lines[-1].append(b)
        else:
            lines.append([b])
    return [b for line in lines for b in sorted(line, key=lambda b: b.x0)]


def _is_completion(b: Box) -> bool:
    key = norm_key(b.text)
    return "completion" in key or _ratio(key, "completionprogress") >= 0.7


def parse_header(panel: list[Box], crumb: list[Box], book: NameBook) -> tuple[bool, Header | None]:
    top, layout = header_boxes(panel)
    joined = " ".join(b.text for b in top)
    counts = _COUNTS.search(joined)
    completion = any(_is_completion(b) for b in top)
    if not (completion or counts):
        return False, None
    crumb_text = " ".join(b.text for b in reading_order(crumb))
    region, region_text, category, multi = parse_breadcrumb(crumb_text)
    done = total = None
    if counts:
        done, total = int(counts.group(1)), int(counts.group(2))
        if done > total:  # a misread digit: keep nothing rather than something wrong
            done = total = None
    return True, Header(region, region_text, category, done, total, multi, layout, crumb_text)


def _title_line(anchor: Box, panel: list[Box]) -> tuple[str, float]:
    """The anchor box plus any boxes to its right on the same line (a long title can come back in pieces)."""
    parts = [anchor]
    for b in panel:
        if b is not anchor and abs(b.yc - anchor.yc) < SAME_LINE and b.x0 >= anchor.x1 - 0.01 and b.x1 <= STATUS_X1:
            parts.append(b)
    parts.sort(key=lambda b: b.x0)
    return " ".join(b.text for b in parts), min(b.score for b in parts)


def parse_rows(panel: list[Box], region: str | None, book: NameBook,
               pitch: float = CARD_PITCH) -> tuple[list[RowRead], int, list[Gap]]:
    titles, statuses = [], []
    for b in panel:
        if b.y0 < HEADER_BOTTOM:
            continue
        if TITLE_X[0] <= b.x0 <= TITLE_X[1] and not re.fullmatch(r"[\d\s.,]*", b.text) and len(norm_key(b.text)) >= 3:
            titles.append(b)
        elif b.x0 >= STATUS_X0 and b.x1 <= STATUS_X1:
            statuses.append(b)
    rows, skipped = [], 0
    for t in sorted(titles, key=lambda b: b.y0):
        cands = [s for s in statuses if STATUS_DY[0] <= s.yc - t.yc <= STATUS_DY[1]]
        if not cands or t.y0 < LIST_TOP:
            skipped += 1
            continue
        s = min(cands, key=lambda s: s.yc - t.yc)
        if s.y1 > LIST_BOTTOM:
            skipped += 1
            continue
        text, score = _title_line(t, panel)
        m = book.snap(text, region)
        name = m.name or re.sub(r"\s+", " ", text).strip()
        rows.append(RowRead(name, text, m.name is not None, m.ratio, decide_state(s.text, s.rgb), s.text, score, t.yc,
                            m.region if m.name is not None else None))
    return rows, skipped, find_gaps(rows, pitch)


def find_gaps(rows: list[RowRead], pitch: float = CARD_PITCH) -> list[Gap]:
    gaps = []
    for i in range(len(rows) - 1):
        steps = (rows[i + 1].y - rows[i].y) / pitch
        hidden = round(steps) - 1
        if hidden >= 1 and abs(steps - round(steps)) < 0.25:
            gaps.append(Gap(i, i + 1, hidden))
    return gaps


def parse(panel: list[Box], crumb: list[Box], book: NameBook) -> FrameRead:
    is_list, header = parse_header(panel, crumb, book)
    if not is_list:
        return FrameRead()
    rows, skipped, gaps = parse_rows(panel, header.region if header else None, book, header.pitch if header else CARD_PITCH)
    if header is not None and header.region is None:  # breadcrumb unreadable: the quests on the list say where we are
        votes = Counter(r.region for r in rows if r.region)
        if votes:
            top = votes.most_common(1)[0]
            if top[1] >= max(2, len(rows) // 2) or len(votes) == 1:
                header.region, header.region_text = top[0], REGION_NAMES.get(top[0], header.region_text)
    return FrameRead(True, header, rows, skipped, gaps, panel)


# ---- frames ---------------------------------------------------------------------------------------------

def looks_like_list_screen(frame: np.ndarray) -> bool:
    """Cheap pre-check, no OCR: the header strip of the list panel is a dark, plain band. Keeps the (slower)
    text recognition from running on every frame of the open world. Deliberately lenient: a false 'yes' costs
    one OCR pass, a false 'no' would hide the list."""
    h, w = frame.shape[:2]
    band = frame[int(0.012 * h):int(0.08 * h), int(0.53 * w):int(0.97 * w)]
    grey = band.mean(axis=2)
    return float(grey.mean()) < 140.0 and float(grey.std()) < 80.0  # the real list: mean 80, std 45


def read_frame(frame: np.ndarray, engine, book: NameBook) -> FrameRead:
    panel = engine.read(frame, PANEL_CROP)
    for b in panel:
        if b.rgb is None and b.x0 >= STATUS_X0 and b.y0 >= HEADER_BOTTOM:
            b.rgb = sample_glyph_rgb(frame, b)
    # only look for the breadcrumb once the header says this is the list
    top, _ = header_boxes(panel)
    if not any("completion" in norm_key(b.text) or _COUNTS.search(b.text) for b in top):
        return parse(panel, [], book)
    crumb = engine.read(frame, CRUMB_CROP)
    return parse(panel, crumb, book)
