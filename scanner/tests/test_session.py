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
