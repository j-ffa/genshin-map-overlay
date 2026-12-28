# Quest list file (format `genshin-quest-list`, version 1)

A small JSON file that a separate tool (for example a scanner that reads the in-game reputation lists) writes and the overlay imports. In the overlay: **Profiles** window (shown at start, or from the tray / the panel's profile button) → select a profile → **Import quest list…**. The overlay shows how many quests the file marks as done and how many markers they match, and asks before it marks anything as found. Importing only ever adds found markers; it never removes any, and **Undo** is offered right after.

```json
{
  "format": "genshin-quest-list",
  "version": 1,
  "tool": { "name": "quest-scanner", "version": "0.1.0" },
  "source": "reputation-list",
  "scannedAt": "2026-12-27T21:00:00Z",
  "regions": [ { "region": "mondstadt", "done": 23, "total": 25 } ],
  "quests": [
    { "region": "mondstadt", "name": "Windrise, Windfall", "status": "done" },
    { "region": "mondstadt", "name": "Equivalent Exchange", "status": "open" }
  ]
}
```

| Field | |
|---|---|
| `format`, `version` | Required: `"genshin-quest-list"` and `1`. A higher version is refused with a hint to update the overlay. Unknown extra fields are ignored. |
| `quests[].name` | Required. The **English** quest name as the game's list and the wiki show it. The overlay never translates; a scanner running on a non-English game maps to the English name itself. |
| `quests[].region` | `mondstadt`, `liyue`, `inazuma`, `sumeru`, `fontaine`, `natlan`, `nod-krai` or `snezhnaya`. Recommended; needed when a name exists in two regions (such quests are skipped without it). |
| `quests[].status` | `done`, `open` or `unknown` (default). Write `done` only for a row the game shows as completed. Only `done` does anything; a quest missing from the file is never treated as not done. |
| `quests[].occurrence` | Optional, informational: `1`, `2`, … when the same title appears in several rows of one list. Write one entry per row. See the rule below. |
| `quests[].matched` | Optional, informational: `false` for a row the scanner kept as read because it is not on its closed name list. Ignored; such a row simply matches no marker. |
| `quests[].id` | Optional quest id (`region/slug`, as in `src/data/quest-links.json`), tried first. |
| `regions[]` | Optional: the counts from the header of a list that was scanned completely (`23/25`), with an optional `list` name. A region can have several lists (Natlan's tribes) and so appear more than once; the overlay adds the numbers up per region, shows them, and warns when the number of `done` rows for the region differs. |
| `tool`, `source`, `scannedAt` | Optional, informational. |

The file must not contain the player's UID, account or player name, paths or any other screen text. UTF-8, at most 2 MB, a BOM is tolerated.

## How quests become markers

- A done quest is looked up by `id`, else by region plus name, else by name alone if only one region has it. Names are compared ignoring case, accents, punctuation and spaces. There is no fuzzy matching: write the exact names.
- `src/data/quest-links.json` says which quest each world quest marker belongs to (with a confidence: `high` = the map names the quest, `medium` = probable) and lists the markers that could not be linked.
- If the same region and title appears in several entries, the quest counts as done only when **every** one of those entries is `done`; one `open` or `unknown` entry leaves it, and its markers, alone. Every `done` entry still counts for the region's `done` number.
- A marker is marked as found only when **all** quests linked to it are done (markers that carry several quests need every one; markers that list alternatives are only marked when every listed quest is done).
- The confirmation offers to mark all matching markers, or only the certain (`high`) ones when probable ones are included. Quests without a marker on the map (for example Archon quests) are counted and skipped.
