# Quest scanner

A small stand-alone Windows program, separate from the overlay. It reads the finished quests off the game's
**reputation quest lists** and writes a JSON file. The overlay's quest import reads that file and offers to mark the
matching world quest markers as found.

It only looks at the picture of the game window (screen capture + text recognition). It does not read or change the
game's files or memory, does not look at network traffic, and presses no keys and moves no mouse: **you** scroll the
list. Like any tool that reads the screen it is outside the game's own feature set; use it at your own discretion.

## Using it

1. Keep the game in **English**, in a **16:9** window or borderless (not exclusive fullscreen, which cannot be captured).
2. Start `quest-scanner.exe`. A small **status window** opens on the left of the game and stays on top of it. (A console
   window opens too; it only repeats what the status window says and can stay minimised.)
3. In game, open a region's reputation list: the screen headed **"N/M Completion Progress"**.
4. Scroll through it slowly with the mouse wheel. The status window says what it is doing, how many of the list's rows
   it has read (with a progress bar), and when the list is complete ("Liyue is complete: 60 rows read, 43 claimed: the
   game says 43/60"; it beeps once). Scroll slowly: if you jump so far that a view shares no quest with the last one,
   it says "Scrolled too far" and which stretch was skipped. If the list stops a row or two short it says what is
   missing: a card that could not be read (and between which two quests), known quests not seen yet.
5. Do the same for the other regions you want, then press **Finish and save** in the status window. The file is saved
   (`genshin-quests.json` next to the program) and is also saved while you go. Pressing Enter in the console does the
   same; typing `?` and Enter there prints the long version of what is missing.

**Regions with several lists.** Mondstadt, Liyue, Inazuma, Sumeru and Fontaine have one reputation list each. Natlan has
one per tribe ("Tlalocan: Flower-Feather Clan / Natlan Quests", "Mictlan: Masters of the Night-Wind / ...") and Nod-Krai
(and Snezhnaya) one per **meeting point** ("Meeting Point: Frostmoon Enclave", a "Sublunary Tales" tab with its own
"Completion Progress 5/5"). Open and scroll each of them in turn: each is its own list with its own count, its own
line in the status window and its own entry in the file's `regions` (`list` is the tribe or meeting point). A name read
badly off the busy background does not split a tribe in two: the quests on the list say which list it is, and a
tribe's name that was cut short or misread is put right from the six tribe names. A meeting point whose region cannot be
told (four are known by name so far, or its quests tell) is written without a `region`, and the overlay then matches
its quests by name alone. A screen that only has a "N/M" header and no quest on it (the big map of Natlan, for one) is
not a list and is ignored. The log line of every list screen also says how its title was read.

The status window never takes the keyboard focus from the game, and it stays off the part of the picture that is read
(the scanner reads the screen, so a window over the quest list would be read as part of it): it sits at the left edge
below the game's minimap, and moves back there if you drag it onto the list. You can drag it elsewhere on the left, or to a second monitor.
`--no-window` shows progress in the console only (as before), `--no-sound` turns the beep off.

Running it again later adds to the same file: quests are replaced by their newest reading, other regions are kept.
`--fresh` starts a new file. `--out PATH` chooses the file. Rows that were read are saved even when a list is not
finished; only claimed rows count as done.

A log of what was read (quest names, statuses and positions only) is written next to the output file
(`genshin-quests.log`, `--no-log` turns it off); if a list will not complete, that file is what to send along. It is
written as you go, so it can be opened while the scanner is still running.

Other options: `--images DIR` reads screenshots from a folder instead of watching the game (handy for a first check),
`--screen` captures the whole primary monitor instead of the game window, `-v` prints every row it reads,
`--save-crops DIR` keeps the list crops it read (the UID line is outside them) for a bug report.

## What ends up in the file

Format `genshin-quest-list` version 1 (the overlay's importer defines it):

```json
{
  "format": "genshin-quest-list", "version": 1,
  "tool": { "name": "quest-scanner", "version": "0.4.2" },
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
* A title that stands on **two rows** of a list (Liyue has "Treasure Lost, Treasure Found" twice) is written once per
  row, each with its own `status` and an `occurrence` (1, 2). Both rows count towards the list's total. The overlay
  treats such a quest as done only when every row with that title is done.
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
similarity, and two rows seen in the same frame are never merged (`session.py`). A title that stands on several rows
is told apart by what was seen directly above and below it, collected over all frames and worked out again after each
one, so a view that shows only one neighbour cannot turn one row into two or two into one. Two rows read one after the other
whose distance on screen leaves room for another card mean an unreadable card in between; that is how the console can
say where the unread row sits.

Text recognition is [RapidOCR](https://github.com/RapidAI/RapidOCR) (PaddleOCR models on onnxruntime, CPU, offline).
A frame takes about a second on a normal CPU.

## What has been checked, and what has not

Checked live by the project's owner on a real Windows game window (build 0.3.0): Mondstadt 25 of 25 rows with 23
claimed, Liyue 60 of 60 with 43 claimed (it has two rows with the same title), Inazuma 45 of 45 with 38 claimed and
Sumeru 38 of 38 with 24 claimed, each matching the game's own "N/M" header; no quest was missed. (Builds 0.1.0 and
0.2.0 stopped at 59 of 60 in Liyue because two rows share a title and were merged.)

Checked by the project's owner on a real game window (build 0.4.1) on six more lists: Natlan's Masters of the
Night-Wind 4/4 and Flower-Feather Clan 5/5, Nod-Krai's Frostmoon Enclave 5/5 and Clink-Clank Krumkake Craftshop 4/5 (a
"Not completed" row), Snezhnaya's The Korolevskiy Theater 3/3 and Huntsman's Cabin 2/3: every row was read and every
count matches the game's. That run also showed what 0.4.2 fixes: Snezhnaya's lists had no region (their quest names
were not on the bundled list and the meeting points not known), two tribe names came out cut short or with a stray
letter, and two other screens with a "N/200" counter were taken for lists.

Checked on screenshots: the five Mondstadt list screenshots (2560x1440, English): 25 of 25 names, 23 claimed, matching
the header's 23/25; the same at 1920x1080, 1440x810 and 1280x720, with JPEG compression, noise and a darker picture;
simulated scrolling with cut-off cards; the single-file build, run on those screenshots, on Linux. On Windows (GitHub's
runner): the tests pass, the .exe builds, reads two synthetic list screenshots correctly and opens its status window.
Checked on a simulated Liyue list (60 rows, the repeated title, real text recognition) scrolled fast and slowly, up
and down, and in random order: 60 of 60 rows and the right claimed count whenever the views cover the whole list.
Scrolling so fast that views do not overlap leaves rows unread, and the program says where.

The status window was tried with a virtual display and with the automated tests; on a real game window it has not been
tried yet (stays on top of a borderless game, placement on a second monitor, high DPI scaling).

**Not** checked yet, because nobody has run it there: exclusive fullscreen (it warns when the capture is black), any
region other than Mondstadt, Liyue, Inazuma, Sumeru, Natlan (two tribes), Nod-Krai (two meeting points) and Snezhnaya
(two meeting points); not Fontaine's, nor Natlan's other four tribes, nor the other meeting points; other
game languages, other aspect ratios, the finished-but-unclaimed row, and Archon quest chapter names of regions not seen yet (they are kept as read with
`"matched": false`).

## Build and test

```
pip install -r requirements-dev.txt
python -m pytest            # about 90 tests, includes real text recognition on synthetic screenshots
python build.py             # dist/quest-scanner(.exe), a single file of roughly 130 MB (it carries the text models)
python -m quest_scanner --images SOME_FOLDER_WITH_SCREENSHOTS
```

The Windows program is built by `.github/workflows/scanner.yml` on GitHub (it runs for changes under `scanner/`, or start
it from the Actions tab); the file comes as the workflow artifact `quest-scanner-windows` (a ~110 MB zip with the .exe),
nothing is published.

`tests/fixtures/mondstadt-boxes.json` is recorded text-recognition output (text and positions only) of the Mondstadt
screenshots, so the parsing is tested without the models and without keeping game screenshots in the repository.
