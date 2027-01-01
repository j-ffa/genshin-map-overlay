# Building from source

Requires [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
```

```bash
npm start
```

Build the Windows installer (ends up in `dist\`):

```bash
npm run dist
```

The first start of a build from source prepares the recognition data for the floors and special maps in the
background (see [minimap-and-maps.md](minimap-and-maps.md)). The installer from the workflow below ships it ready.

## The Windows build workflow

`.github/workflows/windows.yml` builds the installer on a GitHub Windows runner and keeps it as a build artifact
of each run (30 days). It runs on every push to a branch, and by hand under **Actions → Windows build → Run
workflow**.

- It fails if `productName` or `appId` in `package.json` change, because the build would then stop reading your
  saved markers and profiles.
- Run by hand on `main` with **release** ticked, it also creates a **draft** release `v<version from
  package.json>` with the installer attached. It never publishes: that is done by hand on GitHub. Raise the
  version in `package.json` before a new release (`1.1.5-fork.1` → `1.1.5-fork.2`).

`.github/workflows/scanner.yml` does the same for the [quest scanner](../scanner/README.md).

## Tests

Run with `npm run test:<name>`: `layers`, `gamewatch`, `minimapstatus`, `mapui`, `questlinks`, `questimport`,
`store`, and `match` for the map recognition. Some of them download map pictures, so they need network access.

## Code layout

| Path | Contents |
|---|---|
| `src/main.js` | Main process: windows, hotkeys, tray, data |
| `src/overlay/` | Transparent overlay: markers, panel, spot card |
| `src/tracker/` | Hidden window: screen capture and map recognition (ORB + optical flow), minimap, floors |
| `src/data/` | Download and cache of the data, categories, layers, quest links, found markers |
| `src/profiles/` | Profile window and quest import |
| `src/shared/` | Code shared by overlay, tracker and tools (texts, map math, UI zones, layers) |
| `scanner/` | The separate quest scanner (Python) |
| `server/` | Website and data server (Cloudflare Pages), the data itself isn't in the repository |
| `tools/` | Test and data tools, e.g. `match-test.js` for the map recognition with real or synthetic screenshots |
| `docs/` | These documents |
