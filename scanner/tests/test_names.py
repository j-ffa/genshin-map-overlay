from quest_scanner.names import NameBook, norm_key, region_slug


def test_norm_key_ignores_case_quotes_and_spacing():
    assert norm_key("Flighty Flora... and Flora") == norm_key("Flighty Flora...and  Flora")
    assert norm_key("Don\u2019t Go") == norm_key("don't go")


def test_region_slug():
    assert region_slug("Mondstadt") == "mondstadt"
    assert region_slug("Mondstact") == "mondstadt"
    assert region_slug("Nod-Krai") == "nod-krai"
    assert region_slug("Nod Krai") == "nod-krai"
    assert region_slug("Quests") is None
    assert region_slug("") is None


def test_snap_exact_and_damaged(book):
    assert book.snap("Windrise, Windfall", "mondstadt").name == "Windrise, Windfall"
    assert book.snap("Windrise,Windfall", "mondstadt").name == "Windrise, Windfall"  # lost space
    assert book.snap("CleanupAt Dawn", "mondstadt").name == "Cleanup At Dawn"
    assert book.snap("Lost in the Snovv", "mondstadt").name == "Lost in the Snow"  # w -> vv


def test_snap_rejects_unknown_text(book):
    assert book.snap("Completely Different Words Here", "mondstadt").name is None
    assert book.snap("ab", "mondstadt").name is None  # too short to mean anything


def test_snap_does_not_confuse_similar_quests(book):
    # The two Great Mountain Surveys differ by a numeral: both must stay what they are
    assert book.snap("The Great Mountain Survey", "mondstadt").name == "The Great Mountain Survey"
    assert book.snap("The Great Mountain Survey II", "mondstadt").name == "The Great Mountain Survey II"


def test_region_list_first_then_all():
    b = NameBook({"liyue": ["Another Horizon of Adventure", "Will of Stone"], "fontaine": ["Another Horizon of Adventure"]})
    m = b.snap("Another Horizon of Adventure", "fontaine")
    assert (m.name, m.region) == ("Another Horizon of Adventure", "fontaine")
    # region unknown: the same name is on two lists, which is not ambiguity (same quest name)
    assert b.snap("Another Horizon of Adventure", None).name == "Another Horizon of Adventure"
    # region known but the name lives elsewhere: found on the other list
    assert b.snap("Will of Stone", "fontaine").name == "Will of Stone"


def test_ambiguous_near_match_is_not_snapped():
    b = NameBook({"x": ["The Silent Garden Path", "The Silent Garden Pass"]})
    assert b.snap("The Silent Garden Pa", "x").name is None  # equally close to both
    assert b.snap("The Silent Garden Path", "x").name == "The Silent Garden Path"


def test_a_longer_or_numbered_title_is_a_different_quest():
    b = NameBook({"x": ["The Great Mountain Survey", "Hereafter Part 1", "Snow"]})
    assert b.snap("The Great Mountain Survey II", "x").name is None  # tail "II"
    assert b.snap("The Great Mountain Survey III", "x").name is None
    assert b.snap("Hereafter Part 2", "x").name is None  # other digit
    assert b.snap("Hereafter Part l", "x").name == "Hereafter Part 1"  # a misread digit is still noise
    assert b.snap("The Great Mountain Surveys", "x").name == "The Great Mountain Survey"  # one stray letter


def test_archon_quest_chapters_read_in_the_real_game_are_on_the_list(book):
    for region, title in (("inazuma", "Omnipresence Over Mortals"), ("inazuma", "Stillness,the Sublimation of Shadow"),
                          ("sumeru", "Akasha Pulses, the Kalpa Flame Rises"), ("sumeru", "Dreams, Emptiness, Deception")):
        m = book.snap(title, region)
        assert m is not None and m.ratio >= 0.9, title
    assert book.snap("Stillness,the Sublimation of Shadow", "inazuma").name == "Stillness, the Sublimation of Shadow"


def test_tribe_names_are_recognised_from_fragments():
    from quest_scanner.names import tidy_list_name, tribe_name

    assert tribe_name("Masters of the") == "Masters of the Night-Wind"
    assert tribe_name("Flower Feather Rclan") == "Flower-Feather Clan"
    assert tribe_name("Mondstadt Quests") is None and tribe_name("Clan") is None
    assert tidy_list_name("Tlalocan:F Flower-Feather Clan") == "Tlalocan: Flower-Feather Clan"
    assert tidy_list_name("Frostmoon Enclave") == "Frostmoon Enclave"  # no colon: nothing to put right


def test_the_seen_snezhnaya_meeting_points_are_known():
    from quest_scanner.names import meeting_point_region

    assert meeting_point_region("The Korolevskiy Theater") == "snezhnaya"
    assert meeting_point_region("Huntsmans Cabin") == "snezhnaya"
    assert meeting_point_region("Somewhere Else") is None
