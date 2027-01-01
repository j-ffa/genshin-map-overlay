# Is it safe for my account? Privacy

## Safety

The overlay is a separate, see-through window. It

- does **not** read or change the game's memory or files,
- injects **nothing** (no DLL, no graphics hook),
- sends **no** keys or clicks to the game.

To know where the map is, it takes a normal screen capture, the same way OBS or Discord screen sharing
does. HoYoverse doesn't officially approve any overlay, so nobody can promise zero risk, but a window
that never touches the game is the safest way to build one.

The [quest scanner](../scanner/README.md) is a separate program that also only looks at the picture of the game
window. It presses no keys and moves no mouse.

## What it downloads

The overlay uploads nothing. Screen captures are read in memory and thrown away, apart from a few debug pictures
(see below). It downloads:

- **Marker data, photos and the map recognition** from the original's data server,
  `genshin-map-overlay.pages.dev`. That copy is a snapshot from November 2026.
- **Fresher markers and marker names** straight from the marker map's own servers
  (`game-data.lemonapi.com`, `genshin-impact-map.appsample.com`), at most once a day. If that fails, it keeps
  using what it has. Your found markers don't change when the data does.
- **Map pictures, marker icons and the community's comments and photos** from the same map's servers
  (`game-cdn.appsample.com`, `cache-v2.lemonapi.com`).
- **YouTube preview images** for spots with a video.

Everything it downloads is cached in `%APPDATA%\Genshin Map Overlay\cache`.

## What it saves on your PC

Settings, profiles, found markers, backups and the log (`overlay.log`) are in `%APPDATA%\Genshin Map Overlay`.
The overlay never sends them anywhere.

### Debug pictures

To find out why the minimap or a teleport wasn't recognised, the overlay saves a few pictures in
`%APPDATA%\Genshin Map Overlay\minimap-debug`. At most 40 are kept, the oldest are deleted, and you can delete the
folder whenever you like.

- **Minimap comparison sheets:** the minimap corner of the screen next to the map art, up to 24 per session. They
  show nothing else of the screen.
- **Teleport pictures:** the whole screen, at most 4 per session, saved when the teleport selection bar was on
  screen but the waypoint or the map wasn't recognised. The map screen shows your **UID** in its bottom-right corner,
  so these pictures can contain it.

They stay on your PC. If you attach one to an issue, cover the UID and anything else personal first.
