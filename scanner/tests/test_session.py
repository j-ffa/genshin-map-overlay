from quest_scanner.reader import CLAIMED, NOT_ACHIEVED, OTHER, FrameRead, Header, RowRead, parse
from quest_scanner.session import Session


def frame(rows, done=2, total=3, region="liyue", rtext="Liyue", cat="Liyue Quests"):
    return FrameRead(True, Header(region, rtext, cat, done, total), rows)


def row(name, state=CLAIMED, matched=True, raw=None):
    return RowRead(name, raw or name, matched, 1.0, state, "x", 0.9)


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


def test_unmatched_rows_need_two_sightings():
    s = Session()
    s.add(frame([row("Qwxz Blorf", matched=False)]))
    (lst,) = s.lists.values()
    assert lst.believed_rows() == []
    s.add(frame([row("Qwxz  Blorf", matched=False)]))  # same text again (spacing differs): believed now
    assert [r.name for r in lst.believed_rows()] == ["Qwxz Blorf"]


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
