"""Real text recognition on synthetic screenshots. Skipped where the OCR package is not installed."""
import pytest

pytest.importorskip("rapidocr_onnxruntime")

import numpy as np  # noqa: E402

from quest_scanner.ocr import RapidEngine  # noqa: E402
from quest_scanner.reader import CLAIMED, NOT_ACHIEVED, looks_like_list_screen, read_frame  # noqa: E402

from .synthetic import page  # noqa: E402


@pytest.fixture(scope="module")
def engine():
    return RapidEngine()


def bgr(img):
    return np.asarray(img)[:, :, ::-1].copy()


@pytest.mark.parametrize("size", [(2560, 1440), (1920, 1080)])
def test_synthetic_page_is_read(engine, book, size):
    rows = [("Will of Stone", True), ("A Quiet Day in Liyue Harbor", True), ("...What Do Adventurers Do Again?", False)]
    frame = bgr(page("Liyue", "Liyue Quests", "2/56", rows, *size))
    assert looks_like_list_screen(frame)
    fr = read_frame(frame, engine, book)
    assert fr.is_list
    assert (fr.header.region, fr.header.done, fr.header.total) == ("liyue", 2, 56)
    assert [(r.name, r.state) for r in fr.rows] == [
        ("Will of Stone", CLAIMED), ("A Quiet Day in Liyue Harbor", CLAIMED),
        ("...What Do Adventurers Do Again?", NOT_ACHIEVED)]


def test_a_page_that_is_not_a_list(engine, book):
    frame = np.full((1080, 1920, 3), 120, np.uint8)
    assert not read_frame(frame, engine, book).is_list
