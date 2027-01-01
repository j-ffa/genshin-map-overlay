"""The status window: wording and placement are plain functions; the window itself is tried only where there is a
display."""
import threading
from pathlib import Path
from types import SimpleNamespace

import pytest

from quest_scanner import status as status_mod
from quest_scanner.reader import CLAIMED, NOT_ACHIEVED
from quest_scanner.session import Session
from quest_scanner.window import default_position, overlaps_read_area

from .test_session import frame, row, view


def fake_scan(session=None, **kw):
    base = dict(session=session or Session(), book=None, phase="list", problem="", stalled=False, last_jump=-1e9,
                completions=0, finished=False, result=[], opts=SimpleNamespace(out=Path("genshin-quests.json")),
                source=SimpleNamespace(last_area=None))
    base.update(kw)
    scan = SimpleNamespace(**base)
    scan.status = status_mod.build_status(scan)
    return scan


# ---- placement ----------------------------------------------------------------------------------------------

@pytest.mark.parametrize("w,h", [(2560, 1440), (1920, 1080), (1600, 900), (1280, 720)])
def test_default_position_is_clear_of_everything_that_is_read(w, h):
    for area in ((0, 0, w, h), (1920, 200, w, h)):  # on the main monitor, and on a second one
        for size in ((366, 330), (366, 520)):
            x, y = default_position(area, size)
            assert not overlaps_read_area((x, y, *size), area), (area, size, x, y)
            assert area[0] <= x and x + size[0] <= area[0] + area[2]
            assert area[1] <= y and y + size[1] <= area[1] + area[3]


def test_a_window_over_the_list_or_the_breadcrumb_is_detected():
    area = (0, 0, 1920, 1080)
    assert overlaps_read_area((1200, 300, 360, 400), area)  # on the quest list
    assert overlaps_read_area((100, 20, 360, 40), area)  # on the breadcrumb
    assert overlaps_read_area((1000, 5, 300, 40), area)  # on the header, even partly
    assert not overlaps_read_area((30, 400, 360, 400), area)  # left edge, below the breadcrumb
    assert not overlaps_read_area((3000, 100, 360, 400), area)  # on another monitor


# ---- what the window says -----------------------------------------------------------------------------------

def test_before_the_game_is_there():
    st = status_mod.build_status(fake_scan(phase="no-game"))
    assert st.tone == "wait" and "Waiting for the Genshin Impact window" in st.headline


def test_before_a_list_is_open():
    st = status_mod.build_status(fake_scan(phase="no-list"))
    assert st.tone == "wait" and "Open a region's reputation list" in st.headline and st.progress is None


def test_a_black_picture_is_said_plainly():
    st = status_mod.build_status(fake_scan(problem="The captured picture is black."))
    assert st.tone == "bad" and "black" in st.headline


def test_reading_shows_progress_and_what_is_left():
    s = Session()
    s.add(view(("A", CLAIMED), ("B", CLAIMED), ("C", NOT_ACHIEVED), done=2, total=10))
    st = status_mod.build_status(fake_scan(s))
    assert st.tone == "work" and "Reading Liyue: 3 of 10 rows" in st.headline
    assert st.progress == pytest.approx(0.3)
    assert [l.text for l in st.lists] == ["Liyue: 3 of 10 rows"]
    assert st.hints == ()  # too early to list what is missing


def test_stalled_list_names_what_is_missing():
    s = Session()
    s.add(view(("A", CLAIMED), ("B", CLAIMED), ("C", NOT_ACHIEVED), done=2, total=10))
    st = status_mod.build_status(fake_scan(s, stalled=True))
    assert st.hints[0] == "7 more to find." and "scroll a little further" in st.hints[1]


def test_scrolling_too_far_is_called_out_with_where():
    import time

    s = Session()
    s.add(view(("A", CLAIMED), ("B", CLAIMED), ("C", CLAIMED), done=3, total=10))
    s.add(view(("X", CLAIMED), ("Y", CLAIMED), ("Z", CLAIMED), done=3, total=10))
    st = status_mod.build_status(fake_scan(s, last_jump=time.monotonic()))
    assert st.tone == "warn" and "Scrolled too far" in st.headline
    assert any("between \u201cC\u201d and \u201cX\u201d" in h for h in st.hints)


