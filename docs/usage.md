# Using the overlay

## Keys

| Key | What it does |
|---|---|
| **M** (in game) | Open the map, markers appear automatically |
| **F7** | Overlay on/off (off = no screen capture, no CPU use) |
| **F8** | Open/close the marker panel |
| **F9** | Show/hide found markers |
| **F10** | Change marker opacity |
| **Alt+E** | Mark the nearby marker as found (only while the prompt next to the minimap shows) |

You can change the keys under **Settings** in the panel.

- **Left-click a marker:** the spot card opens with the photo or video. Click the photo to enlarge it.
- **Right-click a marker:** mark it as found (or not found again). **Alt+E** has no undo of its own: take it back from
  **Settings → Recently marked** (below) or right-click the marker.
- **Panel:** pick a category tile to unfold its marker types, tick which ones to show, search by name.
  **Settings** at the bottom: recently marked markers (with **Undo**), colour theme, size, opacity, minimap markers,
  screenshots and keys.
  You can also open it with the **Markers** tab on the right edge of the map.
- Clicks next to markers go to the game as usual (drag, zoom, set waypoints).
- Outside the map the game locks the mouse. Hold **Alt** to click in the panel there.

Found markers are saved only on your PC (`%APPDATA%\Genshin Map Overlay\found.json`).

## Recently marked (undo)

At the top of **Settings** in the panel, **Recently marked** lists the markers you marked one by one since the
overlay started (right-click, the spot card's button or **Alt+E**), newest first, at most 20. Each entry shows the
type, the name, how long ago, and an **Undo** button. Move the mouse over an entry and its marker is ringed on the
map. The list is kept per profile and starts empty after a restart. A quest list import has its own **Undo**.

## Colour theme

Under **Settings → Theme** pick a look: **Rosé** (the default), **Graphite**, **Lagoon**, **Amethyst** or **Ember**.
The panel, the hints, the ring around the minimap, the rings on the map, the profile window and the question when you
close the game all change at once, and the choice is kept. Only colours change; the shapes and the layout are the same.

## Which version and build do I have?

The line under the panel's title reads, for example, `Version 1.1.5-fork.1 · Build 6cbf67f`. The tray menu shows the
same text above **Quit**, and the start line of `overlay.log` names the build. The build is the short commit the
installer was made from. Please say it when you report a problem.

## When you close the game

A few seconds after Genshin closes, a small window asks whether the overlay should **keep running in the tray** or
**quit**. Tick **Remember my choice** to stop being asked; change it later under **When Genshin closes** in the
tray menu or the panel settings. Windows only.

## Profiles and backups

- On start the overlay asks which profile you play with. Each profile has its own list of found
  markers, e.g. for a second account. Your existing list is **Profile 1**.
- In that window you can add, rename and delete profiles. Switch later in the panel (**Switch**) or
  in the tray menu (**Profile**). Untick **Ask on start** if you only need one.
- Before the first change after each start the overlay backs up the list (the last 20 per profile).
  If the file gets damaged, it loads the newest backup by itself. Deleted profiles also end up there.
  Tray menu → **Advanced** → **Open backups folder**.

## Importing finished world quests

*Getting the file:* run the separate **quest scanner** ([scanner/README.md](../scanner/README.md)). Keep the game in
English, in borderless or window mode (16:9), start `quest-scanner.exe`, open a region's reputation list in game (the
screen headed "N/M Completion Progress") and scroll through it slowly. A small status window on top of the game says
what to do next and beeps when the list is complete; it never takes the keyboard from the game. Natlan has one list
per tribe, Nod-Krai and Snezhnaya one per meeting point: open each in turn. Then press **Finish and save** in the
window: the file is `genshin-quests.json` next to the program. The scanner isn't part of the installer; its build is on
GitHub under **Actions → Quest scanner** (artifact `quest-scanner-windows`), or build it yourself as described in its README.

**Import quest list…** (in the profile window) marks the world quests that a file lists as done as found, for the
selected profile. The file comes from a separate scanner tool that reads the game's reputation lists
([scanner/README.md](../scanner/README.md)), not from the overlay; its format is in
[quest-list-format.md](quest-list-format.md). The overlay shows how many quests the file marks as done and how
many markers they match, asks before it marks anything, backs up the list first and offers **Undo**. It only adds
found markers. Which quest each world quest marker belongs to is in `src/data/quest-links.json`; markers without a
known quest are left alone.

## Settings file

Tray menu → **Advanced** → **Open settings file**, then **Reload settings**.

| Key | Meaning |
|---|---|
| `hotkeys` | Keys, e.g. `"F7"`, `"Alt+M"`, `"Ctrl+Shift+F1"` (easier: panel → **Settings**) |
| `markerSize` | Marker size in pixels at 1080p (also in the panel settings) |
| `language` | `"en"` or `"de"`; empty = from the setup or Windows |
| `theme` | `"rose"` (default), `"graphite"`, `"lagoon"`, `"amethyst"` or `"ember"` (also in the panel settings); anything else = `"rose"` |
| `showInCaptures` | `true` = overlay shows up in screenshots, recordings and streams (also in the panel settings). Meant for debugging: while it is on the minimap markers follow you less reliably and can drift |
| `minimap` | `true` = markers on the minimap, off by default (also in the panel settings and tray menu) |
| `nearbyRadius` | How close a marker must be for the Alt+E prompt, in map pixels (default 7) |
| `askProfile` | `false` = don't ask for the profile on start (also in the profile window) |
| `onGameClose` | What to do when Genshin closes (Windows): `"ask"` (default), `"tray"` = stay in the tray, `"quit"` = quit after a minute (also in the panel settings and tray menu) |
| `genshinPath` | Path to `GenshinImpact.exe` if it isn't found automatically |
