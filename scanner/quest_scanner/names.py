"""The closed list of reputation quest names and matching OCR text against it.

The overlay does no fuzzy matching of its own (import format v1), so the scanner has to hand it the canonical
English names. Text that cannot be tied to a name on the list is kept as read, flagged `matched: false`.
"""

from __future__ import annotations

import difflib
import json
import re
from dataclasses import dataclass
from pathlib import Path

REGIONS = {
    # display name in the game -> region slug used in the import file
    "mondstadt": "mondstadt",
    "liyue": "liyue",
    "inazuma": "inazuma",
    "sumeru": "sumeru",
    "fontaine": "fontaine",
    "natlan": "natlan",
    "nod-krai": "nod-krai",
    "nod krai": "nod-krai",
    "snezhnaya": "snezhnaya",
}

REGION_NAMES = {  # as the game writes them
    "mondstadt": "Mondstadt", "liyue": "Liyue", "inazuma": "Inazuma", "sumeru": "Sumeru", "fontaine": "Fontaine",
    "natlan": "Natlan", "nod-krai": "Nod-Krai", "snezhnaya": "Snezhnaya",
}

# Nod-Krai and Snezhnaya have no reputation vendor: their lists hang off "meeting points" ("Meeting Point: Frostmoon
# Enclave"). Only meeting points that were seen in the game are known here; the region of any other one is worked
# out from the quests on its list, and is left out of the file when it cannot be.
MEETING_POINTS = {
    "frostmoon enclave": "nod-krai",
    "clink-clank krumkake craftshop": "nod-krai",
    "the korolevskiy theater": "snezhnaya",
    "huntsman's cabin": "snezhnaya",
}

# Natlan's six tribes, as the game writes them after "<Location>:" in a list's title. Only used to put a misread or
# cut-off tribe name right ("Masters of the" -> "Masters of the Night-Wind"); which list a screen is comes from the
# quests on it, not from this.
TRIBES = (
    "Flower-Feather Clan", "Masters of the Night-Wind", "Scions of the Canopy", "Children of Echoes",
    "Collective of Plenty", "People of the Springs",
)

# Titles at least this similar (0..1, after normalising) count as the same quest.
MATCH_THRESHOLD = 0.88
# If the runner-up is this close the match is ambiguous, unless it is practically exact.
AMBIGUITY_MARGIN = 0.03
EXACT = 0.97

_QUOTES = str.maketrans({"\u2018": "'", "\u2019": "'", "\u201b": "'", "\u201c": '"', "\u201d": '"', "\u2013": "-", "\u2014": "-"})


def norm_key(text: str) -> str:
    """Lowercase, curly quotes to straight, everything but a-z0-9 dropped (spaces too: OCR often loses them)."""
    return re.sub(r"[^a-z0-9]+", "", text.translate(_QUOTES).lower())


def compatible(a: str, b: str) -> bool:
    """Could keys a and b be the same title read with OCR noise? False for what noise does not produce:
    one title being the other plus a tail ("Survey" / "Survey II"), or different digits ("Part 1" / "Part 2").
    Such pairs are different quests, even though they look 95 % alike."""
    if a == b:
        return True
    da, db = re.findall(r"\d", a), re.findall(r"\d", b)
    if da and db and da != db:
        return False
    short, long_ = (a, b) if len(a) <= len(b) else (b, a)
    if short and (long_.startswith(short) or long_.endswith(short)):
        tail = long_[len(short):] if long_.startswith(short) else long_[:len(long_) - len(short)]
        if len(tail) >= 2 or tail in ("i", "v", "x") or tail.isdigit():
            return False
    return True


def region_slug(text: str) -> str | None:
    """'Mondstadt' -> 'mondstadt'. Tolerates small OCR slips; None if nothing on the known list is close."""
    key = re.sub(r"[^a-z\- ]+", "", text.lower()).strip()
    if not key:
        return None
    if key in REGIONS:
        return REGIONS[key]
    best = max(REGIONS, key=lambda k: difflib.SequenceMatcher(None, key, k).ratio())
    return REGIONS[best] if difflib.SequenceMatcher(None, key, best).ratio() >= 0.8 else None


def region_in(text: str) -> str | None:
    """The region named at the end of a list title: 'Natlan Quests' -> 'natlan'."""
    t = re.sub(r"(?i)\s*quests?\b.*$", "", text.strip())  # words after "Quests" are a wrapped title, not the region
    return region_slug(t) if t else None


