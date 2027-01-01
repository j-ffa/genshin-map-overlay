import json
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from quest_scanner.names import NameBook  # noqa: E402
from quest_scanner.ocr import Box  # noqa: E402

FIXTURES = Path(__file__).parent / "fixtures"


@pytest.fixture(scope="session")
def book():
    return NameBook.load()


@pytest.fixture(scope="session")
def recorded():
    """Recorded OCR output of the Mondstadt list: 5 pages in scroll order + 4 scrolled frames with cut-off rows."""
    data = json.loads((FIXTURES / "mondstadt-boxes.json").read_text(encoding="utf-8"))

    def conv(frame):
        return [Box.from_json(b) for b in frame["panel"]], [Box.from_json(b) for b in frame["crumb"]]

    return {"pages": [conv(f) for f in data["pages"]], "scrolled": [conv(f) for f in data["scrolled"]]}


class FakeEngine:
    """Hands back recorded boxes instead of running the OCR: panel crops first, then breadcrumb crops."""

    def __init__(self, frames):
        self.frames = list(frames)
        self.i = -1
        self.calls = 0

    def read(self, frame, crop):
        self.calls += 1
        from quest_scanner.reader import CRUMB_CROP, PANEL_CROP

        if crop == PANEL_CROP:
            self.i += 1
            return list(self.frames[self.i % len(self.frames)][0])
        assert crop == CRUMB_CROP
        return list(self.frames[self.i % len(self.frames)][1])


def blank(w=640, h=360, value=0):
    return np.full((h, w, 3), value, np.uint8)


@pytest.fixture(scope="session")
def meeting():
    """Recorded OCR output of two Nod-Krai meeting point lists and of a Natlan tribe's title line (text only)."""
    data = json.loads((FIXTURES / "meeting-point-boxes.json").read_text(encoding="utf-8"))

    def conv(d):
        return [Box.from_json(b) for b in d["panel"]], [Box.from_json(b) for b in d["crumb"]]

    return {"frostmoon": conv(data["frostmoon"]), "clink_clank": conv(data["clink_clank"]),
            "natlan_title": [Box.from_json(b) for b in data["natlan_title_crumb"]]}
