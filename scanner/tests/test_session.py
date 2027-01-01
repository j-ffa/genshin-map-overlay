from quest_scanner.reader import CLAIMED, NOT_ACHIEVED, OTHER, FrameRead, Header, RowRead, parse
from quest_scanner.session import Session


def frame(rows, done=2, total=3, region="liyue", rtext="Liyue", cat="Liyue Quests"):
    return FrameRead(True, Header(region, rtext, cat, done, total), rows)


def row(name, state=CLAIMED, matched=True, raw=None, score=0.9, y=0.0):
    return RowRead(name, raw or name, matched, 1.0 if matched else 0.0, state, "x", score, y)


def test_whole_mondstadt_list_completes_and_checks_out(recorded, book):
    s = Session()
    events = []
    for panel, crumb in recorded["pages"]:
        events += s.add(parse(panel, crumb, book))
    (lst,) = s.lists.values()
    assert len(lst.believed_rows()) == 25 and lst.done_rows == 23
    assert lst.complete and lst.checks_out
    assert [e.kind for e in events].count("list-started") == 1
    assert events[-1].kind == "complete" and "matches the game's 23/25" in events[-1].text


def test_incomplete_list_reports_progress(recorded, book):
    s = Session()
    events = s.add(parse(*recorded["pages"][1], book))
    (lst,) = s.lists.values()
    assert not lst.complete and len(lst.believed_rows()) == 5
    assert "5 of 25 rows read" in events[-1].text


def test_mismatch_with_header_is_reported_not_hidden():
    s = Session()
    s.add(frame([row("A"), row("B"), row("C", NOT_ACHIEVED)], done=3, total=3))  # game says 3/3, only 2 read as claimed
    (lst,) = s.lists.values()
    assert lst.complete and not lst.checks_out
    from quest_scanner.session import describe

    assert "2 claimed against the game's 3/3" in describe(lst)


def test_unfamiliar_status_is_unknown_never_done():
    s = Session()
    s.add(frame([row("A", OTHER), row("B")]))
    (lst,) = s.lists.values()
    states = {r.name: r.state() for r in lst.believed_rows()}
    assert states == {"A": "unknown", "B": "done"}


def test_status_votes_across_frames():
    s = Session()
    for st in (CLAIMED, CLAIMED, NOT_ACHIEVED):  # one blurry frame misreads
        s.add(frame([row("A", st)]))
    (lst,) = s.lists.values()
    (a,) = lst.believed_rows()
    assert a.state() == "done" and a.conflicting
    s.add(frame([row("A", NOT_ACHIEVED)]))  # 2 against 2: no longer sure
    assert a.state() == "unknown"


def test_unmatched_rows_need_two_sightings_or_a_confident_one():
    s = Session()
    s.add(frame([row("Qwxz Blorf", matched=False, score=0.6)]))
    (lst,) = s.lists.values()
    assert lst.believed_rows() == []
    s.add(frame([row("Qwxz  Blorf", matched=False, score=0.6)]))  # same text again (spacing differs): believed now
    assert [r.name for r in lst.believed_rows()] == ["Qwxz Blorf"]
    s.add(frame([row("Another Unknown", matched=False, score=0.95)]))  # one clear reading is enough
    assert {r.name for r in lst.believed_rows()} == {"Qwxz Blorf", "Another Unknown"}


def test_an_unknown_title_read_differently_each_time_is_still_one_row():
    s = Session()
    for text in ("Omnipresence over Mortals", "Omnipresence over Morta1s", "Omnipresenceover Mortals", "Omnipresence ovr Mortals"):
        s.add(frame([row(text, matched=False, raw=text, score=0.7)]))
    (lst,) = s.lists.values()
    assert len(lst.believed_rows()) == 1 and lst.believed_rows()[0].sightings == 4