def meeting_point_region(name: str) -> str | None:
    """Region of a meeting point seen before (the name may carry OCR slips)."""
    key = norm_key(name)
    if not key:
        return None
    best = max(MEETING_POINTS, key=lambda k: difflib.SequenceMatcher(None, key, norm_key(k)).ratio())
    return MEETING_POINTS[best] if difflib.SequenceMatcher(None, key, norm_key(best)).ratio() >= 0.85 else None


@dataclass(frozen=True)
class Match:
    name: str | None  # canonical name, or None when nothing on the list is close enough
    ratio: float
    region: str | None = None  # region whose list the name came from


class NameBook:
    """Per-region closed lists of reputation quest names."""

    def __init__(self, lists: dict[str, list[str]]):
        self.lists = {region: list(names) for region, names in lists.items()}
        self._keys = {region: [(norm_key(n), n) for n in names] for region, names in self.lists.items()}

    @classmethod
    def load(cls, path: str | Path | None = None) -> "NameBook":
        path = Path(path) if path else default_data_path()
        with open(path, encoding="utf-8") as f:
            return cls(json.load(f))

    def _best(self, key: str, regions: list[str]) -> tuple[Match, float]:
        scored = []
        for region in regions:
            for k, name in self._keys.get(region, []):
                if compatible(key, k):
                    scored.append((difflib.SequenceMatcher(None, key, k).ratio(), name, region))
        if not scored:
            return Match(None, 0.0), 0.0
        scored.sort(key=lambda s: -s[0])
        best = scored[0]
        # the runner-up that is a *different* quest (the same name can sit on two regions' lists)
        runner = next((s[0] for s in scored[1:] if s[1] != best[1]), 0.0)
        return Match(best[1], best[0], best[2]), runner

    def snap(self, text: str, region: str | None = None) -> Match:
        """Best canonical name for OCR text. The region's own list first; if the region is unknown or has no
        match, every list is tried (with the same threshold)."""
        key = norm_key(text)
        if len(key) < 3:
            return Match(None, 0.0)
        order = [[region]] if region in self.lists else []
        order.append(list(self.lists))
        best_failed = Match(None, 0.0)
        for regions in order:
            match, runner = self._best(key, regions)
            if match.ratio < MATCH_THRESHOLD:
                if match.ratio > best_failed.ratio:
                    best_failed = Match(None, match.ratio)
                continue
            if match.ratio < EXACT and match.ratio - runner < AMBIGUITY_MARGIN:
                continue
            return match
        return best_failed


def default_data_path() -> Path:
    import sys

    if getattr(sys, "frozen", False):  # PyInstaller bundle
        return Path(getattr(sys, "_MEIPASS", ".")) / "data" / "reputation-quests.json"
    return Path(__file__).resolve().parent.parent / "data" / "reputation-quests.json"


def tribe_name(text: str) -> str | None:
    """The tribe a (possibly garbled or cut-off) name stands for, or None."""
    key = norm_key(text)
    if len(key) < 6:
        return None
    best, best_ratio = None, 0.0
    for t in TRIBES:
        tk = norm_key(t)
        ratio = difflib.SequenceMatcher(None, key, tk).ratio()
        if len(key) >= 8 and tk.startswith(key):  # cut off at the end ("Masters of the")
            ratio = max(ratio, 0.9)
        if ratio > best_ratio:
            best, best_ratio = t, ratio
    return best if best_ratio >= 0.8 else None


def tidy_list_name(name: str) -> str:
    """A list's own name as the game writes it: "Tlalocan:F Flower-Feather Clan" -> "Tlalocan: Flower-Feather
    Clan", "Mictlan:Masters of the" -> "Mictlan: Masters of the Night-Wind". Names that are not a Natlan tribe
    only get their spacing put right."""
    name = re.sub(r"\s+", " ", name).strip(" :;/|\\")
    if ":" not in name:
        return name
    place, _, tail = name.partition(":")
    place, tail = place.strip(), tail.strip()
    tail = re.sub(r"^([A-Za-z])\s+(?=\1)", "", tail, flags=re.IGNORECASE)  # a stray letter before the word it doubles
    tribe = tribe_name(tail)
    return f"{place}: {tribe or tail}" if tail else place
