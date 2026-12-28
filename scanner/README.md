# Quest scanner

A small stand-alone Windows program, separate from the overlay. It reads the finished quests off the game's
**reputation quest lists** and writes a JSON file. The overlay's quest import reads that file and offers to mark the
matching world quest markers as found.

It only looks at the picture of the game window (screen capture + text recognition). It does not read or change the
game's files or memory, does not look at network traffic, and presses no keys and moves no mouse: **you** scroll the
list. Like any tool that reads the screen it is outside the game's own feature set; use it at your own discretion.

## Using it

1. Keep the game in **English**, in a **16:9** window or borderless (not exclusive fullscreen, which cannot be captured).
2. Start `quest-scanner.exe`. A console window opens and waits for the game.
3. In game, open a region's reputation list: the screen headed **"N/M Completion Progress"**.
4. Scroll through it slowly with the mouse wheel. The console prints every quest as it is read (`+ Will of Stone
   [claimed]`) and how many rows it has read of the game's total. Once the two agree it checks that the claimed rows
   add up to the game's count ("matches the game's 23/25").
   If the list stops one or two short, the console says what is missing: a card on screen that could not be read (and
   between which two quests it sits), known quests that have not been seen yet, titles read only once. It does that by
   itself after 20 seconds without progress, or when you type `?` and press Enter.
5. Do the same for the other regions you want, then press **Enter** in the console. The file is saved
   (`genshin-quests.json` next to the program) and is also saved while you go.

Running it again later adds to the same file: quests are replaced by their newest reading, other regions are kept.
`--fresh` starts a new file. `--out PATH` chooses the file. Rows that were read are saved even when a list is not
finished; only claimed rows count as done.

A log of what was read (quest names, statuses and positions only) is written next to the output file
(`genshin-quests.log`, `--no-log` turns it off); if a list will not complete, that file is what to send along.

Other options: `--images DIR` reads screenshots from a folder instead of watching the game (handy for a first check),
`--screen` captures the whole primary monitor instead of the game window, `-v` prints every row it reads,
`--save-crops DIR` keeps the list crops it read (the UID line is outside them) for a bug report.

## What ends up in the file

Format `genshin-quest-list` version 1 (the overlay's importer defines it):

```json
{
  "format": "genshin-quest-list", "version": 1,
  "tool": { "name": "quest-scanner", "version": "0.2.0" },
  "source": "reputation-list", "scannedAt": "2026-12-27T21:00:00Z",
  "regions": [ { "region": "mondstadt", "list": "Mondstadt Quests", "done": 23, "total": 25 } ],
  "quests": [
    { "region": "mondstadt", "name": "Windrise, Windfall", "status": "done" },
    { "region": "mondstadt", "name": "Equivalent Exchange", "status": "open" }
  ]
}
```

* `status` is `done` only for a row the game shows as **Claimed** (green). `Not achieved` is `open`. Anything else
  (a state the scanner has never seen, such as finished-but-unclaimed, or text and colour that disagree) is `unknown`.
* Names are matched against the closed list of reputation quest names in `data/reputation-quests.json`, so the file
  carries the canonical English names. A title that is not on that list (the list is not complete for every region) is
  kept as read with `"matched": false` and still counts as a row. A title is only snapped to a listed name when it is
  nearly identical: a longer title ("... II"), or one with different digits, is a different quest.
* `regions` has one entry per list that was read completely (rows read = the game's total); `list` is the list's name
  (a region can have several lists, e.g. Natlan's tribes).
* Nothing else is written: no UID, no player name, no paths, no other screen text. The UID printed at the bottom right
  of the list screen is never read: the text recognition stops above it.

## How it reads

`quest_scanner/reader.py` finds the header ("23/25 Completion Progress"), the breadcrumb ("Mondstadt / Mondstadt
Quests") and the cards, using positions relative to the picture, so it works at any 16:9 size. Cards cut off by the top
or bottom of the list are skipped and read on a later scroll. A card counts as claimed only when its words say
"Claimed" **and** the text is green. While you scroll, frames are only read when the picture stands still
(`watch.py`); across frames the status of each row is a vote, the readings of an unlisted title are grouped by
similarity, and two rows seen in the same frame are never merged (`session.py`). Two rows read one after the other
whose distance on screen leaves room for another card mean an unreadable card in between; that is how the console can
say where the unread row sits.

Text recognition is [RapidOCR](https://github.com/RapidAI/RapidOCR) (PaddleOCR models on onnxruntime, CPU, offline).
A frame takes about a second on a normal CPU.

## What has been checked, and what has not

Checked: the five Mondstadt list screenshots (2560x1440, English): 25 of 25 names, 23 claimed, matching the header's
23/25; the same at 1920x1080, 1440x810 and 1280x720, with JPEG compression, noise and a darker picture; simulated
scrolling with cut-off cards; the single-file build, run on those screenshots, on Linux. On Windows (GitHub's runner): the
tests pass, the .exe builds and reads two synthetic list screenshots correctly.

**Not** checked yet, because nobody has run it there: the live capture on a real Windows game window (window finding,
DPI scaling, exclusive fullscreen), any region other than Mondstadt (the layout is assumed the same; Natlan's tribe
lists and the Nod-Krai / Snezhnaya lists have not been seen), other game languages, other aspect ratios, the
finished-but-unclaimed row, and the names that are not on the bundled list (Archon quest chapters of other regions).

## Build and test

```
pip install -r requirements-dev.txt
python -m pytest            # 60+ tests, includes real text recognition on synthetic screenshots
python build.py             # dist/quest-scanner(.exe), a single file of roughly 130 MB (it carries the text models)
python -m quest_scanner --images SOME_FOLDER_WITH_SCREENSHOTS
```

The Windows program is built by `.github/workflows/scanner.yml` on GitHub (it runs for changes under `scanner/`, or start
it from the Actions tab); the file comes as the workflow artifact `quest-scanner-windows` (a ~110 MB zip with the .exe),
nothing is published.

`tests/fixtures/mondstadt-boxes.json` is recorded text-recognition output (text and positions only) of the Mondstadt
screenshots, so the parsing is tested without the models and without keeping game screenshots in the repository.
