"""Writing the import file (format v1, see scanner/README.md and the overlay's src/data/quest-import.js).

Only what the format asks for is written: quest names, a region, a status, per-list counts. Never the UID, the
player name, paths or any other screen text. Repeated runs add to the same file: each quest is replaced by its
newest reading, quests from regions that were not scanned this time are kept.

A title that stands on two rows of one list (Liyue's "Treasure Lost, Treasure Found") gets one entry per row, each with
its own status and an `occurrence` number. An importer must treat such a name as done only when every one of its entries
is done.
"""

from __future__ import annotations

import datetime as _dt
import json
import os
import tempfile
from pathlib import Path

from . import __version__
from .names import REGION_NAMES
from .session import Session

FORMAT = "genshin-quest-list"
VERSION = 1
MAX_BYTES = 2 * 1024 * 1024


def _qkey(q: dict) -> tuple[str, str]:
    from .names import norm_key

    return (q.get("region", ""), norm_key(q.get("name", "")))


def build_document(session: Session, previous: dict | None = None, now: _dt.datetime | None = None) -> dict:
    now = now or _dt.datetime.now(_dt.timezone.utc)
    quests: dict[tuple[str, str], list[dict]] = {}
    regions: dict[tuple[str, str], dict] = {}
    if previous and previous.get("format") == FORMAT and previous.get("version") == VERSION:
        for q in previous.get("quests", []):
            if isinstance(q, dict) and q.get("name"):
                quests.setdefault(_qkey(q), []).append(q)
        for r in previous.get("regions", []):
            if isinstance(r, dict) and r.get("region"):
                regions[(r["region"], r.get("list", ""))] = r
    for lst in session.lists.values():
        fresh: dict[tuple[str, str], list[dict]] = {}
        for row in sorted(lst.believed_rows(), key=lambda r: (r.base.lower(), r.occurrence)):
            entry = {"name": row.name, "status": row.state()}
            if lst.region in REGION_NAMES:  # a list whose region could not be told is written without one
                entry = {"region": lst.region, **entry}
            if not row.matched:
                entry["matched"] = False  # not on the scanner's list of known names: kept as read, ignored by the overlay
            fresh.setdefault(_qkey(entry), []).append(entry)
        for k, entries in fresh.items():
            if len(entries) > 1:  # one list can carry a title twice: one entry per row, told apart by `occurrence`
                for n, e in enumerate(entries, 1):
                    e["occurrence"] = n
            quests[k] = entries  # the newest reading replaces what an earlier run wrote for this title
        if lst.complete and lst.region in REGION_NAMES:
            counts = lst.header_counts()
            regions[(lst.region, lst.category)] = {
                "region": lst.region, "list": lst.category, "done": counts[0], "total": counts[1]}
    return {
        "format": FORMAT,
        "version": VERSION,
        "tool": {"name": "quest-scanner", "version": __version__},
        "source": "reputation-list",
        "scannedAt": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "regions": sorted(regions.values(), key=lambda r: (r["region"], r.get("list", ""))),
        "quests": sorted((e for entries in quests.values() for e in entries),
                         key=lambda q: (q.get("region", ""), q["name"].lower(), q.get("occurrence", 1))),
    }


def load_previous(path: Path) -> dict | None:
    try:
        if path.stat().st_size > MAX_BYTES:
            return None
        with open(path, encoding="utf-8-sig") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else None
    except (OSError, ValueError):
        return None


def write_atomic(path: Path, doc: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(doc, indent=2, ensure_ascii=False) + "\n"
    fd, tmp = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def save(session: Session, path: Path, merge: bool = True) -> dict:
    doc = build_document(session, load_previous(path) if merge else None)
    write_atomic(path, doc)
    return doc
