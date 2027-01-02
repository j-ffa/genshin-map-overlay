# Changelog

What changed in this fork compared with the original's version 1.1.5 (Snezhnaya update). Newest first.

## 1.1.5-fork.1 (not published yet)

### Added

- **Quest import and scanner.** A separate [quest scanner](scanner/README.md) reads the finished quests off the
  game's reputation lists and writes a file. **Import quest list…** in the profile window marks the matching
  world quest markers as found, asks first, backs up the list and offers **Undo**. 536 of 593 world quest markers
  are linked to their quest ([format](docs/quest-list-format.md)). The scanner shows a small status window on top
  of the game that says what to scroll next and when a list is complete. It has read Mondstadt, Liyue, Inazuma and
  Sumeru, two Natlan tribes and two Nod-Krai and two Snezhnaya meeting points in the game, every row and every
  count matching the game's own; Fontaine and the other Natlan tribes and meeting points haven't been tried.
- **Fresher marker data.** The overlay takes markers and names from the map's own servers at most once a day, so
  new markers (Kresnik's Torches, cooking ingredients, …) show up. Your found markers are kept. If the download
  fails, a good cached copy stays in use.
- **Hints next to the minimap** while it has no markers: *Determining position …*, *Position unknown*,
  *Position not found* and *Map not recognised*, with what to do. *Position unknown* also comes up when you
  start the game, once the game world is on screen (not on the login screen, in menus or in dialogues).
- **Floors and special maps.** The overlay recognises underwater and underground floors (Fontaine's depths,
  caves, dungeons, mountains) and the special maps Enkanomiya, The Chasm: Underground Mines, the Sea of Bygone
  Eras, Ancient Sacred Mountain, Temple of Space and Frost Moon, and shows the markers of that floor on the big
  map and on the minimap. The Fortress of Meropide works. The recognition data
  ships inside the installer.
- **Natlan** is recognised reliably, on the big map and on the minimap.
- **Better minimap tracking**, from [w1ldy0uth](https://github.com/w1ldy0uth)'s pull request #5 on the original:
  it keeps tracking after menus, recovers after losing the map, resets during loading screens and finds you
  again after some teleports.
- **Recently marked list with Undo** under **Settings**, for markers marked by mistake (including with **Alt+E**).
  It starts empty after a restart.
- **Version and build** under the panel's title and in the tray menu, so you can see which installer you run.
- **A rose ring with waves around the minimap** while the overlay works out your position. It starts the moment
  you close the map, before the words of the hint come up. It sits on the game's own minimap rim, pulses, and
  sends two rings outward like waves. It and the hints hide while the minimap isn't on screen (menus, the big
  map, loading screens, dialogues). It costs next to nothing: only two layers fade and grow, and nothing runs
  while it is off.
- **A new look: rosé waves.** The gold, cream and navy are gone: a plum panel, a rose accent, dark glass rows
  and soft corners, in the side panel, Settings, the spot card, the hints, the quit question and the profile
  window. The **Alt+E** prompt is a pill with the key in its own box. The installer's app icon and the tray
  icon are unchanged.
- **Five colour themes** under **Settings → Theme**: Rosé (the default, the look above), Graphite, Lagoon,
  Amethyst and Ember. A theme changes the colours of the panel, the hints, the ring around the minimap, the
  rings on the map, the profile window and the quit question, all at once; shapes and layout stay the same.
  The app icon and the tray icon keep their colours.
- **A question when you close the game**: keep the overlay in the tray or quit, with **Remember my choice**.
  Windows only.
- **A Windows build workflow** and draft releases, see [docs/building.md](docs/building.md).

### Changed

- **The installer installs for your Windows account only.** The original also offered "anyone using this
  computer", which needs administrator rights and was a second way to install that nobody tested. That page is
  gone. An existing installation of your account is updated in place and keeps your profiles. If the installer finds
  a copy for all users, it says so and asks first. See [docs/install.md](docs/install.md).

### Fixed

- After marking a marker with **Alt+E**, the "marked as found" card shows that marker, not the next one in range.
- The minimap starts on the Fortress of Meropide's floors, and on the surface in places with many of the game's
  own minimap icons (those icons are left out of the match).
- Floors that lie next to each other are told apart better on the minimap and on the big map.
- A missing file on the data server no longer wipes a good cached copy and stops all markers from loading.
- **Map recognition could not be built** on a first start without saved data (and when run from source): the
  overlay said "ReferenceBuilder is not defined" (issue #23, reported by Arthra-X). It builds now.
- The Shrines of Depths were listed as "Mondstadt" in the Chests category. They are named **Shrine of Depths**
  (**Schrein der Tiefe**) now; found marks are untouched.
- **Visible in screenshots** now carries a warning that it is for debugging (minimap markers drift with it on).
- **Big-map markers hung over the game** for about a minute while walking around Petrichor, with the map closed.
  The overlay believed the big map was open (a weak match against one spot on it) and held that until the view
  changed. It no longer accepts a frame as the big map while the game's own interface (Paimon, the icons top left)
  is on screen, and lets go of a map lock that sees it. The floor search no longer accepts a match on Teyvat with
  its looser limits.
- **Minimap markers stayed top left over a menu** (seen in the artifact menu, in Petrichor: the minimap tracker
  kept a position while the menu covered the minimap). The minimap markers now hide while the game's interface is
  gone, as the ring and the hints already did, and come back with it.

### Known gaps

- On **Abandoned Laboratory: Ruin Outskirts** (Fontaine) the big map isn't recognised. Its few markers still show
  on the Teyvat layer.
- The Sea of Bygone Eras and dungeons haven't been confirmed in the game yet.
- Markers can drift from their true position, most noticeably underwater in Fontaine.
- Only the game's fixed (north-up) minimap is supported.
