# Genshin Map Overlay (fork)

> **This is a fork of [GenshinMapOverlay](https://github.com/FlavioForci/GenshinMapOverlay) by FlavioForci.**
> They made the overlay and deserve the credit. If you find it useful, please go and support them there;
> their README has their website, Discord and Ko-fi. This fork has its own changes (see below), so please
> don't ask them for help with those. It also still downloads its marker data and map recognition from
> their server.

Every map marker, right on your **in-game map**. Press **M** in Genshin Impact and the overlay lays
chests, oculi, puzzles and 690 more marker types onto the map, with a photo of every spot. It follows
when you drag and zoom, and it never touches the game.

## What's different in this fork

This fork starts from the original's version 1.1.5 (Snezhnaya update) and adds:

- **Better minimap tracking.** This is [pull request #5](https://github.com/FlavioForci/GenshinMapOverlay/pull/5)
  on the original, by [w1ldy0uth](https://github.com/w1ldy0uth), which isn't merged there at the time of
  writing. The minimap keeps tracking after menus, recovers after losing the map, resets during loading
  screens and finds your position again after some teleports. All credit for it goes to w1ldy0uth.
- **Underwater and underground floors, and special maps.** The overlay now covers Fontaine's depths,
  dungeons, mountains and the special maps Enkanomiya, The Chasm: Underground Mines, the Sea of Bygone
  Eras, Ancient Sacred Mountain, Temple of Space and Frost Moon. See
  [Layers and special maps](#layers-and-special-maps).
- **A fix for the Alt+E confirmation.** With two markers in range, the "marked as found" card used to
  show the other marker. It now shows the one you just marked.
- **A hint next to the minimap while it has no markers.** It says "Determining position …" while the
  overlay works out where you are, and tells you to open the map (**M**), wait for its markers and close it
  again when it doesn't know. When the map is open but the overlay can't read it, it suggests another zoom
  or moving the map. See [Minimap](#minimap).
- **A prompt when you close the game.** A few seconds after Genshin closes, a small window asks whether
  the overlay should keep running in the tray or quit. You can tick **Remember my choice**. Windows only.
- **A Windows build workflow** (`.github/workflows/windows.yml`) that builds the installer on GitHub Actions.
- **Same app name and data folder as the original.** Installing this version over the original keeps
  your found markers and profiles. If you want to be safe, copy `%APPDATA%\Genshin Map Overlay` first.

What has been checked in the game so far, on Windows with a 1440p monitor:

- The minimap tracking is clearly better than in 1.1.5. After a teleport into caves it sometimes locked
  on at once and sometimes only after opening and closing the map once.
- Markers show on both the big map and the minimap in Natlan, in Enkanomiya, The Chasm, Temple of Space and
  Frost Moon, on the top level of Ancient Sacred Mountain, and in the F1 Fontaine cavern. Diving and
  resurfacing in Fontaine works too (the overlay flashes briefly when the layer changes).
- The Alt+E fix works, and the close-game window appears.

Not confirmed in the game yet: the minimap hint, the lower level of Ancient Sacred Mountain, the Sea of Bygone
Eras, and the other underground floors such as dungeons and mountains. On some lower levels nothing showed up at
first. The cause was found: the data import had skipped 44 floors of Ancient Sacred Mountain, Temple of
Space, Frost Moon and the Sea of Bygone Eras. They are included now, which still has to be confirmed in
the game.

## Features

- Markers on the in-game map, placed by image recognition. They follow while you drag and zoom.
- Markers on the minimap too, while you explore (switch on under **Settings**). Walk up to one and press **Alt+E**
  to mark it as found.
- Click a marker for the community's top-voted photo of the spot, plus a video where there is one.
- Right-click marks a marker as found. Hide found ones with one key and see your progress per type.
- Marked one by mistake? **Settings → Recently marked** lists the markers you marked since the overlay started, newest
  first, each with an **Undo** button.
- Profiles: a separate list of found markers for each account, with automatic backups.
- Other layers and maps: underwater and underground floors (for example Fontaine's depths, dungeons,
  mountains) and the special maps Enkanomiya, The Chasm: Underground Mines, the Sea of Bygone Eras,
  Ancient Sacred Mountain, Temple of Space and Frost Moon.
- 690+ marker types in categories, with search.
- Hotkeys that work in game, English and German, scales with your resolution up to 4K.

## Installation

This fork doesn't publish installers. To try it, build it yourself (see
[Building from source](#building-from-source)). The original's installer, from
[its Releases](https://github.com/FlavioForci/GenshinMapOverlay/releases/latest), gives you the original
version without the changes above. The steps are the same for both:

1. Run the installer. Windows may say **"Windows protected your PC"** because the app isn't code-signed yet:
   click **More info**, then **Run anyway**.
2. Pick the overlay language (English or German) and install. No admin rights needed.
3. The overlay starts and sits in the system tray (compass icon next to the clock). On first start it
   downloads the marker data and map recognition, which takes a few seconds.
4. Start the game from the tray menu with **Start Genshin borderless**.
5. Open the map in game with **M**. The markers appear on their own.

Tip: tray menu → **Start with Windows**, so the overlay is always ready.

When you close the game, the overlay asks whether to **keep running in the tray** or **quit**. Tick
**Remember my choice** to stop being asked; change it later under **When Genshin closes** in the tray
menu or the panel settings.

### Requirements

- Windows 10 (version 2004 or newer) or Windows 11
- Genshin Impact for PC, in borderless or window mode (not exclusive fullscreen, see below)
- Tested at 1920×1080 and 4K by the original author. This fork is also used on a 1440p monitor.
- For the minimap: the game's **fixed** minimap, where north always stays up. The rotating minimap, which
  turns as your character turns, is not supported, because the overlay compares the minimap with a map
  that has north at the top.

### macOS (Apple Silicon, beta)

The original has a Mac version for Apple Silicon (M1 and newer). It isn't tested as much as the Windows
version yet. This fork's changes are only built and tested on Windows, so the steps below are for the
original's Mac download.

1. Download `GenshinMapOverlay-<version>-mac-arm64.zip` from
   [Releases](https://github.com/FlavioForci/GenshinMapOverlay/releases/latest), unzip it and move
   **Genshin Map Overlay.app** to your Applications folder.
2. The app isn't signed with an Apple developer certificate, so macOS blocks the first start. Open
   **System Settings → Privacy & Security**, scroll down and click **Open Anyway**. Alternatively, in
   Terminal: `xattr -dr com.apple.quarantine "/Applications/Genshin Map Overlay.app"`
3. Allow screen recording: **System Settings → Privacy & Security → Screen Recording**, switch on
   **Genshin Map Overlay**, then quit and restart the overlay.
4. The overlay lives in the menu bar (compass icon), there is no Dock icon. On Mac keyboards the
   F keys may need **fn**.

"Start Genshin borderless" and the hotkey helper are Windows-only and not needed on a Mac.

## How to use it

| Key | What it does |
|---|---|
| **M** (in game) | Open the map, markers appear automatically |
| **F7** | Overlay on/off (off = no screen capture, no CPU use) |
| **F8** | Open/close the marker panel |
| **F9** | Show/hide found markers |
| **F10** | Change marker opacity |
| **Alt+E** | Mark the nearby marker as found (only while the prompt next to the minimap shows) |

- **Left-click a marker:** the spot card opens with the photo or video. Click the photo to enlarge it.
- **Right-click a marker:** mark it as found (or not found again). **Alt+E** has no undo of its own: take it back from
  **Settings → Recently marked** (move the mouse over an entry to see its marker ringed on the map) or right-click the marker.
- **Panel:** pick a category tile to unfold its marker types, tick which ones to show, search by name.
  **Settings** at the bottom: recently marked markers (with **Undo**), size, opacity, minimap markers, screenshots and keys.
  You can also open it with the **Markers** tab on the right edge of the map.
- Clicks next to markers go to the game as usual (drag, zoom, set waypoints).
- Outside the map the game locks the mouse. Hold **Alt** to click in the panel there.

Found markers are saved only on your PC (`%APPDATA%\Genshin Map Overlay\found.json`).

### Profiles and backups

- On start the overlay asks which profile you play with. Each profile has its own list of found
  markers, e.g. for a second account. Your existing list is **Profile 1**.
- In that window you can add, rename and delete profiles. Switch later in the panel (**Switch**) or
  in the tray menu (**Profile**). Untick **Ask on start** if you only need one.
- Before the first change after each start the overlay backs up the list (the last 20 per profile).
  If the file gets damaged, it loads the newest backup by itself. Deleted profiles also end up there.
  Tray menu → **Advanced** → **Open backups folder**.
- **Import quest list…** (same window) marks the world quests that a file lists as done as found, for the
  selected profile. The file comes from a separate scanner tool, not from the overlay; its format is in
  [docs/quest-list-format.md](docs/quest-list-format.md). The overlay shows how many quests the file marks as
  done and how many markers they match, asks before it marks anything, backs up the list first and offers
  **Undo**. It only adds found markers. Which quest each world quest marker belongs to is in
  `src/data/quest-links.json`; markers without a known quest are left alone.

### Minimap

- Off by default. Switch it on in the panel under **Settings** (**Markers on the minimap**) or in the
  tray menu.
- After starting the overlay or after a teleport, open the map once with **M** and close it again.
  The map opens centered on you, so the overlay knows where you are and shows the ticked marker
  types on the minimap. Sometimes it locks on by itself right after a teleport, sometimes it needs this.
- While the minimap has no markers, a hint next to it says why. **Determining position …** means the overlay
  is working it out; it takes a few seconds after you close the map, so there is no need to open the map
  again. **Position unknown** (after a loading screen) and **Position not found** mean it needs the big
  map: open it with **M**, wait until its markers show up (that is when the overlay knows where you
  are), then close it. These hints stay until the markers show, so they don't disappear while you still
  need them, and they stay away while the big map is open and read.
- If the big map is open and the overlay can't read it, the hint says **Map not recognised**: zoom in or
  out a step, or drag the map a little. It stays as long as the map is open and unread, and after 20
  seconds it adds that the spot may not be supported yet. Telling the map screen apart from the game
  world works by the two diamonds of the map's zoom slider on the left edge. Another zoom or position
  can help, because the overlay recognises the map from its landmarks. Checked offline on saved game
  screenshots the overlay had not read: enlarging them by half made all six Ancient Sacred Mountain and
  Enkanomiya ones readable (big floors can need the opposite, so the hint says "in or out"). It doesn't
  help everywhere: the Fortress of Meropide screenshot stayed unreadable at every zoom tried.
- The minimap has to be the game's **fixed** one (north up). The rotating one isn't supported. It hasn't
  been tried, and the markers aren't expected to line up.
- Walk close to a marker: it gets a ring and a prompt appears next to the minimap. **Alt+E** marks it
  as found. The key is only taken while the prompt shows.
- Tested at 16:9 resolutions in fullscreen or borderless. In window mode or at other aspect ratios
  (16:10, 21:9) the minimap markers may not show yet; the map markers work everywhere.

### Layers and special maps

- The overlay recognises which map the game shows. On a special map it shows that map's markers, on an
  underwater or underground floor (also the lower levels of special maps, for example Ancient Sacred
  Mountain) it shows the markers of that floor, and on the surface everything stays as before.
- Floors are found near where you were last: open the map (**M**) while still on the surface, or let
  the minimap lock on, then dive or go underground. The overlay keeps your position and switches to
  the floor by itself, on the big map and on the minimap. It switches back when you come up.
- The installer comes with the recognition data for these maps, so they work from the first start. If it is
  missing (a build from source), the overlay prepares it once in the background: the surface map works right
  away, the panel shows "Extra maps: preparing … x%", and finished parts are kept if you close the overlay
  in between.
- Limits: very small floors and maps with little detail (Frost Moon, small caves) may not be
  recognised. If a layer is missed, `overlay.log` has lines starting with `layers:` that say what the
  overlay saw. Please open an issue on this repository with those lines and a screenshot.
- Known gap: on the layer **Abandoned Laboratory: Ruin Outskirts** (the small island south of the Central
  Laboratory Ruins in Fontaine) the big map isn't recognised in the game and the hint says **Map not
  recognised**. Its few markers still show on the Teyvat layer of the big map.

## Is it safe for my account?

The overlay is a separate, see-through window. It

- does **not** read or change the game's memory or files,
- injects **nothing** (no DLL, no graphics hook),
- sends **no** keys or clicks to the game.

To know where the map is, it takes a normal screen capture, the same way OBS or Discord screen sharing
does. HoYoverse doesn't officially approve any overlay, so nobody can promise zero risk, but a window
that never touches the game is the safest way to build one.

## Troubleshooting

- **No markers:** Genshin's exclusive fullscreen hides every other window. Start the game with
  **Start Genshin borderless** from the tray menu, or choose window mode in the game's graphics
  settings. With several monitors, pick the right one under **Screen with the game** in the tray menu.
- **Hotkeys don't work in game:** Genshin runs as administrator, and Windows only passes hotkeys to
  programs with the same rights. The overlay starts a small helper for F7–F10 and Windows asks once
  for permission. If you declined: tray menu → **Enable hotkeys in game**. The panel also opens with
  the tab on the map.
- **"Screen capture failed":** the overlay was started as administrator. Start it normally.
- **A key is taken:** the overlay tells you on start. Change it in the settings file.
- **Markers look off:** open an issue on this repository with a screenshot of the open map
  (`Win` + `Print`).

## Settings

Tray menu → **Advanced** → **Open settings file**, then **Reload settings**.

| Key | Meaning |
|---|---|
| `hotkeys` | Keys, e.g. `"F7"`, `"Alt+M"`, `"Ctrl+Shift+F1"` (easier: panel → **Settings**) |
| `markerSize` | Marker size in pixels at 1080p (also in the panel settings) |
| `language` | `"en"` or `"de"`; empty = from the setup or Windows |
| `showInCaptures` | `true` = overlay shows up in screenshots, recordings and streams (also in the panel settings) |
| `minimap` | `true` = markers on the minimap, off by default (also in the panel settings and tray menu) |
| `nearbyRadius` | How close a marker must be for the Alt+E prompt, in map pixels (default 7) |
| `askProfile` | `false` = don't ask for the profile on start (also in the profile window) |
| `onGameClose` | What to do when Genshin closes (Windows): `"ask"` (default), `"tray"` = stay in the tray, `"quit"` = quit after a minute (also in the panel settings and tray menu) |
| `genshinPath` | Path to `GenshinImpact.exe` if it isn't found automatically |

## Privacy

The overlay downloads marker data, photos and the map recognition from
`genshin-map-overlay.pages.dev`, and YouTube preview images for spots with a video. It uploads
nothing. Screen captures stay on your PC and are never saved.

## Uninstall

Windows Settings → Apps → **Genshin Map Overlay**. Settings, cache and found markers are in
`%APPDATA%\Genshin Map Overlay` and can be deleted afterwards.

## Building from source

Requires [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
```

```bash
npm start
```

Build the installer (ends up in `dist\`):

```bash
npm run dist
```

The Windows build workflow does the same on GitHub Actions and keeps the installer as a build artifact
of each run. It fails if `productName` or `appId` in `package.json` change, because the build would then
stop reading your saved markers and profiles.

| Path | Contents |
|---|---|
| `src/main.js` | Main process: windows, hotkeys, tray, data |
| `src/overlay/` | Transparent overlay: markers, panel, spot card |
| `src/tracker/` | Hidden window: screen capture and map recognition (ORB + optical flow) |
| `src/data/` | Download and cache of the data, categories, found markers |
| `src/shared/` | Code shared by overlay, tracker and tools (texts, map math, UI zones) |
| `server/` | Website and data server (Cloudflare Pages), the data itself isn't in the repository |
| `tools/match-test.js` | Test for the map recognition with real or synthetic screenshots |

## Credits

This is a fork of [GenshinMapOverlay](https://github.com/FlavioForci/GenshinMapOverlay) by FlavioForci,
who wrote the overlay and runs the marker data server it uses. The minimap tracking improvements are by
[w1ldy0uth](https://github.com/w1ldy0uth). The original repository had no licence file when this was
written (December 2026), and this fork doesn't add one.

Fan project, not affiliated with or endorsed by HoYoverse. Genshin Impact and all related names and
images are trademarks of HoYoverse. Marker data and photos come from the community of
[genshin-impact-map.appsample.com](https://genshin-impact-map.appsample.com).