def test_two_rows_of_one_frame_are_never_one_row():
    s = Session()
    # both came out as "Will of Stone" (the second is an unlisted look-alike): two rows, not one
    a = row("Will of Stone", raw="Will of Stone")
    b = row("Will of Stone", raw="Will of Stone Again", score=0.8)
    b.ratio = 0.88
    s.add(frame([a, b]))
    s.add(frame([a, b]))
    (lst,) = s.lists.values()
    assert len(lst.believed_rows()) == 2 and s.collisions == 2
    assert {r.name for r in lst.believed_rows()} == {"Will of Stone", "Will of Stone Again"}


def test_unlisted_sequel_is_not_merged_into_the_listed_quest(book):
    from quest_scanner.names import NameBook

    short = NameBook({"mondstadt": ["The Great Mountain Survey"]})
    m = short.snap("The Great Mountain Survey II", "mondstadt")
    assert m.name is None  # not snapped
    s = Session()
    for _ in range(2):
        s.add(frame([row("The Great Mountain Survey"), row("The Great Mountain Survey II", matched=False, score=0.95)],
                    region="mondstadt", rtext="Mondstadt", cat="Mondstadt Quests"))
    (lst,) = s.lists.values()
    assert len(lst.believed_rows()) == 2


def test_wobbling_breadcrumb_stays_one_list():
    s = Session()
    s.add(frame([row("A")], cat="Liyue Quests"))
    s.add(frame([row("B")], cat="LiyueQuests"))
    s.add(frame([row("C")], region=None, rtext="Qwxz", cat="Liyue Quests"))
    assert len(s.lists) == 2  # an unrecognised region is a list of its own, never merged into a known one
    known = [l for l in s.lists.values() if l.region == "liyue"]
    assert len(known) == 1 and len(known[0].believed_rows()) == 2


def test_two_lists_of_one_region_stay_apart():
    s = Session()
    s.add(frame([row("A")], region="natlan", rtext="Natlan", cat="Natlan Quests", done=1, total=1))
    s.add(frame([row("B")], region="natlan", rtext="Natlan", cat="Tribal Chronicles: Masters of the Night-Wind", done=1, total=1))
    assert len(s.lists) == 2


def test_header_total_taken_from_the_most_common_reading():
    s = Session()
    for d, t in [(3, 5), (3, 5), (8, 5)]:
        s.add(frame([row("A")], done=d, total=t))
    (lst,) = s.lists.values()
    assert lst.header_counts() == (3, 5)


# ---- what is missing --------------------------------------------------------------------------------------

from quest_scanner.names import NameBook  # noqa: E402
from quest_scanner.reader import Gap  # noqa: E402
from quest_scanner.session import describe, missing_report  # noqa: E402

BOOK = NameBook({"liyue": ["Will of Stone", "Blackcliff Woes", "The Ocean Pearl", "Snapshots"]})


def test_missing_report_names_the_unread_card_and_unseen_known_quests():
    s = Session()
    fr = frame([row("Will of Stone", y=0.2), row("The Ocean Pearl", y=0.5)], done=1, total=4)
    fr.gaps = [Gap(0, 1, 1)]
    s.add(fr)
    (lst,) = s.lists.values()
    report = "\n".join(missing_report(lst, BOOK))
    assert "2 of the game's 4 rows still not read" in report
    assert 'between "Will of Stone" and "The Ocean Pearl"' in report
    assert '"Blackcliff Woes", "Snapshots"' in report


def test_an_unread_card_is_resolved_once_a_later_frame_shows_what_stands_below():
    s = Session()
    fr = frame([row("Will of Stone", y=0.2), row("The Ocean Pearl", y=0.5)], done=1, total=3)
    fr.gaps = [Gap(0, 1, 1)]
    s.add(fr)
    (lst,) = s.lists.values()
    assert lst.unresolved_gaps() == [("Will of Stone", "The Ocean Pearl", 1)]
    s.add(frame([row("Will of Stone", y=0.2), row("Blackcliff Woes", y=0.35), row("The Ocean Pearl", y=0.5)], done=1, total=3))
    assert lst.unresolved_gaps() == []
    assert lst.complete


