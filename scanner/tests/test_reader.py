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


def test_unreadable_card_between_two_rows_is_detected(recorded, book):
    panel, crumb = recorded["pages"][0]
    # wipe everything on the third card (title, reward, status)
    cut = [b for b in panel if not (0.44 < b.yc < 0.56)]
    fr = parse(cut, crumb, book)
    assert len(fr.rows) == 4
    assert [(g.above, g.below, g.hidden) for g in fr.gaps] == [(1, 2, 1)]
    assert fr.rows[1].name == "Equivalent Exchange" and fr.rows[2].name == "For a Tomorrow Without Tears"


def test_no_gap_on_an_ordinary_page(recorded, book):
    for panel, crumb in recorded["pages"]:
        assert parse(panel, crumb, book).gaps == []


def test_a_title_returned_in_pieces_is_put_together(book):
    panel = [
        Box(0.53, 0.02, 0.60, 0.06, "2/3"), Box(0.61, 0.03, 0.77, 0.06, "Completion Progress"),
        Box(0.614, 0.20, 0.70, 0.23, "Hereafter:", 0.9),
        Box(0.71, 0.20, 0.85, 0.23, "All Is Well", 0.9),
        Box(0.892, 0.26, 0.946, 0.29, "Not achieved", 0.9, (137, 132, 116)),
    ]
    fr = parse(panel, [Box(0.07, 0.03, 0.27, 0.06, "Liyue / Liyue Quests")], book)
    (row,) = fr.rows
    assert row.name == "Hereafter: All Is Well" and row.matched and row.state == NOT_ACHIEVED


# ---- Natlan's tribes and the meeting points of Nod-Krai / Snezhnaya ----------------------------------------------

from quest_scanner.reader import parse_breadcrumb, reading_order, text_state  # noqa: E402


def test_breadcrumb_of_every_kind_of_list():
    assert parse_breadcrumb("Mondstadt / Mondstadt Quests") == ("mondstadt", "Mondstadt", "Mondstadt Quests", False)
    assert parse_breadcrumb("MondstadtMondstadtQuests")[0] == "mondstadt"  # 720p: slash and spaces lost
    # a tribe: the list is the tribe, the region is after the slash (which the OCR often loses or misreads)
    for text in ("Tlalocan: Flower-Feather Clan / Natlan Quests", "Tlalocan: Flower-Feather Clan Natlan Quests",
                 "Tlalocan: Flower-Feather Clan INatlan Quests"):
        region, region_text, name, multi = parse_breadcrumb(text)
        assert (region, region_text, multi) == ("natlan", "Natlan", True), text
        assert name == "Tlalocan: Flower-Feather Clan", text
    assert parse_breadcrumb("Tlalocan Flower Feather Rclan / Natlay S A") == (None, "", "Tlalocan Flower Feather Rclan", True)
    # a meeting point
    assert parse_breadcrumb("Meeting Point: Frostmoon Enclave") == ("nod-krai", "Nod-Krai", "Frostmoon Enclave", True)
    assert parse_breadcrumb("Meeting Point: Somewhere New") == (None, "", "Somewhere New", True)  # region unknown


def test_a_title_that_wraps_onto_two_lines_is_read_top_line_first():
    boxes = [Box(0.074, 0.062, 0.24, 0.088, "Night-Wind / Natlan Quests"), Box(0.075, 0.025, 0.25, 0.05, "Mictlan: Masters of the")]
    assert " ".join(b.text for b in reading_order(boxes)) == "Mictlan: Masters of the Night-Wind / Natlan Quests"


def test_natlan_title_read_from_the_real_game(meeting):
    text = " ".join(b.text for b in reading_order(meeting["natlan_title"]))
    assert parse_breadcrumb(text) == ("natlan", "Natlan", "Tlalocan: Flower-Feather Clan", True)


def test_not_completed_is_an_open_row():
    assert text_state("Not completed") == NOT_ACHIEVED
    assert text_state("Not Completed") == NOT_ACHIEVED
    assert text_state("Completed") != NOT_ACHIEVED and text_state("Completed") != CLAIMED  # never seen: unknown
    assert text_state("Claimed") == CLAIMED


def test_a_meeting_point_list_is_read(meeting, book):
    fr = parse(*meeting["frostmoon"], book)
    assert fr.is_list
    h = fr.header
    assert (h.region, h.category, h.done, h.total, h.multi, h.layout) == ("nod-krai", "Frostmoon Enclave", 5, 5, True, "meeting")
    assert [r.name for r in fr.rows] == ["The Tale of the Gate Stone", "Gift of the Mirage",
                                         "The Mirrors, the Maze, and the Tsar", "For a Green Island...",
                                         "Echoes of an Unfinished Past"]
    assert all(r.state == CLAIMED and r.matched for r in fr.rows)
    assert fr.gaps == [] and fr.skipped == 0