def test_a_complete_list_says_so_and_what_next():
    s = Session()
    s.add(view(("A", CLAIMED), ("B", NOT_ACHIEVED), done=1, total=2))
    st = status_mod.build_status(fake_scan(s, completions=1))
    assert st.tone == "good" and st.headline == "Liyue is complete" and st.progress == 1.0
    assert "the game says 1/2" in st.detail and st.completions == 1


def test_all_rows_read_but_count_differs_is_a_warning_not_a_success():
    s = Session()
    s.add(view(("A", CLAIMED), ("B", NOT_ACHIEVED), done=2, total=2))
    st = status_mod.build_status(fake_scan(s))
    assert st.tone == "warn" and "count differs" in st.headline


def test_list_off_screen_waits_for_the_player():
    s = Session()
    s.add(view(("A", CLAIMED), ("B", NOT_ACHIEVED), ("C", NOT_ACHIEVED), done=1, total=5))
    st = status_mod.build_status(fake_scan(s, phase="no-list"))
    assert st.tone == "wait" and "not on screen" in st.detail


def test_finished_says_what_was_saved_and_whether_a_list_is_open():
    s = Session()
    s.add(view(("A", CLAIMED), ("B", NOT_ACHIEVED), done=1, total=2))
    done = status_mod.build_status(fake_scan(s, finished=True, result=["Saved 2 quests (1 done) to x.json"]))
    assert done.finished and done.tone == "good" and done.headline == "Saved" and done.result
    s2 = Session()
    s2.add(view(("A", CLAIMED), done=1, total=5))
    open_ = status_mod.build_status(fake_scan(s2, finished=True))
    assert open_.tone == "warn" and "1 list(s) not finished" in open_.headline
    nothing = status_mod.build_status(fake_scan(Session(), finished=True))
    assert nothing.tone == "warn" and "nothing saved" in nothing.headline


# ---- the window itself ----------------------------------------------------------------------------------------

_ROOT: list = []


def _tk_root():
    """One hidden Tk root for the whole test run; every test window hangs on it. Skips where there is no tkinter
    or no display. Creating and destroying many roots in one process made Tcl on the Windows runner lose its
    init.tcl now and then."""
    tk = pytest.importorskip("tkinter")
    if not _ROOT:
        try:
            root = tk.Tk()
            root.withdraw()
            _ROOT.append(root)
        except Exception as exc:  # no display
            _ROOT.append(str(exc))
    if isinstance(_ROOT[0], str):
        pytest.skip(f"no display: {_ROOT[0]}")
    return _ROOT[0]


def test_window_draws_every_state_and_closes(tmp_path):
    master = _tk_root()
    from quest_scanner.window import StatusWindow

    s = Session()
    scan = fake_scan(s, opts=SimpleNamespace(out=tmp_path / "genshin-quests.json"))
    stop = threading.Event()
    win = StatusWindow(scan, stop, sound=False, master=master)
    try:
        for phase in ("no-game", "no-list"):
            scan.phase = phase
            scan.status = status_mod.build_status(scan)
            win.render(scan.status)
        s.add(view(("A", CLAIMED), ("B", CLAIMED), ("C", NOT_ACHIEVED), done=2, total=10))
        scan.phase = "list"
        scan.status = status_mod.build_status(scan)
        win.render(scan.status)
        assert "Reading Liyue" in win.headline.cget("text")
        win.root.update()
        win.finish()  # the button: asks the worker to stop
        assert stop.is_set() and str(win.button.cget("state")) == "disabled"
        scan.finished, scan.result = True, ["Saved 3 quests (2 done) to x.json"]
        scan.status = status_mod.build_status(scan)
        win.render(scan.status)
        assert win.button.cget("text") == "Close" and str(win.button.cget("state")) == "normal"
        assert "Saved 3 quests" in win.hints.cget("text")
    finally:
        win.root.destroy()