def test_missing_report_when_too_many_rows():
    s = Session()
    s.add(frame([row("Will of Stone"), row("Odd One", matched=False, score=0.95)], done=1, total=1))
    (lst,) = s.lists.values()
    report = "\n".join(missing_report(lst, BOOK))
    assert "1 more rows than the game's 1" in report and '"Odd One"' in report
    assert "read two different ways" in describe(lst)


def test_new_rows_are_announced_by_name():
    s = Session()
    events = s.add(frame([row("Will of Stone"), row("Blackcliff Woes", NOT_ACHIEVED)], done=1, total=4))
    rows = [e.text for e in events if e.kind == "row"]
    assert rows == ["+ Will of Stone  [claimed]", "+ Blackcliff Woes  [not achieved]"]  # screen order
    assert [e.text for e in s.add(frame([row("Will of Stone")], done=1, total=4)) if e.kind == "row"] == []


# ---- a title that stands on two rows ------------------------------------------------------------------------

def view(*rows, **kw):
    """A frame whose rows are (name, state) and stand one card apart."""
    return frame([row(n, st, y=0.15 + 0.1533 * i) for i, (n, st) in enumerate(rows)], **kw)


def test_a_repeated_title_is_two_rows_told_apart_by_their_neighbours():
    s = Session()
    s.add(view(("Overstretched", CLAIMED), ("Treasure Lost", CLAIMED), ("The Tree", CLAIMED), ("Old Tastes", CLAIMED), ("Chi", CLAIMED), done=5, total=7))
    s.add(view(("Chi", CLAIMED), ("Treasure Lost", NOT_ACHIEVED), ("A Provisional", CLAIMED), ("Big Business", CLAIMED), done=5, total=7))
    (lst,) = s.lists.values()
    twice = [r for r in lst.believed_rows() if r.base == "Treasure Lost"]
    assert len(twice) == 2
    assert {r.occurrence for r in twice} == {1, 2}
    assert sorted(r.state() for r in twice) == ["done", "open"]  # each row keeps its own status
    assert len(lst.believed_rows()) == 8  # 6 other rows + 2


def test_a_repeated_title_seen_only_at_the_edge_of_views_is_still_two_rows():
    """The first readings of both rows have one neighbour only (the card on the other side is cut off). They must
    not be taken for two rows too early, nor be mixed up, however the views come."""
    T = "Treasure Lost"
    a = view(("Overstretched", CLAIMED), (T, CLAIMED), done=3, total=6)  # row 1 at the bottom of a view
    b = view((T, NOT_ACHIEVED), ("A Provisional", CLAIMED), done=3, total=6)  # row 2 at the top of a view
    c = view(("Chi", CLAIMED), (T, NOT_ACHIEVED), ("A Provisional", CLAIMED), done=3, total=6)
    d = view(("Overstretched", CLAIMED), (T, CLAIMED), ("The Tree", CLAIMED), done=3, total=6)

    def rows_of(s):
        (lst,) = s.lists.values()
        return [r for r in lst.believed_rows() if r.base == T]

    s = Session()
    s.add(a)
    s.add(b)
    assert len(rows_of(s)) == 1  # nothing says yet that these are two rows
    s.add(c)
    assert len(rows_of(s)) == 2  # row 2 shows both its neighbours, and row 1 has another one above it
    s.add(d)
    assert len(rows_of(s)) == 2
    assert sorted(r.state() for r in rows_of(s)) == ["done", "open"]  # each row kept its own status
    # the same readings in any other order end the same way
    for order in ([d, c, b, a], [b, d, a, c], [c, a, d, b], [a, d, b, c, a, b]):
        s = Session()
        for fr in order:
            s.add(fr)
        assert len(rows_of(s)) == 2, [r.id for r in rows_of(s)]
        assert sorted(r.state() for r in rows_of(s)) == ["done", "open"]


def test_a_title_that_stands_once_is_not_split_by_views_that_show_different_neighbours():
    s = Session()
    s.add(view(("E", CLAIMED), ("F", CLAIMED), ("G", CLAIMED), total=7))  # E at the top: nothing above it
    s.add(view(("C", CLAIMED), ("D", CLAIMED), ("E", CLAIMED), total=7))  # E at the bottom: nothing below it
    (lst,) = s.lists.values()
    assert len([r for r in lst.believed_rows() if r.base == "E"]) == 1
    assert len(lst.believed_rows()) == 5


