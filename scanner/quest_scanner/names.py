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

# Titles at least this similar (0..1, after normalising) count as the same quest.
MATCH_THRESHOLD = 0.86
# If the runner-up is this close the match is ambiguous, unless it is practically exact.
AMBIGUITY_MARGIN = 0.03
EXACT = 0.97

_QUOTES = str.maketrans({"\u2018": "'", "\u2019": "'", "\u201b": "'", "\u201c": '"', "\u201d": '"', "\u2013": "-", "\u2014": "-"})


def norm_key(text: str) -> str:
    """Lowercase, curly quotes to straight, everything but a-z0-9 dropped (spaces too: OCR often loses them)."""
    return re.sub(r"[^a-z0-9]+", "", text.translate(_QUOTES).lower())


def region_slug(text: str) -> str | None:
    """'Mondstadt' -> 'mondstadt'. Tolerates small OCR slips; None if nothing on the known list is close."""
    key = re.sub(r"[^a-z\- ]+", "", text.lower()).strip()
    if not key:
        return None
    if key in REGIONS:
        return REGIONS[key]
    best = max(REGIONS, key=lambda k: difflib.SequenceMatcher(None, key, k).ratio())
    return REGIONS[best] if difflib.SequenceMatcher(None, key, best).ratio() >= 0.8 else None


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