def test_window_moves_back_when_dragged_over_the_list(tmp_path):
    master = _tk_root()
    from quest_scanner.window import StatusWindow

    scan = fake_scan(opts=SimpleNamespace(out=tmp_path / "q.json"), source=SimpleNamespace(last_area=(0, 0, 1280, 720)))
    win = StatusWindow(scan, threading.Event(), sound=False, master=master)
    try:
        win.root.update()
        assert not overlaps_read_area(win.rect(), (0, 0, 1280, 720))
        win.root.geometry("+700+200")  # the user drags it onto the quest list
        win.root.update()
        win.keep_clear()
        win.root.update()
        assert not overlaps_read_area(win.rect(), (0, 0, 1280, 720))
    finally:
        win.root.destroy()


def test_window_mode_scans_and_saves_when_finish_is_pressed(tmp_path, monkeypatch, recorded, book):
    master = _tk_root()
    import json
    import time
    from quest_scanner import cli, live, window
    from .conftest import FakeEngine
    from .test_watch import list_frame

    seq = []
    for i in range(5):
        seq += [list_frame(i)] * 4

    class Source:
        last_area = None

        def __init__(self, whole_screen=False):
            pass

        def grab(self):
            return seq.pop(0) if seq else None

        def close(self):
            pass

    quick = SimpleNamespace(monotonic=time.monotonic, sleep=lambda s: time.sleep(0.002))
    monkeypatch.setattr(cli, "ScreenSource", Source)
    monkeypatch.setattr(live, "time", quick)
    monkeypatch.setattr(cli, "time", quick)
    monkeypatch.setattr(cli, "watch_console", lambda stop, scan: None)

    def fake_run(self):
        t0 = time.time()
        while seq and time.time() - t0 < 20:  # until every frame has been taken
            self.root.update()
            time.sleep(0.01)
        time.sleep(0.1)
        self.finish()  # the player presses "Finish and save"
        while not self.scan.finished and time.time() - t0 < 30:
            self.root.update()
            time.sleep(0.01)
        assert "Saved" in self.scan.status.headline
        self.finish()  # "Close"

    monkeypatch.setattr(window.StatusWindow, "run", fake_run)
    real = window.StatusWindow
    monkeypatch.setattr(window, "StatusWindow", lambda scan, stop, sound=True: real(scan, stop, sound, master=master))
    out = tmp_path / "genshin-quests.json"
    args = cli.parse_args(["--out", str(out), "--interval", "0"])
    assert cli.run_live_window(args, out, FakeEngine(recorded["pages"]), book, Session()) == 0
    doc = json.loads(out.read_text(encoding="utf-8"))
    assert len(doc["quests"]) == 25 and doc["regions"][0]["done"] == 23
    assert args.window_used


def test_without_a_display_the_console_is_used(tmp_path, monkeypatch, capsys, book):
    from quest_scanner import cli, window

    class Source:
        last_area = None

        def __init__(self, whole_screen=False):
            pass

        def grab(self):
            raise KeyboardInterrupt  # the console loop ends as if Ctrl+C was pressed

        def close(self):
            pass

    def no_window(*a, **k):
        raise RuntimeError("no display")

    monkeypatch.setattr(cli, "ScreenSource", Source)
    monkeypatch.setattr(window, "StatusWindow", no_window)
    monkeypatch.setattr(cli, "watch_console", lambda stop, scan: None)
    out = tmp_path / "o.json"
    args = cli.parse_args(["--out", str(out)])
    assert cli.run_live_window(args, out, None, book, Session()) == 1  # nothing was read: nothing saved
    text = capsys.readouterr().out
    assert "showing progress in the console instead" in text and "Waiting for the game" in text
    assert not getattr(args, "window_used", False)


def test_window_self_test_option_is_known():
    from quest_scanner import cli

    assert cli.parse_args(["--window-self-test"]).window_self_test