def test_each_row_of_a_repeated_title_is_recognised_on_later_frames():
    s = Session()
    a = view(("Overstretched", CLAIMED), ("Treasure Lost", CLAIMED), ("The Tree", CLAIMED), done=5, total=9)
    b = view(("Chi", CLAIMED), ("Treasure Lost", CLAIMED), ("A Provisional", CLAIMED), done=5, total=9)
    for fr in (a, b, a, b, a, view(("Treasure Lost", CLAIMED), ("The Tree", CLAIMED), done=5, total=9),
               view(("Chi", CLAIMED), ("Treasure Lost", CLAIMED), done=5, total=9)):
        s.add(fr)
    (lst,) = s.lists.values()
    assert len([r for r in lst.believed_rows() if r.base == "Treasure Lost"]) == 2  # no third row appears


def test_two_exact_rows_with_one_title_in_one_frame_are_two_rows():
    s = Session()
    s.add(view(("Same Title", CLAIMED), ("Same Title", NOT_ACHIEVED), ("Other", CLAIMED), done=2, total=3))
    (lst,) = s.lists.values()
    assert len(lst.believed_rows()) == 3 and s.collisions == 0
    assert lst.complete


def test_repeated_title_is_written_once_per_row(tmp_path):
    from quest_scanner.exportfile import build_document, save

    s = Session()
    s.add(view(("Overstretched", CLAIMED), ("Treasure Lost", CLAIMED), ("The Tree", CLAIMED), done=3, total=5))
    s.add(view(("Chi", CLAIMED), ("Treasure Lost", NOT_ACHIEVED), ("A Provisional", CLAIMED), done=3, total=5))
    doc = build_document(s)
    tl = [q for q in doc["quests"] if q["name"] == "Treasure Lost"]
    assert sorted((q["occurrence"], q["status"]) for q in tl) == [(1, "done"), (2, "open")]
    assert all("occurrence" not in q for q in doc["quests"] if q["name"] != "Treasure Lost")
    # a later run replaces both rows and does not pile up
    out = tmp_path / "q.json"
    save(s, out)
    doc2 = save(s, out)
    assert len([q for q in doc2["quests"] if q["name"] == "Treasure Lost"]) == 2


# ---- scrolling past rows ------------------------------------------------------------------------------------

def test_a_view_that_shares_no_quest_with_the_previous_one_is_flagged():
    s = Session()
    s.add(view(("A", CLAIMED), ("B", CLAIMED), ("C", CLAIMED), total=10))
    events = s.add(view(("D", CLAIMED), ("E", CLAIMED), ("F", CLAIMED), total=10))
    jumps = [e for e in events if e.kind == "jump"]
    assert len(jumps) == 1 and '"A" ... "C"' in jumps[0].text and '"D" ... "F"' in jumps[0].text
    (lst,) = s.lists.values()
    assert len(lst.unresolved_jumps()) == 1
    assert "Never seen together" in "\n".join(missing_report(lst))


def test_overlapping_views_are_fine():
    s = Session()
    s.add(view(("A", CLAIMED), ("B", CLAIMED), ("C", CLAIMED), total=10))
    events = s.add(view(("C", CLAIMED), ("D", CLAIMED), ("E", CLAIMED), total=10))
    assert not [e for e in events if e.kind == "jump"]
    (lst,) = s.lists.values()
    assert lst.unresolved_jumps() == []


def test_a_jump_is_resolved_when_a_later_view_bridges_it():
    s = Session()
    s.add(view(("A", CLAIMED), ("B", CLAIMED), ("C", CLAIMED), total=10))
    s.add(view(("E", CLAIMED), ("F", CLAIMED), ("G", CLAIMED), total=10))
    (lst,) = s.lists.values()
    assert len(lst.unresolved_jumps()) == 1
    s.add(view(("C", CLAIMED), ("D", CLAIMED), ("E", CLAIMED), total=10))  # shows C-D-E: nothing hides between C and E
    assert lst.unresolved_jumps() == []


