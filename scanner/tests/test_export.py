import datetime as dt
import json

from quest_scanner.exportfile import FORMAT, VERSION, build_document, save
from quest_scanner.reader import CLAIMED, NOT_ACHIEVED, parse
from quest_scanner.session import Session

from .test_session import frame, row

ALLOWED_TOP = {"format", "version", "tool", "source", "scannedAt", "regions", "quests"}
REGIONS = {"mondstadt", "liyue", "inazuma", "sumeru", "fontaine", "natlan", "nod-krai", "snezhnaya"}


def validate_v1(doc):
    """The rules the overlay's importer applies (see quest-import-format.md): refuse anything else."""
    assert doc["format"] == "genshin-quest-list" and doc["version"] == 1
    assert set(doc) <= ALLOWED_TOP  # nothing the format does not know, in particular nothing personal
    assert isinstance(doc["quests"], list)
    for q in doc["quests"]:
        assert isinstance(q["name"], str) and q["name"]
        assert q["status"] in ("done", "open", "unknown")
        assert q["region"] in REGIONS
        assert set(q) <= {"region", "name", "status", "id", "matched"}
    for r in doc["regions"]:
        assert r["region"] in REGIONS and r["done"] <= r["total"]
    assert len(json.dumps(doc)) < 2 * 1024 * 1024


def mondstadt_session(recorded, book):
    s = Session()
    for panel, crumb in recorded["pages"]:
        s.add(parse(panel, crumb, book))
    return s


def test_document_for_complete_mondstadt(recorded, book):
    doc = build_document(mondstadt_session(recorded, book), now=dt.datetime(2026, 12, 27, 21, 0, tzinfo=dt.timezone.utc))
    validate_v1(doc)
    assert doc["format"] == FORMAT and doc["version"] == VERSION
    assert doc["scannedAt"] == "2026-12-27T21:00:00Z"
    assert doc["regions"] == [{"region": "mondstadt", "list": "Mondstadt Quests", "done": 23, "total": 25}]
    status = {q["name"]: q["status"] for q in doc["quests"]}
    assert len(status) == 25 and sum(v == "done" for v in status.values()) == 23
    assert status["Equivalent Exchange"] == "open" and status["Windrise, Windfall"] == "done"
    assert all("matched" not in q for q in doc["quests"])


def test_incomplete_list_writes_rows_but_no_region_counts():
    s = Session()
    s.add(frame([row("Will of Stone"), row("Thief", NOT_ACHIEVED)], done=2, total=56))
    doc = build_document(s)
    validate_v1(doc)
    assert doc["regions"] == []
    assert {q["name"]: q["status"] for q in doc["quests"]} == {"Will of Stone": "done", "Thief": "open"}


def test_unknown_names_are_flagged():
    s = Session()
    f = frame([row("Odd One Out", matched=False)], done=1, total=1)
    s.add(f)
    s.add(f)
    doc = build_document(s)
    assert doc["quests"] == [{"region": "liyue", "name": "Odd One Out", "status": "done", "matched": False}]


def test_later_runs_add_to_the_file(tmp_path, recorded, book):
    out = tmp_path / "genshin-quests.json"
    save(mondstadt_session(recorded, book), out)
    s2 = Session()
    s2.add(frame([row("Will of Stone"), row("Another One", NOT_ACHIEVED)], done=1, total=2))
    doc = save(s2, out)
    validate_v1(doc)
    on_disk = json.loads(out.read_text(encoding="utf-8"))
    assert on_disk == doc
    regions = {q["region"] for q in on_disk["quests"]}
    assert regions == {"mondstadt", "liyue"}
    assert len([q for q in on_disk["quests"] if q["region"] == "mondstadt"]) == 25
    # the newest reading of a quest wins
    s3 = Session()
    s3.add(frame([row("Another One", CLAIMED)], done=2, total=2))
    doc = save(s3, out)
    assert {q["name"]: q["status"] for q in doc["quests"]}["Another One"] == "done"
    # --fresh forgets the old file
    doc = save(s3, out, merge=False)
    assert {q["region"] for q in doc["quests"]} == {"liyue"}


def test_unreadable_or_foreign_old_file_is_ignored(tmp_path):
    out = tmp_path / "q.json"
    out.write_text("not json", encoding="utf-8")
    s = Session()
    s.add(frame([row("A")]))
    assert len(save(s, out)["quests"]) == 1
    out.write_text(json.dumps({"format": "something-else", "quests": [{"name": "X", "region": "liyue"}]}), encoding="utf-8")
    assert [q["name"] for q in save(s, out)["quests"]] == ["A"]


def test_file_is_plain_utf8_without_bom(tmp_path):
    out = tmp_path / "q.json"
    s = Session()
    s.add(frame([row("Caf\u00e9 Quest")]))
    save(s, out)
    raw = out.read_bytes()
    assert not raw.startswith(b"\xef\xbb\xbf")
    assert "Caf\u00e9 Quest" in raw.decode("utf-8")
