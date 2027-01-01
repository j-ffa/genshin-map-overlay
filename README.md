# Genshin Map Overlay (fork)

Every map marker, right on your **in-game map**. Press **M** in Genshin Impact and the overlay lays chests,
oculi, puzzles and 690+ more marker types onto the map, with a photo of every spot. It never touches the game:
it is a see-through window on top of it.

![The overlay on the in-game map: markers on the map and the marker panel on the right](docs/images/overlay-map.jpg)

> **A fork of [GenshinMapOverlay](https://github.com/FlavioForci/GenshinMapOverlay) by FlavioForci**, who made the
> overlay and deserves the credit. If you find it useful, please go and support them there; their README has their
> website, Discord and Ko-fi. Problems with this fork's changes belong here, not with them.

## What you get

- Markers on the big map **and on the minimap** while you explore. Walk up to one and press **Alt+E** to mark it
  as found.
- The community's photo of each spot, found markers per profile, automatic backups. The markers, photos and
  comments come from the community of [genshin-impact-map.appsample.com](https://genshin-impact-map.appsample.com),
  so a big thank-you to them.
- Underwater and underground floors and special maps: Fontaine's depths, caves, Enkanomiya, The Chasm,
  Ancient Sacred Mountain, Natlan and more.
- A hint next to the minimap that says what the overlay is doing while it has no markers.
- Optional: tick off your finished world quests in one go, with the separate [quest scanner](scanner/README.md).

![The minimap with markers and the prompt "Hydroculus nearby, Alt+E: mark as found"](docs/images/minimap.png)

## What's new in this fork

Better minimap tracking (from [w1ldy0uth](https://github.com/w1ldy0uth)'s pull request #5 on the original),
floors and special maps, Natlan, marker data checked once a day, quest import and scanner, and a question whether
to keep the overlay in the tray when you close the game. See the [changelog](CHANGELOG.md).

## Install

**The first release isn't published yet.** Until it is, you can [build the installer yourself](docs/building.md).
Once there is a release:

1. Run `GenshinMapOverlay-Setup-<version>.exe`. Windows may say **"Windows protected your PC"** because the app
   isn't code-signed: click **More info**, then **Run anyway**.
2. The overlay starts in the system tray (compass icon next to the clock) and downloads its data the first time.
3. Start the game from the tray menu with **Start Genshin borderless**.
4. Open the map in game with **M**. The markers appear on their own.

Installing over the original overlay keeps your found markers and profiles.

## First steps

| Key | What it does |
|---|---|
| **M** (in game) | Open the map, markers appear automatically |
| **F8** | Open or close the marker panel: pick which types to show, search, settings |
| **Right-click** a marker | Mark it as found (or not found again) |
| **Alt+E** | Mark the marker next to you as found, while the prompt beside the minimap shows |

Switch the minimap markers on under **Settings** in the panel. After a teleport, open the map once with **M** and
close it again so the overlay knows where you are.

Marked one by mistake? **Settings → Recently marked** lists the markers you marked since the overlay started, newest
first, each with an **Undo** button. The panel's title line also tells you which version and build you run.

## Good to know

- Windows 10 (2004 or newer) or 11, with Genshin in **borderless or window mode**, not exclusive fullscreen.
  This fork is built and tested on Windows only.
- Use the game's **fixed minimap** (north always up). The rotating one isn't supported.
- Tested at 1080p and 4K by the original author, and at 1440p with this fork. The minimap is tested at 16:9 only.
- The overlay reads no game memory, injects nothing and sends no keys or clicks. HoYoverse doesn't approve any
  overlay, so nobody can promise zero risk. Your found markers stay on your PC.

## More

[Install and uninstall](docs/install.md) · [All keys, profiles, quest import, settings](docs/usage.md) ·
[Minimap, floors and special maps](docs/minimap-and-maps.md) · [Troubleshooting](docs/troubleshooting.md) ·
[Safety and privacy](docs/privacy-and-safety.md) · [Building from source](docs/building.md) ·
[Changelog](CHANGELOG.md)

Found a problem? Open an issue on this repository, with a screenshot of the open map if the markers look off.

## Credits

A fork of [GenshinMapOverlay](https://github.com/FlavioForci/GenshinMapOverlay) by FlavioForci, who wrote the
overlay and runs the marker data server it uses. The minimap tracking improvements are by
[w1ldy0uth](https://github.com/w1ldy0uth). The original repository had no licence file when this was written
(December 2026), and this fork doesn't add one.

Fan project, not affiliated with or endorsed by HoYoverse. Genshin Impact and all related names and images are
trademarks of HoYoverse. Marker data and photos come from the community of
[genshin-impact-map.appsample.com](https://genshin-impact-map.appsample.com).