def test_scrolling_back_up_is_checked_the_same_way():
    s = Session()
    s.add(view(("D", CLAIMED), ("E", CLAIMED), total=10))
    events = s.add(view(("A", CLAIMED), ("B", CLAIMED), total=10))
    assert [e.kind for e in events if e.kind == "jump"] == ["jump"]


def test_no_jump_warning_once_the_list_is_complete():
    s = Session()
    s.add(view(("A", CLAIMED), ("B", CLAIMED), total=4))
    events = s.add(view(("C", CLAIMED), ("D", CLAIMED), total=4))
    assert not [e for e in events if e.kind == "jump"]  # 4 of 4 rows: nothing left to find


def test_log_is_on_disk_after_every_frame(tmp_path):
    from quest_scanner.scanlog import ScanLog

    path = tmp_path / "x.log"
    log = ScanLog(path)
    log.frame(view(("A", CLAIMED), total=4), "")
    assert "list" in path.read_text(encoding="utf-8")  # readable while the scanner is still running
    log.close()


def test_another_screen_with_a_progress_header_is_not_a_list():
    s = Session()
    fr = frame([], done=57, total=200)
    fr.header.region, fr.header.region_text, fr.header.category = None, "Cha", ""
    assert s.add(fr) == []
    assert s.lists == {} and not s.anything()


# ---- regions with several lists: Natlan's tribes, meeting points ---------------------------------------------

def tribe(rows, crumb, done, total, region="natlan", rtext="Natlan"):
    return FrameRead(True, Header(region, rtext, crumb, done, total, multi=True), rows)


def test_a_tribe_whose_name_is_misread_stays_one_list():
    s = Session()
    a = [row("Guns and Wings"), row("Every Aspect of a Warrior"), row("The Night Before the Trial")]
    for crumb in ("Tlalocan: Flower-Feather Clan", "Tlalocan F Flower Feather Clan", "Tlalocan Flower Feather Rclan",
                  "Tlalocan: Flower-Feather Clan", "Tlalocan Flower Feather Clan A"):
        s.add(tribe(a, crumb, 3, 5))
    assert len(s.lists) == 1
    (lst,) = s.lists.values()
    assert lst.category == "Tlalocan: Flower-Feather Clan"  # the reading the others are closest to


def test_the_quests_decide_which_tribe_when_the_name_is_garbled():
    s = Session()
    flower = [row("Guns and Wings"), row("Every Aspect of a Warrior")]
    night = [row("Calling from the Masters of the Night-Wind"), row("Legendary \"Color\""), row("Ardent Land of Plenty")]
    s.add(tribe(flower, "Tlalocan: Flower-Feather Clan", 2, 5))
    s.add(tribe(night, "Mictlan: Masters of the Night-Wind", 3, 4))
    # names read as nonsense, from a frame that the region cannot be read from either
    s.add(tribe(night + [row("Orchard Repose")], "Night Wind Mictlan Masters Of The", 3, 4, region=None, rtext=""))
    s.add(tribe(flower, "Tlalocan Flower Feather Rclan", 2, 5, region=None, rtext=""))
    assert len(s.lists) == 2
    by_name = {l.category: len(l.believed_rows()) for l in s.lists.values()}
    assert by_name == {"Tlalocan: Flower-Feather Clan": 2, "Mictlan: Masters of the Night-Wind": 4}


def test_two_tribes_with_similar_names_are_two_lists():
    s = Session()
    s.add(tribe([row("A")], "Huitztlan: Children of Echoes", 1, 3))
    s.add(tribe([row("B")], "Huitztlan: Scions of the Canyon", 1, 3))
    assert len(s.lists) == 2


