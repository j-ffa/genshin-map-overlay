# The minimap, floors and special maps

## Minimap

- Off by default. Switch it on in the panel under **Settings** (**Markers on the minimap**) or in the
  tray menu.
- After starting the overlay or after a teleport, open the map once with **M** and close it again.
  The map opens centered on you, so the overlay knows where you are and shows the ticked marker
  types on the minimap. Sometimes it locks on by itself right after a teleport, sometimes it needs this.
- While the minimap has no markers, a hint next to it says why. **Determining position …** means the overlay
  is working it out, and a rose ring pulses around the minimap while it does, with waves travelling outward (the ring starts the
  moment you close the map, the words follow a moment later). It takes a few seconds, so there is no need to
  open the map again. **Position unknown** (after a loading screen, or when you start the game and nothing has
  been found yet) and **Position not found** mean it needs the big map: open it with **M**, wait until its
  markers show up (that is when the overlay knows where you are), then close it. The start-of-game hint only
  shows while the game world is on screen, not on the login screen, in menus or in dialogues. The ring and the
  hints stay away on their own whenever the minimap isn't on screen: in the Paimon menu, the quest and
  reputation lists, the big map that is opening, loading screens and dialogues. The overlay looks for the
  game's own icons next to the minimap (Paimon and two round icons) to know that; if it never finds them
  (another game layout), it behaves as before and keeps showing the hints. These hints stay until the markers show, so they don't disappear while you still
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

## Layers and special maps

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
- Markers can drift from their true position, most noticeably underwater in Fontaine.
- Known gap: on the layer **Abandoned Laboratory: Ruin Outskirts** (the small island south of the Central
  Laboratory Ruins in Fontaine) the big map isn't recognised in the game and the hint says **Map not
  recognised**. Its few markers still show on the Teyvat layer of the big map.

## What has been checked in the game

On Windows with a 1440p monitor, by the fork's author:

- The minimap tracking is clearly better than in 1.1.5. After a teleport it sometimes locks on at once and
  sometimes only after opening and closing the map once (Enkanomiya and Natlan's Sulfurous Veins most often).
- Markers show on both the big map and the minimap in Natlan, Enkanomiya, The Chasm, Temple of Space, Frost Moon,
  Ancient Sacred Mountain and the Fortress of Meropide.
  Diving and resurfacing in Fontaine works too (the overlay flashes briefly when the layer changes).
- The hints next to the minimap, the daily marker data check, the quit window, the Alt+E fix and the quest import
  all work.

Not confirmed in the game yet: the Sea of Bygone Eras and dungeons.