def test_a_meeting_point_list_with_an_open_row(meeting, book):
    fr = parse(*meeting["clink_clank"], book)
    assert fr.header.category == "Clink-Clank Krumkake Craftshop" and (fr.header.done, fr.header.total) == (4, 5)
    assert [r.state for r in fr.rows] == [NOT_ACHIEVED, CLAIMED, CLAIMED, CLAIMED, CLAIMED]
    assert fr.rows[0].name == "Whisper Beneath the Waves"


def test_a_missed_meeting_point_card_is_seen_with_its_own_card_distance(meeting, book):
    panel, crumb = meeting["frostmoon"]
    fewer = [b for b in panel if b.text not in ("Gift of the Mirage",) or b.y0 > 0.5]
    # drop the second card's title and status: the neighbours are now two cards apart
    second = next(b for b in panel if b.text == "Gift of the Mirage")
    fewer = [b for b in panel if not (abs(b.yc - second.yc) < 0.03 or (b.text == "Claimed" and 0.30 < b.yc < 0.42))]
    fr = parse(fewer, crumb, book)
    assert [(g.above, g.below, g.hidden) for g in fr.gaps] == [(0, 1, 1)]


def test_region_is_taken_from_the_quests_when_the_breadcrumb_is_garbled(meeting, book):
    panel, _ = meeting["frostmoon"]
    garbled = [Box(0.07, 0.03, 0.30, 0.06, "Mee ing Pont: Frostm n Encl")]
    fr = parse(panel, garbled, book)
    assert fr.header.region == "nod-krai"  # all five titles are Nod-Krai quests


# ---- what shay's second run (Natlan, Nod-Krai, Snezhnaya, 0.4.1) showed ---------------------------------------

def _retitled(meeting, key, titles, crumb_text):
    """A recorded meeting point screen with its quest titles and title line replaced (same layout)."""
    panel, _ = meeting[key]
    it = iter(titles)
    swapped = [Box(b.x0, b.y0, b.x1, b.y1, next(it) if 0.55 < b.x0 < 0.7 and b.y0 > 0.19 else b.text, b.score, b.rgb)
               for b in sorted(panel, key=lambda b: b.y0)]
    crumb = [Box(0.074, 0.031, 0.30, 0.058, crumb_text, 0.97)]
    return swapped, crumb


def test_the_garbled_word_meeting_point_is_still_a_meeting_point():
    for text in ("Meeting g Point: The Korolevskiy Theater", "MeetingPoint:The Korolevskiy Theater",
                 "Meeting Point: The Korolevskiy Theater"):
        assert parse_breadcrumb(text) == ("snezhnaya", "Snezhnaya", "The Korolevskiy Theater", True), text
    assert parse_breadcrumb("Meeting Point: Huntsman's Cabin")[0] == "snezhnaya"


def test_a_snezhnaya_meeting_point_gets_its_region_from_its_name_or_from_its_quests(meeting, book):
    titles = ["On One Side a Palace, On the Other a Tomb", "Her Palace Collapses Into the Blizzard", "The Soft Song She Sang",
              "Forested Snowfield", "In the Dwelling of Life"]
    panel, crumb = _retitled(meeting, "frostmoon", titles, "Meeting g Point: The Korolevskiy Theater")
    fr = parse(panel, crumb, book)
    assert fr.header.region == "snezhnaya" and fr.header.category == "The Korolevskiy Theater"
    assert [r.name for r in fr.rows] == titles and all(r.matched for r in fr.rows)
    # a meeting point nobody has listed: the quests say where it is
    panel, crumb = _retitled(meeting, "frostmoon", titles, "Meeting Point: Somewhere Unlisted")
    fr = parse(panel, crumb, book)
    assert fr.header.region == "snezhnaya"


def test_a_tribe_name_cut_short_or_with_a_stray_letter_is_put_right():
    assert parse_breadcrumb("Mictlan:Masters of the / Natlan Quests")[2] == "Mictlan: Masters of the Night-Wind"
    assert parse_breadcrumb("Tlalocan:F Flower-Feather Clan / Natlan Quests")[2] == "Tlalocan: Flower-Feather Clan"
    # the end of a wrapped title after "Quests" does not hide the region
    assert parse_breadcrumb("Mictlan:Masters of the / Natlan Quests Night-Wind")[:2] == ("natlan", "Natlan")
    # a name that is no tribe is only tidied, never replaced
    assert parse_breadcrumb("Somewhere:  Unheard-Of Folk / Natlan Quests")[2] == "Somewhere: Unheard-Of Folk"


def test_the_title_as_read_is_kept_for_the_log(meeting, book):
    panel, crumb = meeting["frostmoon"]
    assert parse(panel, crumb, book).header.crumb == "Meeting Point: Frostmoon Enclave"
