"""The parsing of recorded OCR output (no OCR models needed)."""
import numpy as np

from quest_scanner.ocr import Box
from quest_scanner.reader import CLAIMED, NOT_ACHIEVED, looks_like_list_screen, parse, parse_header, split_breadcrumb

PAGE_NAMES = [
    ["Mondstadt and Its Archon", "Equivalent Exchange", "The Outlander Who Caught the Wind",
     "For a Tomorrow Without Tears", "Song of the Dragon and Freedom"],
    ["Flighty Flora... and Flora", "Windrise, Windfall", "Question and Answer", "Lingering Malady", "Thief-Catcher"],
    ["After the Storm", "Cleanup At Dawn", "In the Aftermath", "Break the Sword Cemetery Seal", "Time and Wind"],
    ["In the Mountains", "The Festering Fang", "The Great Mountain Survey", "The Great Mountain Survey II", "Ah, Fresh Meat!"],
    ["A Land Entombed", "Lost in the Snow", "A Long Day in the Mountains", "Forest Boar Pauses for the Bloom",
     "Winds Beneath the Tower of Silence"],
]


def test_each_recorded_page_reads_five_rows(recorded, book):
    for (panel, crumb), names in zip(recorded["pages"], PAGE_NAMES):
        fr = parse(panel, crumb, book)
        assert fr.is_list
        assert [r.name for r in fr.rows] == names
        assert all(r.matched for r in fr.rows)
        assert fr.skipped == 0


def test_header_and_states(recorded, book):
    panel, crumb = recorded["pages"][0]
    fr = parse(panel, crumb, book)
    assert (fr.header.region, fr.header.category) == ("mondstadt", "Mondstadt Quests")
    assert (fr.header.done, fr.header.total) == (23, 25)
    assert [r.state for r in fr.rows] == [NOT_ACHIEVED, NOT_ACHIEVED, CLAIMED, CLAIMED, CLAIMED]


def test_cut_off_rows_are_left_for_the_next_scroll(recorded, book):
    allowed = {n for page in PAGE_NAMES for n in page}
    for panel, crumb in recorded["scrolled"]:
        fr = parse(panel, crumb, book)
        assert fr.is_list
        assert fr.skipped >= 1  # at least one card is cut by the top or bottom edge of the list
        for r in fr.rows:  # whatever is read is a real quest with its real state
            assert r.name in allowed and r.matched
            expected = NOT_ACHIEVED if r.name in ("Mondstadt and Its Archon", "Equivalent Exchange") else CLAIMED
            assert r.state == expected


def test_other_screens_are_not_lists(book):
    world = [Box(0.05, 0.9, 0.2, 0.93, "Show/Hide", 0.9), Box(0.9, 0.05, 0.97, 0.08, "12", 0.9)]
    assert parse(world, [], book).is_list is False
    assert parse([], [], book).is_list is False


def test_misread_header_counts_are_dropped(book):
    boxes = [Box(0.53, 0.02, 0.60, 0.06, "35/25", 0.8), Box(0.61, 0.03, 0.77, 0.06, "Completion Progress", 0.9)]
    ok, header = parse_header(boxes, [Box(0.07, 0.03, 0.27, 0.06, "Liyue / Liyue Quests")], book)
    assert ok and header.region == "liyue"
    assert header.done is None and header.total is None  # done > total cannot be right


def test_header_gate_survives_garbled_words(book):
    boxes = [Box(0.53, 0.02, 0.60, 0.06, "23/25", 0.8), Box(0.61, 0.03, 0.77, 0.06, "Compltion Progres", 0.6)]
    ok, header = parse_header(boxes, [], book)
    assert ok and (header.done, header.total) == (23, 25)
    assert header.region is None  # no breadcrumb read: the list still counts, the region is unknown


def test_breadcrumb_variants():
    assert split_breadcrumb("Mondstadt / Mondstadt Quests") == ("Mondstadt", "Mondstadt Quests")
    assert split_breadcrumb("MondstadtMondstadtQuests") == ("Mondstadt", "MondstadtQuests")
    assert split_breadcrumb("Natlan/Tribal Chronicles") == ("Natlan", "Tribal Chronicles")
    assert split_breadcrumb("Nod Krai Nod KraiQuests")[0] == "Nod Krai"


def test_unknown_title_is_kept_as_read(book):
    panel = [
        Box(0.53, 0.02, 0.60, 0.06, "2/3"), Box(0.61, 0.03, 0.77, 0.06, "Completion Progress"),
        Box(0.614, 0.20, 0.78, 0.23, "A Quest Nobody Listed", 0.9),
        Box(0.892, 0.26, 0.946, 0.29, "Claimed", 0.9, (117, 204, 114)),
    ]
    fr = parse(panel, [Box(0.07, 0.03, 0.27, 0.06, "Liyue / Liyue Quests")], book)
    (row,) = fr.rows
    assert not row.matched and row.name == "A Quest Nobody Listed" and row.state == CLAIMED


def test_prefilter():
    h, w = 360, 640
    dark_plain = np.full((h, w, 3), 50, np.uint8)
    assert looks_like_list_screen(dark_plain)
    rng = np.random.default_rng(1)
    busy_bright = rng.integers(60, 255, (h, w, 3), dtype=np.uint8)
    assert not looks_like_list_screen(busy_bright)
    bright_plain = np.full((h, w, 3), 220, np.uint8)
    assert not looks_like_list_screen(bright_plain)