def test_a_meeting_point_is_its_own_list_and_needs_no_known_names():
    s = Session()
    s.add(tribe([row("Whisper", matched=False), row("Tale", matched=False)], "Clink-Clank Krumkake Craftshop", 1, 2,
                region="nod-krai", rtext="Nod-Krai"))
    s.add(tribe([row("Gate Stone", matched=False)], "Frostmoon Enclave", 1, 1, region="nod-krai", rtext="Nod-Krai"))
    assert sorted(l.label for l in s.lists.values()) == ["Nod-Krai / Clink-Clank Krumkake Craftshop", "Nod-Krai / Frostmoon Enclave"]


def test_known_quests_not_seen_yet_is_not_offered_for_lists_that_split_a_region(book):
    from quest_scanner.session import missing_report

    s = Session()
    s.add(tribe([row("Guns and Wings")], "Tlalocan: Flower-Feather Clan", 1, 5))
    (lst,) = s.lists.values()
    assert not [l for l in missing_report(lst, book) if "not seen yet" in l]
    s2 = Session()
    s2.add(frame([row("Windrise, Windfall")], done=1, total=5, region="mondstadt", rtext="Mondstadt", cat="Mondstadt Quests"))
    (m,) = s2.lists.values()
    assert [l for l in missing_report(m, book) if "not seen yet" in l]  # ordinary regions still get it


def test_export_of_tribes_and_meeting_points(tmp_path):
    from quest_scanner.exportfile import build_document

    s = Session()
    s.add(tribe([row("A1"), row("A2", NOT_ACHIEVED)], "Tlalocan: Flower-Feather Clan", 1, 2))
    s.add(tribe([row("B1", matched=False)], "Frostmoon Enclave", 1, 1, region="nod-krai", rtext="Nod-Krai"))
    s.add(tribe([row("C1", matched=False)], "Somewhere New", 1, 1, region=None, rtext=""))  # region not known
    doc = build_document(s)
    assert {(r["region"], r["list"], r["done"], r["total"]) for r in doc["regions"]} == {
        ("natlan", "Tlalocan: Flower-Feather Clan", 1, 2), ("nod-krai", "Frostmoon Enclave", 1, 1)}
    by = {q["name"]: q for q in doc["quests"]}
    assert by["A1"]["region"] == "natlan" and by["B1"]["region"] == "nod-krai"
    assert "region" not in by["C1"]  # never a made-up region


# ---- shay's second run (0.4.1): stray screens and Snezhnaya --------------------------------------------------

def test_a_header_with_no_rows_is_never_a_list():
    """The big map in Natlan says "Natlan: Tablet of Tona" and carries a "34/200" counter."""
    s = Session()
    fr = frame([], done=34, total=200, region="natlan", rtext="Natlan", cat=":Tablet of Tona")
    assert s.add(fr) == [] and s.lists == {} and not s.anything()
    s.add(tribe([row("Guns and Wings")], "Tlalocan: Flower-Feather Clan", 1, 5))
    s.add(frame([], done=34, total=200, region="natlan", rtext="Natlan", cat=":Tablet of Tona O"))
    assert len(s.lists) == 1  # the real list is not joined by it, nor is a second one made
    (lst,) = s.lists.values()
    assert lst.header_counts() == (1, 5)


def test_snezhnaya_meeting_points_are_exported_with_their_region():
    from quest_scanner.exportfile import build_document

    s = Session()
    s.add(tribe([row("On One Side a Palace, On the Other a Tomb"), row("The Soft Song She Sang")], "The Korolevskiy Theater", 2, 2,
                region="snezhnaya", rtext="Snezhnaya"))
    s.add(tribe([row("Forested Snowfield", NOT_ACHIEVED), row("In the Dwelling of Life")], "Huntsman's Cabin", 1, 2,
                region="snezhnaya", rtext="Snezhnaya"))
    doc = build_document(s)
    assert {(r["region"], r["list"], r["done"], r["total"]) for r in doc["regions"]} == {
        ("snezhnaya", "The Korolevskiy Theater", 2, 2), ("snezhnaya", "Huntsman's Cabin", 1, 2)}
    assert all(q["region"] == "snezhnaya" for q in doc["quests"])
