import json

import cv2
import numpy as np
import pytest

from quest_scanner import cli, live
from quest_scanner.session import Session

from .test_watch import list_frame
from .conftest import FakeEngine, blank


def png(path, img):
    ok, buf = cv2.imencode(".png", img)
    path.write_bytes(buf.tobytes())


def test_folder_mode_writes_a_valid_file(tmp_path, recorded, book):
    shots = tmp_path / "shots"
    shots.mkdir()
    for i in range(5):
        png(shots / f"page{i}.png", blank(value=40 + i))
    png(shots / "z-not-a-list.png", blank())
    (shots / "notes.txt").write_text("ignored")
    engine = FakeEngine(recorded["pages"] + [([], [])])
    out = tmp_path / "out" / "genshin-quests.json"
    args = cli.parse_args(["--images", str(shots), "--out", str(out)])
    assert cli.run_folder(args, out, engine, book, Session()) == 0
    doc = json.loads(out.read_text(encoding="utf-8"))
    assert doc["regions"] == [{"region": "mondstadt", "list": "Mondstadt Quests", "done": 23, "total": 25}]
    assert len(doc["quests"]) == 25


def test_folder_mode_without_lists_saves_nothing(tmp_path, book):
    shots = tmp_path / "s"
    shots.mkdir()
    png(shots / "a.png", blank())
    out = tmp_path / "o.json"
    args = cli.parse_args(["--images", str(shots), "--out", str(out)])
    assert cli.run_folder(args, out, FakeEngine([([], [])]), book, Session()) == 1
    assert not out.exists()


def test_missing_folder_is_reported(tmp_path, book, capsys):
    args = cli.parse_args(["--images", str(tmp_path / "nope"), "--out", str(tmp_path / "o.json")])
    assert cli.run_folder(args, tmp_path / "o.json", FakeEngine([([], [])]), book, Session()) == 2
    assert "Not a folder" in capsys.readouterr().out


class FakeSource:
    def __init__(self, frames):
        self.frames = list(frames)

    def grab(self):
        if not self.frames:
            raise KeyboardInterrupt
        return self.frames.pop(0)

    def close(self):
        pass


def test_live_loop_reads_each_page_once_and_saves(tmp_path, monkeypatch, recorded, book, capsys):
    seq = []
    for i in range(5):  # the player scrolls to a page and leaves it standing for a moment
        seq += [list_frame(i)] * 4
    monkeypatch.setattr(cli, "ScreenSource", lambda whole_screen=False: FakeSource(seq))
    engine = FakeEngine(recorded["pages"])
    out = tmp_path / "genshin-quests.json"
    args = cli.parse_args(["--out", str(out), "--interval", "0"])
    assert cli.run_live(args, out, engine, book, Session()) == 0
    assert engine.i == 4  # five pages read, not twenty frames
    doc = json.loads(out.read_text(encoding="utf-8"))
    assert len(doc["quests"]) == 25 and doc["regions"][0]["done"] == 23
    text = capsys.readouterr().out
    assert "Found the list: Mondstadt / Mondstadt Quests" in text
    assert "matches the game's 23/25" in text


def test_live_loop_waits_for_the_game_window(tmp_path, monkeypatch, book, capsys):
    frames = [None, None, blank(value=230), blank(value=230)]  # window missing, then the open world

    class Src(FakeSource):
        def grab(self):
            if not self.frames:
                raise KeyboardInterrupt
            return self.frames.pop(0)

    monkeypatch.setattr(cli, "ScreenSource", lambda whole_screen=False: Src(frames))
    monkeypatch.setattr(cli.time, "sleep", lambda s: None)
    out = tmp_path / "o.json"
    args = cli.parse_args(["--out", str(out)])
    assert cli.run_live(args, out, FakeEngine([([], [])]), book, Session()) == 1
    text = capsys.readouterr().out
    assert "window not found" in text and "Game window found" in text
    assert not out.exists()


def test_default_output_name():
    assert cli.default_out().name == "genshin-quests.json"


def test_stalled_list_says_what_is_missing(tmp_path, monkeypatch, recorded, book, capsys):
    clock = {"t": 1000.0}

    class FakeTime:
        @staticmethod
        def monotonic():
            return clock["t"]

        @staticmethod
        def sleep(s):
            clock["t"] += 1.0  # one second per capture

    seq = []
    for i in range(30):  # the player keeps flipping between two pages and never gets further
        seq += [list_frame(i % 2)] * 3
    monkeypatch.setattr(cli, "ScreenSource", lambda whole_screen=False: FakeSource(seq))
    monkeypatch.setattr(cli, "time", FakeTime)
    monkeypatch.setattr(live, "time", FakeTime)
    out = tmp_path / "genshin-quests.json"
    args = cli.parse_args(["--out", str(out), "--interval", "0"])
    engine = FakeEngine(recorded["pages"][:2])
    assert cli.run_live(args, out, engine, book, Session()) == 0
    text = capsys.readouterr().out
    assert "Progress has stalled" in text
    assert "15 of the game's 25 rows still not read" in text
    assert "Known quests of this region not seen yet" in text
    assert "+ Windrise, Windfall  [claimed]" in text  # rows are announced by name as they are read
    # the log next to the output file says what was seen
    log_text = out.with_suffix(".log").read_text(encoding="utf-8")
    assert "Windrise, Windfall" in log_text and "list 'Mondstadt'" in log_text
    # and carries nothing but quest text: no UID-like numbers
    import re
    assert not re.search(r"\d{6,}", log_text)


def test_no_log_option(tmp_path, monkeypatch, recorded, book):
    seq = [list_frame(0)] * 4
    monkeypatch.setattr(cli, "ScreenSource", lambda whole_screen=False: FakeSource(seq))
    out = tmp_path / "q.json"
    args = cli.parse_args(["--out", str(out), "--interval", "0", "--no-log"])
    cli.run_live(args, out, FakeEngine(recorded["pages"]), book, Session())
    assert not out.with_suffix(".log").exists()
