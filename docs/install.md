# Installing

> The first release of this fork isn't published yet. Until it is, build the installer yourself:
> [building.md](building.md). The steps below are for the installer once you have it.

## Requirements

- Windows 10 (version 2004 or newer) or Windows 11
- Genshin Impact for PC, in borderless or window mode (not exclusive fullscreen, see
  [troubleshooting](troubleshooting.md))
- Tested at 1920×1080 and 4K by the original author. This fork is also used on a 1440p monitor.
- For the minimap: the game's **fixed** minimap, where north always stays up. The rotating minimap, which turns as
  your character turns, is not supported, because the overlay compares the minimap with a map that has north at
  the top.

## Steps

1. Run `GenshinMapOverlay-Setup-<version>.exe`. Windows may say **"Windows protected your PC"** because the app
   isn't code-signed yet: click **More info**, then **Run anyway**.
2. Pick the install folder (the default is fine) and the overlay language (English or German), then install.
   The installer installs for your own Windows account only: no admin rights, no UAC prompt, and no "all users"
   option.
3. The overlay starts and sits in the system tray (compass icon next to the clock). On first start it downloads
   the marker data and map recognition, which takes a few seconds.
4. Start the game from the tray menu with **Start Genshin borderless**.
5. Open the map in game with **M**. The markers appear on their own.

Tip: tray menu → **Start with Windows**, so the overlay is always ready.

## Installing over the original

This fork uses the same app name and data folder as the original (`%APPDATA%\Genshin Map Overlay`), so installing
it over the original keeps your found markers and profiles. If you want to be safe, copy that folder first.

## If a copy for all users is already installed

The original's installer could also install "for anyone using this computer". This fork's installer doesn't
replace such a copy, because that needs administrator rights. If it finds one, it says so and asks before
installing a second copy for your account. The better way is to answer **No**, remove the all-users copy under
Windows Settings → Apps → **Genshin Map Overlay**, and run the installer again. Your profiles and found markers
are in `%APPDATA%\Genshin Map Overlay`, not in the program folder, and both copies would share them.

## macOS (Apple Silicon, beta)

The original has a Mac version for Apple Silicon (M1 and newer). It isn't tested as much as the Windows version
yet. This fork's changes are only built and tested on Windows, so the steps below are for the original's Mac
download.

1. Download `GenshinMapOverlay-<version>-mac-arm64.zip` from the original's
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

## Uninstalling

Windows Settings → Apps → **Genshin Map Overlay**. Settings, cache and found markers are in
`%APPDATA%\Genshin Map Overlay` and can be deleted afterwards.
