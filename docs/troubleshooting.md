# Troubleshooting

- **No markers:** Genshin's exclusive fullscreen hides every other window. Start the game with
  **Start Genshin borderless** from the tray menu, or choose window mode in the game's graphics
  settings. With several monitors, pick the right one under **Screen with the game** in the tray menu.
- **No markers on the minimap:** open the map once with **M**, wait until its markers show, and close it again.
  The hint next to the minimap says which step it is waiting for. The minimap also has to be the game's **fixed**
  one (north up); see [minimap-and-maps.md](minimap-and-maps.md).
- **Hotkeys don't work in game:** Genshin runs as administrator, and Windows only passes hotkeys to
  programs with the same rights. The overlay starts a small helper for F7–F10 and Windows asks once
  for permission. If you declined: tray menu → **Enable hotkeys in game**. The panel also opens with
  the tab on the map.
- **"Screen capture failed":** the overlay was started as administrator. Start it normally.
- **A key is taken:** the overlay tells you on start. Change it under **Settings** in the panel or in the
  settings file ([usage.md](usage.md)).
- **Markers look off:** open an issue on this repository with a screenshot of the open map
  (`Win` + `Print`) and the version and build line from the panel's title ([usage.md](usage.md)). Minimap markers
  that drift while you move: check that **Visible in screenshots** under **Settings** is off, it is meant for
  debugging only.
- **"Map recognition failed: ReferenceBuilder is not defined"** (first start without saved data, or run from
  source): fixed in this fork, see the changelog. Update to a newer build.
- **A floor or special map isn't recognised:** `overlay.log` (in `%APPDATA%\Genshin Map Overlay`) has lines
  starting with `layers:` that say what the overlay saw. Attach them to the issue. If you also attach pictures from
  the `minimap-debug` folder, cover your UID first ([privacy-and-safety.md](privacy-and-safety.md)).
