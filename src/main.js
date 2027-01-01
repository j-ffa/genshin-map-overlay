// Hauptprozess: overlay (über dem Spiel, durchklickbar) + tracker (unsichtbar, Bildvergleich).
// Kein Zugriff aufs Spiel, keine Eingaben. Hotkeys per RegisterHotKey, kein Tastatur-Hook.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFile, spawn, spawnSync } = require('child_process');
const {
  app, BrowserWindow, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, Tray, nativeImage, screen, session, shell, systemPreferences,
} = require('electron');
const config = require('./config');
const I18n = require('./shared/i18n');
const { DataStore } = require('./data/store');
const { FoundStore } = require('./data/found');
const { FoundHistory } = require('./data/found-history');
const { ProfileStore } = require('./data/profiles');
const backup = require('./data/backup');
const QuestImport = require('./data/quest-import');
const QUEST_LINKS = require('./data/quest-links.json');
const TILESET = require('./data/tileset');
const LAYERS = require('./data/layers.json');
const Layers = require('./shared/layers');
const hotkeyHelper = require('./hotkey-helper');
const hudSample = require('./hud-sample-main'); // TEST BUILD ONLY (corner pictures), see src/hud-sample-main.js
const { GameWatch, MODES: GAME_CLOSE_MODES } = require('./game-watch');
const BuildInfo = require('./build-info');

const ICON_PATH = path.join(__dirname, '..', 'assets', 'icon.png');
// Windows: Admin-/UIPI-Themen, Tasten-Helfer, Genshin-Start. macOS: Panel über Vollbild, Aufnahme-Freigabe
const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
// Windows fragt beim Klick, ob das Fenster aktiv werden soll
const WM_MOUSEACTIVATE = 0x0021;

let cfg;
let lang = 'en';
let store;
let profiles;
let found;
// Markers marked one by one since the app started (overlay: Settings → Recently marked), memory only
const foundHistory = new FoundHistory();
let markerData = null;
let overlayWin;
let trackerWin;
let profileWin = null;
let gameClosedWin = null;
let tray;
let build;
let quitting = false;
let saveTimer;
let gameWatchTimer = null;
const state = {
  tracker: { phase: 'starting', key: 'status.starting', progress: 0 },
  // Zusatzebenen werden im Hintergrund vorbereitet, während Teyvat schon läuft: null oder { key, params, progress }
  extras: null,
  locked: false,
  hotkeyErrors: [],
  isAdmin: false,
  helperConnected: false,
  // Marker-Id, die das Overlay gerade „in der Nähe“ anbietet (Nähe-Taste), sonst null
  nearby: null,
  // Ebene der Karte bzw. der Minimap (Index in markerData.layers), nur fürs Protokoll
  mapLayer: 0,
  minimapLayer: 0,
  // Panel nimmt gerade eine neue Taste auf: Kürzel solange abgemeldet
  keyCapture: false,
};

const tr = (key, params) => I18n.t(lang, key, params);

// Version and commit of this build for the panel and the tray menu (in the current language)
const buildLabel = () => BuildInfo.label(build, tr);

// Beim Beenden laufen Timer evtl. noch, obwohl die Fenster schon zerstört sind
const alive = (win) => !!win && !win.isDestroyed();
const timers = [];

const bridge = new hotkeyHelper.HotkeyBridge({
  onHotkey: (name) => {
    const action = HOTKEY_ACTIONS[name];
    if (action) action();
  },
  onStatus: ({ connected, errors }) => {
    state.helperConnected = connected;
    if (connected && errors === null) {
      globalShortcut.unregisterAll();
      return;
    }
    if (connected) {
      state.hotkeyErrors = errors;
      notify(errors.length ? tr('notice.helperActivePartial', { keys: hotkeyErrorText() }) : tr('notice.helperActive'));
      sendToOverlay('settings', publicSettings());
      updateTrayMenu();
    } else {
      registerHotkeys();
    }
  },
  log: (text) => log(text),
});

// ---------- Protokoll ----------

// %APPDATA%\Genshin Map Overlay\overlay.log, rotiert bei ~1 MB
function log(text) {
  try {
    const file = path.join(app.getPath('userData'), 'overlay.log');
    if (fs.existsSync(file) && fs.statSync(file).size > 1024 * 1024) fs.renameSync(file, `${file}.old`);
    fs.appendFileSync(file, `${new Date().toISOString()} ${text}\n`, 'utf8');
  } catch {
    // Log-Fehler ignorieren
  }
}

// ---------- Start ----------

if (hotkeyHelper.isHelperProcess()) {
  hotkeyHelper.runHelper();
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => setActive(true));
  app.whenReady().then(start);
}

app.on('before-quit', () => {
  quitting = true;
  timers.forEach((timer) => clearInterval(timer));
  clearTimeout(gameWatchTimer);
  if (found) found.flush();
});
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => {});

// Tray-Auswahl > Setup (language.txt) > Windows-Sprache
function resolveLanguage() {
  if (cfg.language) return I18n.resolve(cfg.language);
  try {
    const chosen = fs.readFileSync(path.join(path.dirname(process.execPath), 'language.txt'), 'utf8').trim();
    if (chosen) return I18n.resolve(chosen);
  } catch {
    // ohne Setup (z. B. Entwicklung)
  }
  return app.getLocale().toLowerCase().startsWith('de') ? 'de' : 'en';
}

async function start() {
  Menu.setApplicationMenu(null);
  if (IS_MAC) app.dock.hide();
  build = BuildInfo.load({ version: app.getVersion(), packaged: app.isPackaged });
  cfg = config.load();
  lang = resolveLanguage();
  if (cfg.tileset) Object.assign(TILESET, cfg.tileset);
  store = new DataStore(path.join(app.getPath('userData'), 'cache'), TILESET, cfg.serverUrl);
  profiles = new ProfileStore(app.getPath('userData'));
  openFound();
  state.isAdmin = isAdmin();
  log(`start: Version ${app.getVersion()}, Build ${build.commit ? build.commit + (build.dirty ? '-dirty' : '') : 'unbekannt'}${build.source ? ' (Quellcode)' : ''}, Electron ${process.versions.electron}, Sprache ${lang}, Admin ${state.isAdmin}, Bildschirme ${screen.getAllDisplays().map((d) => `${d.id}:${d.size.width}x${d.size.height}@${d.scaleFactor}`).join(' ')}`);

  setupCapture();
  createOverlay();
  createTracker();
  createTray();
  registerHotkeys();
  checkScreenPermission();
  if (cfg.askProfile) showProfiles();
  watchGame();

  for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) {
    screen.on(event, () => {
      placeOverlay();
      updateTrayMenu();
    });
  }
  timers.push(setInterval(keepOnTop, 2000));
  timers.push(setInterval(pollCursor, 33));
  timers.push(setInterval(() => maybeStartHelper(false), 10000));
  timers.push(setTimeout(() => maybeStartHelper(false), 3000));
  if (state.isAdmin) notify(tr('notice.adminCapture'));

  loadMarkerData(false);
  if (!cfg.active && IS_WIN) {
    tray.displayBalloon({
      title: tr('balloon.runningTitle'),
      content: tr('balloon.runningText', { key: cfg.hotkeys.toggleOverlay }),
      iconType: 'info',
    });
  }
}

function isAdmin() {
  return IS_WIN && spawnSync('net', ['session'], { windowsHide: true, stdio: 'ignore' }).status === 0;
}

// macOS fragt beim ersten Aufnehmen nach, wirksam erst nach Neustart der App
function checkScreenPermission() {
  if (!IS_MAC) return;
  const status = systemPreferences.getMediaAccessStatus('screen');
  log(`macOS Bildschirmaufnahme: ${status}`);
  if (status !== 'granted') notify(tr('notice.macScreenPermission'));
}

async function loadMarkerData(force) {
  const forLang = lang;
  try {
    markerData = await store.loadMarkers({
      force,
      lang,
      // frischere Marker von der Quelle kommen im Hintergrund nach (höchstens einmal je Tag)
      onLive: (data) => {
        // Sprache inzwischen gewechselt: das neue Laden holt die Daten selbst aus dem Cache
        if (forLang !== lang) return;
        markerData = data;
        sendToOverlay('data:markers', markerData);
        logMarkerData();
      },
    });
    sendToOverlay('data:markers', markerData);
    logMarkerData();
    if (force) notify(tr('notice.dataUpdated'));
  } catch (err) {
    notify(tr('notice.dataFailed', { error: err.message }));
  }
}

// Herkunft der Marker im Protokoll
function logMarkerData() {
  if (!markerData) return;
  const stand = Number.isFinite(markerData.updatedAt) ? new Date(markerData.updatedAt).toISOString().slice(0, 10) : '?';
  log(`data: ${markerData.markers.count} Marker, Quelle ${markerData.source || '?'}, Stand ${stand}`);
  logMissingFound();
}

// Gefundene Marker, die es in den Daten nicht gibt: die IDs bleiben in der Datei, es wird nur nichts gezeichnet
function logMissingFound() {
  if (!markerData || !found) return;
  const known = new Set(markerData.markers.id);
  const missing = found.list().filter((id) => !known.has(id)).length;
  if (missing) log(`found: ${missing} gefundene Marker-IDs gibt es in den Daten nicht (mehr), sie bleiben in der Datei`);
}

// ---------- Fenster ----------

function targetDisplay() {
  return screen.getAllDisplays().find((d) => d.id === cfg.displayId) || screen.getPrimaryDisplay();
}

function createOverlay() {
  overlayWin = new BrowserWindow({
    ...targetDisplay().bounds,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    // macOS: NSPanel, kann über Vollbild-Apps liegen
    ...(IS_MAC ? { type: 'panel' } : {}),
    skipTaskbar: true,
    alwaysOnTop: true,
    title: 'Genshin Map Overlay',
    icon: ICON_PATH,
    webPreferences: {
      preload: path.join(__dirname, 'overlay', 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });
  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  if (IS_MAC) overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWin.setIgnoreMouseEvents(true, { forward: true });
  // Aus Aufnahmen ausblenden, sonst sieht der Tracker die eigenen Marker
  overlayWin.setContentProtection(!cfg.showInCaptures);
  overlayWin.loadFile(path.join(__dirname, 'overlay', 'index.html'));
  // Kommt nur an, wenn Chromiums Kindfenster fehlt: dann verschluckt das Overlay jeden Klick
  if (IS_WIN) overlayWin.hookWindowMessage(WM_MOUSEACTIVATE, () => setTimeout(repairOverlay, 0));
  overlayWin.webContents.on('did-finish-load', () => {
    if (state.keyCapture) {
      state.keyCapture = false;
      registerHotkeys();
    }
    // Neue Seite fängt nichts, alter Fang-Zustand darf nicht hängen bleiben
    overlayWin.setIgnoreMouseEvents(true, { forward: true });
    sendToOverlay('settings', publicSettings());
    sendToOverlay('found:all', found.list());
    sendRecent();
    sendToOverlay('tracker:status', localizedStatus());
    sendToOverlay('tracker:extras', localizedExtras());
    if (markerData) sendToOverlay('data:markers', markerData);
    for (const text of pendingNotices) sendToOverlay('notice', text);
    pendingNotices = [];
    if (cfg.active) showOverlay();
  });
  overlayWin.on('close', (event) => {
    if (!quitting) event.preventDefault();
  });
}

function placeOverlay() {
  if (!alive(overlayWin)) return;
  overlayWin.setBounds(targetDisplay().bounds);
}

function showOverlay() {
  if (!alive(overlayWin)) return;
  placeOverlay();
  overlayWin.showInactive();
  // Windows kürzt neue Fenster auf den Bereich über der Taskleiste → nochmal setzen
  placeOverlay();
  keepOnTop();
  // Nach hide() fehlt Chromiums Kindfenster über der Seite, dann verschluckt das Overlay
  // jeden Klick (WM_MOUSEACTIVATE). Nur neu laden bringt es zurück
  if (IS_WIN && overlayWasHidden) {
    overlayWasHidden = false;
    overlayWin.webContents.reload();
  }
}

let overlayWasHidden = false;
function hideOverlay() {
  if (!alive(overlayWin)) return;
  overlayWin.hide();
  overlayWasHidden = true;
}

// Fehlt das Kindfenster doch (z. B. nach Dialogen im Spiel): Seite neu laden, höchstens alle 5 s
let lastRepair = 0;
function repairOverlay() {
  if (!alive(overlayWin) || !overlayWin.isVisible() || Date.now() - lastRepair < 5000) return;
  lastRepair = Date.now();
  log('overlay: Klick kam nicht an (WM_MOUSEACTIVATE) – Seite neu geladen');
  overlayWin.webContents.reload();
}

// Aufnahmeschutz mit auffrischen: ging nach Auflösungswechseln verloren, dann sieht der Tracker die eigenen Marker
function keepOnTop() {
  if (!alive(overlayWin) || !overlayWin.isVisible()) return;
  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  overlayWin.setContentProtection(!cfg.showInCaptures);
  // Profil-Abfrage bleibt über dem Overlay
  if (alive(profileWin) && profileWin.isVisible()) profileWin.moveTop();
  if (alive(gameClosedWin) && gameClosedWin.isVisible()) gameClosedWin.moveTop();
}

// Genshin (Admin) vorne → forward-Mausereignisse fehlen, Cursor daher selbst abfragen.
// Daran entscheidet das Overlay, ob es Klicks abfängt.
let lastCursor = null;
function pollCursor() {
  if (!alive(overlayWin) || !overlayWin.isVisible()) return;
  const point = screen.getCursorScreenPoint();
  const bounds = overlayWin.getBounds();
  const cursor = { x: point.x - bounds.x, y: point.y - bounds.y };
  if (lastCursor && lastCursor.x === cursor.x && lastCursor.y === cursor.y) return;
  lastCursor = cursor;
  sendToOverlay('cursor', cursor);
}

function createTracker() {
  trackerWin = new BrowserWindow({
    show: false,
    width: 400,
    height: 300,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, 'tracker', 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  trackerWin.loadFile(path.join(__dirname, 'tracker', 'index.html'));
  trackerWin.webContents.on('render-process-gone', (_e, details) => {
    log(`tracker: Prozess beendet (${details.reason}, Code ${details.exitCode})`);
    setTrackerStatus({ phase: 'error', key: 'status.crashed', params: { reason: details.reason }, progress: 0 });
    setTimeout(() => alive(trackerWin) && !quitting && trackerWin.reload(), 2000);
  });
}

// Nur der Tracker darf aufnehmen, ohne Dialog den Bildschirm des Overlays
function setupCapture() {
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    const trackerFrame = alive(trackerWin) && trackerWin.webContents.mainFrame;
    const isTracker = trackerFrame && request.frame
      && request.frame.processId === trackerFrame.processId && request.frame.routingId === trackerFrame.routingId;
    if (!isTracker) {
      callback({});
      return;
    }
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      const wanted = String(targetDisplay().id);
      const source = sources.find((s) => s.display_id === wanted) || sources[0];
      log(`capture: ${sources.length} Bildschirme, gewählt ${source ? `${source.id} (display ${source.display_id})` : 'keiner'}, gesucht display ${wanted}`);
      callback(source ? { video: source } : {});
    } catch (err) {
      log(`capture: getSources fehlgeschlagen – ${err && err.stack ? err.stack : err}`);
      callback({});
    }
  }, { useSystemPicker: false });
}

// ---------- Zustand ----------

function hotkeyErrorText() {
  return state.hotkeyErrors.map((name) => `${cfg.hotkeys[name]} (${tr(`hotkey.${name}`)})`).join(', ');
}

function publicSettings() {
  return {
    language: lang,
    hotkeys: cfg.hotkeysEnabled ? cfg.hotkeys : {},
    // Belegung fürs Einstellungen-Panel, auch wenn Hotkeys aus sind
    keybinds: cfg.hotkeys,
    hotkeysEnabled: cfg.hotkeysEnabled,
    hotkeyErrors: state.hotkeyErrors.map((name) => cfg.hotkeys[name]),
    enabledTypes: cfg.enabledTypes,
    hideFound: cfg.hideFound,
    showInCaptures: cfg.showInCaptures,
    minimap: cfg.minimap,
    nearbyRadius: cfg.nearbyRadius,
    opacity: cfg.opacity,
    markerSize: cfg.markerSize,
    active: cfg.active,
    profile: profileName(profiles.active),
    build: buildLabel(),
    // Genshin beobachten gibt es nur unter Windows, dort auch die Einstellung zeigen
    onGameClose: IS_WIN ? cfg.onGameClose : null,
  };
}

function trackerSettings() {
  const display = targetDisplay();
  return {
    active: cfg.active,
    levels: cfg.referenceLevels,
    tileset: TILESET,
    layers: LAYERS,
    fps: cfg.trackingFps,
    searchIntervalMs: cfg.searchIntervalMs,
    minimap: cfg.minimap,
    displaySize: { width: display.size.width * display.scaleFactor, height: display.size.height * display.scaleFactor },
  };
}

function sendToOverlay(channel, payload) {
  if (alive(overlayWin)) overlayWin.webContents.send(channel, payload);
}

// The overlay's Recently marked list: ids still found, newest first, with the time they were marked
function sendRecent() {
  if (!found || !profiles) return;
  sendToOverlay('found:recent', foundHistory.list(profiles.active, (id) => found.ids.has(id)));
}

function sendToTracker(channel, payload) {
  if (alive(trackerWin)) trackerWin.webContents.send(channel, payload);
}

function updateSettings(patch) {
  Object.assign(cfg, patch);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => config.save(cfg), 400);
  sendToOverlay('settings', publicSettings());
  updateTrayMenu();
}

// Tracker liefert nur i18n-Schlüssel
function localizedStatus() {
  const s = state.tracker;
  return { ...s, message: s.key ? tr(s.key, s.params) : s.message || '' };
}

function setTrackerStatus(status) {
  const changed = status.phase !== state.tracker.phase;
  state.tracker = status;
  const localized = localizedStatus();
  if (changed) log(`tracker-status: ${status.phase} – ${localized.message}`);
  sendToOverlay('tracker:status', localized);
  updateStatusTooltip();
}

function localizedExtras() {
  const e = state.extras;
  return e ? { ...e, message: tr(e.key, e.params) } : null;
}

function updateStatusTooltip() {
  if (!tray) return;
  const extras = localizedExtras();
  const base = localizedStatus().message;
  tray.setToolTip(tr('tray.tooltip', { status: extras ? `${base} · ${extras.message}` : base }));
}

// Fortschritt der Zusatzebenen; null = fertig oder nichts zu tun
function setExtras(extras) {
  const before = state.extras ? state.extras.key : null;
  state.extras = extras || null;
  const now = state.extras ? state.extras.key : null;
  if (before !== now && now) log(`extras: ${tr(now, state.extras.params)}`);
  sendToOverlay('tracker:extras', localizedExtras());
  updateStatusTooltip();
}

let pendingNotices = [];
function notify(text) {
  if (!alive(overlayWin) || overlayWin.webContents.isLoading()) pendingNotices.push(text);
  else sendToOverlay('notice', text);
}

// ---------- Aktionen ----------

function setActive(on) {
  updateSettings({ active: on });
  sendToTracker('tracker:settings', trackerSettings());
  updateNearbyHotkey();
  if (on) {
    showOverlay();
    notify(tr('notice.overlayOn'));
  } else {
    hideOverlay();
  }
}

// Marker auf der Minimap an/aus (Tray und Panel): Tracker hört dann auch mit der Minimap-Verfolgung auf
function setMinimap(on) {
  updateSettings({ minimap: on });
  sendToTracker('tracker:settings', trackerSettings());
}

function togglePanel() {
  if (!cfg.active) setActive(true);
  sendToOverlay('panel:toggle');
}

function toggleFoundVisibility() {
  updateSettings({ hideFound: !cfg.hideFound });
  notify(tr(cfg.hideFound ? 'notice.foundHidden' : 'notice.foundShown'));
}

function cycleOpacity() {
  const steps = cfg.opacitySteps;
  const index = steps.findIndex((s) => Math.abs(s - cfg.opacity) < 0.01);
  updateSettings({ opacity: steps[(index + 1) % steps.length] });
  notify(tr('notice.opacity', { value: Math.round(cfg.opacity * 100) }));
}

// Markernamen kommen aus dem Cache, kein Download
function setLanguage(code) {
  lang = I18n.resolve(code);
  updateSettings({ language: lang });
  sendToOverlay('tracker:status', localizedStatus());
  sendProfiles();
  loadMarkerData(false);
  notify(tr('notice.languageChanged'));
}

function setDisplay(id) {
  updateSettings({ displayId: id });
  placeOverlay();
  sendToTracker('tracker:settings', trackerSettings());
  sendToTracker('tracker:restart-capture');
}

function rebuildReference() {
  sendToTracker('tracker:rebuild');
}

function isGenshinRunning() {
  const res = spawnSync('tasklist', ['/FI', 'IMAGENAME eq GenshinImpact.exe', '/NH'], { windowsHide: true, encoding: 'utf8' });
  return /GenshinImpact\.exe/i.test(res.stdout || '');
}

// Auto-Start nur bei laufendem Genshin. UAC abgelehnt → erst wieder per Tray-Menü
let helperDeclined = false;
async function maybeStartHelper(force) {
  if (!IS_WIN || state.isAdmin || bridge.connected || !cfg.hotkeysEnabled) return;
  if (!force && (helperDeclined || !isGenshinRunning())) return;
  const ok = await bridge.start();
  if (!ok) {
    helperDeclined = true;
    notify(tr('notice.helperDeclined'));
  }
}

// Installationsordner aus der HoYoPlay-Registry
function findGenshinExe() {
  const candidates = [];
  if (cfg.genshinPath) candidates.push(cfg.genshinPath);
  const res = spawnSync('reg', ['query', 'HKCU\\Software\\Cognosphere\\HYP\\1_0\\hk4e_global', '/v', 'GameInstallPath'], {
    windowsHide: true,
    encoding: 'utf8',
  });
  const match = /GameInstallPath\s+REG_SZ\s+(.+)/.exec(res.stdout || '');
  if (match) candidates.push(path.join(match[1].trim(), 'GenshinImpact.exe'));
  return candidates.find((file) => fs.existsSync(file)) || null;
}

// Exklusives Vollbild verdeckt das Overlay → randloses Fenster per Unity-Startparameter
function launchGenshinBorderless() {
  if (isGenshinRunning()) {
    notify(tr('notice.genshinRunning'));
    return;
  }
  const exe = findGenshinExe();
  if (!exe) {
    notify(tr('notice.genshinNotFound'));
    return;
  }
  const display = targetDisplay();
  const width = Math.round(display.size.width * display.scaleFactor);
  const height = Math.round(display.size.height * display.scaleFactor);
  const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;
  const args = ['-popupwindow', '-screen-fullscreen', '0', '-screen-width', width, '-screen-height', height];
  const command = `Start-Process -FilePath ${quote(exe)} -WorkingDirectory ${quote(path.dirname(exe))} -ArgumentList ${args.map(quote).join(',')}`;
  const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true });
  ps.on('exit', (code) => {
    if (code !== 0) notify(tr('notice.genshinStartFailed'));
  });
  if (!cfg.active) setActive(true);
}

function reloadSettings() {
  const previousLang = lang;
  cfg = config.load();
  lang = resolveLanguage();
  sendToOverlay('settings', publicSettings());
  sendToTracker('tracker:settings', trackerSettings());
  registerHotkeys();
  placeOverlay();
  const serverChanged = store.serverUrl !== String(cfg.serverUrl || '').replace(/\/+$/, '');
  if (serverChanged) {
    store.serverUrl = String(cfg.serverUrl || '').replace(/\/+$/, '');
    store.manifestCache = null;
  }
  if (lang !== previousLang || serverChanged) {
    sendToOverlay('tracker:status', localizedStatus());
    loadMarkerData(false);
  }
  notify(tr('notice.settingsReloaded'));
}

// ---------- Profile ----------

const PROFILE_WIDTH = 420;

function backupDir() {
  return path.join(app.getPath('userData'), 'backups');
}

function profileName(id) {
  const profile = profiles.get(id);
  return (profile && profile.name) || tr('profile.default', { n: id });
}

// Fundliste des aktiven Profils; kaputte Datei → neueste Sicherung, mit Hinweis
function openFound() {
  found = new FoundStore(profiles.foundFile(profiles.active), {
    backupDir: backupDir(),
    onError: (err) => {
      log(`found: Speichern fehlgeschlagen – ${err.message}`);
      notify(tr('notice.foundSaveFailed'));
    },
  });
  const { recovered } = found;
  if (recovered) {
    log(`found: Profil ${profiles.active} kaputt – ${recovered.stamp ? `Sicherung ${recovered.stamp} geladen` : 'keine Sicherung'}`);
    const date = recovered.stamp
      && backup.parseStamp(recovered.stamp).toLocaleString(I18n.locale(lang), { dateStyle: 'short', timeStyle: 'short' });
    notify(recovered.stamp ? tr('notice.foundRecovered', { date }) : tr('notice.foundLost'));
  }
  sendToOverlay('found:all', found.list());
  sendRecent();
  logMissingFound();
}

// profiles.json nicht speicherbar: im Speicher geht es weiter, Hinweis reicht
function editProfiles(change) {
  try {
    return change();
  } catch (err) {
    log(`profile: Speichern fehlgeschlagen – ${err.message}`);
    notify(tr('notice.profileSaveFailed'));
    return null;
  }
}

// Tray, Panel und Abfrage auf den neuen Stand
function profilesChanged() {
  sendToOverlay('settings', publicSettings());
  updateTrayMenu();
  sendProfiles();
}

function switchProfile(id) {
  if (id === profiles.active || !profiles.has(id)) return;
  found.flush();
  editProfiles(() => profiles.setActive(id));
  openFound();
  log(`profile: ${id} aktiv`);
  profilesChanged();
  notify(tr('notice.profile', { name: profileName(id) }));
}

function removeProfile(id) {
  const wasActive = id === profiles.active;
  if (wasActive) found.flush();
  const removed = editProfiles(() => profiles.remove(id, backupDir()));
  if (removed) {
    foundHistory.clearProfile(id);
    log(`profile: ${id} gelöscht`);
    if (wasActive) openFound();
  }
  profilesChanged();
}

function openBackups() {
  fs.mkdirSync(backupDir(), { recursive: true });
  shell.openPath(backupDir());
}

function profileState() {
  return {
    language: lang,
    active: profiles.active,
    ask: cfg.askProfile !== false,
    list: profiles.list.map((p) => ({
      id: p.id,
      name: profileName(p.id),
      count: p.id === profiles.active ? found.ids.size : (backup.readIds(profiles.foundFile(p.id)) || []).length,
    })),
  };
}

function sendProfiles() {
  if (alive(profileWin)) profileWin.webContents.send('profiles:changed', profileState());
}

// Abfrage beim Start, aus Tray und Panel: Profil wählen, umbenennen, hinzufügen, löschen
function showProfiles() {
  if (alive(profileWin)) {
    profileWin.show();
    profileWin.focus();
    return;
  }
  profileWin = new BrowserWindow({
    width: PROFILE_WIDTH,
    height: 320,
    useContentSize: true,
    show: false,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    backgroundColor: '#2a303f',
    title: 'Genshin Map Overlay',
    icon: ICON_PATH,
    webPreferences: {
      preload: path.join(__dirname, 'profiles', 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  profileWin.setAlwaysOnTop(true, 'screen-saver');
  if (IS_MAC) profileWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  profileWin.loadFile(path.join(__dirname, 'profiles', 'index.html'));
  profileWin.on('closed', () => {
    profileWin = null;
    importSession.reset();
  });
}

// ---------- Questliste importieren ----------

let knownIdsCache = null;

// Ids der geladenen Markerdaten; nur diese werden beim Import markiert
function knownMarkerIds() {
  if (!markerData) return null;
  if (!knownIdsCache || knownIdsCache.source !== markerData.markers) {
    knownIdsCache = { source: markerData.markers, ids: new Set(markerData.markers.id) };
  }
  return knownIdsCache.ids;
}

// Gefundene Ids eines Profils: aktives aus dem Speicher, andere aus der Datei; null = Datei kaputt
function profileFoundIds(id) {
  if (id === profiles.active) return new Set(found.ids);
  const ids = backup.readIds(profiles.foundFile(id));
  return ids ? new Set(ids) : null;
}

// Marker in einem Profil setzen (add) oder wieder zurücknehmen (remove); vorher eine Sicherung der Liste
function changeFound(id, ids, mode) {
  const file = profiles.foundFile(id);
  const active = id === profiles.active;
  if (active) found.flush();
  try {
    backup.snapshot(file, backupDir());
  } catch (err) {
    log(`import: Sicherung fehlgeschlagen – ${err.message}`);
  }
  const target = active ? found : new FoundStore(file, {
    backupDir: backupDir(),
    onError: (err) => {
      log(`found: Speichern fehlgeschlagen – ${err.message}`);
      notify(tr('notice.foundSaveFailed'));
    },
  });
  const changed = mode === 'add' ? target.addMany(ids) : target.removeMany(ids);
  target.flush();
  if (active) {
    sendToOverlay('found:all', found.list());
    sendRecent();
  }
  return changed;
}

// Prüfen, Rückfrage, Markieren und Rückgängig (Ablauf und Zahlen: data/quest-import.js)
const importSession = new QuestImport.ImportSession({
  links: QUEST_LINKS,
  knownIds: knownMarkerIds,
  foundIds: profileFoundIds,
  change: changeFound,
});

ipcMain.handle('profiles:import-pick', async (event, id) => {
  if (!fromProfiles(event)) return null;
  const key = String(id);
  importSession.cancel();
  if (!profiles.has(key)) return { error: 'profile' };
  const picked = await dialog.showOpenDialog(profileWin, {
    title: tr('import.dialogTitle'),
    properties: ['openFile'],
    filters: [{ name: tr('import.filter'), extensions: ['json'] }, { name: '*', extensions: ['*'] }],
  });
  if (!alive(profileWin)) return null;
  if (picked.canceled || !picked.filePaths.length) return { cancelled: true };
  const file = picked.filePaths[0];

  let text;
  try {
    if (fs.statSync(file).size > QuestImport.MAX_BYTES) return { error: 'size' };
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    log(`import: Datei nicht lesbar – ${err.message}`);
    return { error: 'read', detail: err.code || err.message };
  }
  const prepared = importSession.prepare(key, text);
  if (prepared.error) {
    log(`import: ${path.basename(file)} abgelehnt (${prepared.error})`);
    return { error: prepared.error, detail: prepared.detail };
  }
  const { summary: s, result } = prepared;
  log(`import: ${path.basename(file)} – ${s.done} Quests erledigt, ${s.questsMatched} auf der Karte, `
    + `Marker: ${s.sure} sicher, ${s.probable} wahrscheinlich, ${s.alreadyFound} schon gefunden, ${s.heldBack} wegen weiterer Quests zurückgehalten`);
  if (result.notOnMap.length) log(`import: nicht auf der Karte: ${result.notOnMap.join(' | ')}`);
  if (result.ambiguous.length) log(`import: Gebiet fehlt, Name mehrdeutig: ${result.ambiguous.join(' | ')}`);
  return { summary: s, name: profileName(key) };
});

ipcMain.handle('profiles:import-apply', (event, mode) => {
  if (!fromProfiles(event)) return null;
  const done = importSession.apply(mode);
  if (!done || !profiles.has(done.profile)) return null;
  log(`import: Profil ${done.profile} – ${done.added} Marker als gefunden markiert (${mode})`);
  return { added: done.added, name: profileName(done.profile), state: profileState() };
});

ipcMain.handle('profiles:import-undo', (event) => {
  if (!fromProfiles(event)) return null;
  const done = importSession.undo();
  if (!done) return null;
  log(`import: Profil ${done.profile} – ${done.removed} Marker wieder zurückgenommen`);
  return { removed: done.removed, state: profileState() };
});

ipcMain.on('profiles:import-cancel', (event) => {
  if (fromProfiles(event)) importSession.cancel();
});

// Höhe misst die Seite selbst; erst danach zeigen, sonst springt das Fenster
function fitProfiles(height) {
  const area = targetDisplay().workArea;
  profileWin.setContentSize(PROFILE_WIDTH, Math.round(Math.min(area.height - 40, Math.max(160, height))));
  if (profileWin.isVisible()) return;
  const [width, outer] = profileWin.getSize();
  profileWin.setPosition(Math.round(area.x + (area.width - width) / 2), Math.round(area.y + (area.height - outer) / 2));
  profileWin.show();
  profileWin.focus();
}

// ---------- Genshin beendet ----------

const GAME_CLOSED_WIDTH = 400;
const gameWatch = new GameWatch();

// true / false, null = nicht feststellbar (dann nichts ändern, sonst gilt ein Aussetzer als Spielende)
function queryGenshin() {
  return new Promise((resolve) => {
    execFile('tasklist', ['/FI', 'IMAGENAME eq GenshinImpact.exe', '/FO', 'CSV', '/NH'], {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 8000,
    }, (err, stdout) => resolve(err ? null : /GenshinImpact\.exe/i.test(stdout || '')));
  });
}

// Nur Windows (nur dort wissen wir, ob das Spiel läuft). Bei „im Tray lassen“ wird nicht abgefragt
function watchGame() {
  if (!IS_WIN) return;
  const tick = async () => {
    gameWatchTimer = null;
    if (quitting) return;
    try {
      const running = cfg.onGameClose === 'tray' ? null : await queryGenshin();
      if (quitting) return;
      handleGameWatch(gameWatch.update(running, Date.now(), cfg.onGameClose));
    } catch (err) {
      log(`game: Beobachtung fehlgeschlagen – ${err && err.stack ? err.stack : err}`);
    }
    if (quitting) return;
    // Läuft das Spiel, genauer hinsehen; sonst reicht es, wenn der Start nach ein paar Sekunden auffällt
    gameWatchTimer = setTimeout(tick, gameWatch.seen ? 5000 : 10000);
  };
  tick();
}

function handleGameWatch(action) {
  if (action === 'prompt') {
    log('game: Genshin beendet – frage, ob das Overlay bleiben soll');
    showGameClosed();
  } else if (action === 'dismiss') {
    log('game: Abfrage geschlossen (Spiel läuft wieder oder Einstellung geändert)');
    if (alive(gameClosedWin)) gameClosedWin.close();
  } else if (action === 'quit') {
    log('game: Genshin beendet – Overlay beendet sich (gemerkte Wahl)');
    app.quit();
  }
}

// Nach Tray-Menü oder Panel: Einstellung speichern; eine offene Abfrage reagiert beim nächsten Durchlauf
function setOnGameClose(mode) {
  if (!GAME_CLOSE_MODES.includes(mode) || mode === cfg.onGameClose) return;
  log(`game: onGameClose = ${mode}`);
  updateSettings({ onGameClose: mode });
  if (mode === 'tray') handleGameWatch(gameWatch.update(null, Date.now(), mode));
}

// Eigenes Fenster (nicht das Overlay, das ist nicht anklickbar). Taucht über allem auf, nimmt dem Spiel oder
// dem, was gerade getippt wird, aber nicht den Fokus. Bleibt bis zur Antwort, geht von selbst weg, wenn Genshin neu startet
function showGameClosed() {
  if (alive(gameClosedWin)) return;
  gameClosedWin = new BrowserWindow({
    width: GAME_CLOSED_WIDTH,
    height: 200,
    useContentSize: true,
    show: false,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    backgroundColor: '#2a303f',
    title: 'Genshin Map Overlay',
    icon: ICON_PATH,
    webPreferences: {
      preload: path.join(__dirname, 'gameclosed', 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  gameClosedWin.setAlwaysOnTop(true, 'screen-saver');
  gameClosedWin.loadFile(path.join(__dirname, 'gameclosed', 'index.html'));
  gameClosedWin.on('closed', () => {
    gameClosedWin = null;
    // Mit X oder Esc zu: im Tray lassen, nicht merken, beim nächsten Spielende wieder fragen
    if (gameWatch.prompting) gameWatch.answered();
  });
}

function fitGameClosed(height) {
  const area = targetDisplay().workArea;
  gameClosedWin.setContentSize(GAME_CLOSED_WIDTH, Math.round(Math.min(area.height - 40, Math.max(120, height))));
  if (gameClosedWin.isVisible()) return;
  const [width, outer] = gameClosedWin.getSize();
  gameClosedWin.setPosition(Math.round(area.x + (area.width - width) / 2), Math.round(area.y + (area.height - outer) / 2));
  gameClosedWin.showInactive();
}

// ---------- Hotkeys ----------

const HOTKEY_ACTIONS = {
  toggleOverlay: () => setActive(!cfg.active),
  togglePanel,
  toggleFound: toggleFoundVisibility,
  cycleOpacity,
  markNearby,
};

// Marker in der Nähe (Minimap) als gefunden markieren
function markNearby() {
  const id = state.nearby;
  if (id === null || found.ids.has(id)) return;
  found.toggle(id);
  foundHistory.record(profiles.active, id);
  sendToOverlay('found:changed', { id, found: true });
  sendRecent();
  sendToOverlay('nearby:done', id);
}

// Nähe-Taste nur, solange das Overlay einen Marker anbietet: sonst bleibt sie für Spiel und andere Programme frei
function activeHotkeys() {
  if (!cfg.hotkeysEnabled || state.keyCapture) return {};
  const { markNearby: nearbyKey, ...rest } = cfg.hotkeys;
  return state.nearby !== null && cfg.active && nearbyKey ? { ...rest, markNearby: nearbyKey } : rest;
}

let nearbyRegistered = null;
function updateNearbyHotkey() {
  if (bridge.connected) {
    bridge.setHotkeys(activeHotkeys());
    return;
  }
  const wanted = activeHotkeys().markNearby || null;
  if (wanted === nearbyRegistered) return;
  if (nearbyRegistered) globalShortcut.unregister(nearbyRegistered);
  nearbyRegistered = null;
  if (!wanted) return;
  try {
    if (globalShortcut.register(wanted, markNearby)) nearbyRegistered = wanted;
  } catch {
    // belegt oder ungültig: Hinweis zeigt die Taste trotzdem, sie wirkt nur nicht
  }
}

// Ohne Helfer greifen die Kürzel nicht, solange Genshin (Admin) im Vordergrund ist
function registerHotkeys() {
  globalShortcut.unregisterAll();
  nearbyRegistered = null;
  state.hotkeyErrors = [];
  bridge.setHotkeys(activeHotkeys());
  if (bridge.connected) {
    sendToOverlay('settings', publicSettings());
    updateTrayMenu();
    return;
  }
  if (cfg.hotkeysEnabled) {
    for (const [name, accelerator] of Object.entries(activeHotkeys())) {
      const action = HOTKEY_ACTIONS[name];
      if (!action || !accelerator || name === 'markNearby') continue;
      let ok = false;
      try {
        ok = globalShortcut.register(accelerator, action);
      } catch {
        ok = false;
      }
      if (!ok) state.hotkeyErrors.push(name);
    }
  }
  updateNearbyHotkey();
  if (state.hotkeyErrors.length) {
    log(`hotkeys: nicht registriert – ${state.hotkeyErrors.join(', ')}`);
    notify(tr('notice.hotkeysTaken', { keys: hotkeyErrorText() }));
  }
  sendToOverlay('settings', publicSettings());
  updateTrayMenu();
}

// ---------- Tray ----------

function createTray() {
  tray = new Tray(nativeImage.createFromPath(ICON_PATH).resize({ width: 16, height: 16, quality: 'best' }));
  tray.setToolTip('Genshin Map Overlay');
  // macOS öffnet beim Klick das Menü, dort nicht zusätzlich umschalten
  if (IS_WIN) tray.on('click', () => setActive(!cfg.active));
  updateTrayMenu();
}

// Taste rechtsbündig anzeigen; registriert wird sie woanders (globalShortcut/Helfer)
function hotkeyLabel(name) {
  const ok = cfg.hotkeysEnabled && cfg.hotkeys[name] && !state.hotkeyErrors.includes(name);
  return ok ? { accelerator: cfg.hotkeys[name], registerAccelerator: false } : {};
}

// Kurz halten: was das Panel schon kann (Gefundene, Screenshots, Deckkraft), fehlt hier
function updateTrayMenu() {
  if (!tray) return;
  const displays = screen.getAllDisplays();
  const primaryId = screen.getPrimaryDisplay().id;
  const currentId = targetDisplay().id;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: tr('tray.launchGenshin'), visible: IS_WIN, click: launchGenshinBorderless },
    { type: 'separator', visible: IS_WIN },
    { label: tr('tray.active'), type: 'checkbox', checked: cfg.active, click: (item) => setActive(item.checked), ...hotkeyLabel('toggleOverlay') },
    { label: tr('tray.panel'), click: togglePanel, ...hotkeyLabel('togglePanel') },
    { label: tr('tray.minimap'), type: 'checkbox', checked: cfg.minimap !== false, click: (item) => setMinimap(item.checked) },
    {
      // & ist im Menü sonst ein Tastenkürzel
      label: tr('tray.profile', { name: profileName(profiles.active).replace(/&/g, '&&') }),
      submenu: [
        ...profiles.list.map((p) => ({
          label: profileName(p.id).replace(/&/g, '&&'),
          type: 'radio',
          checked: p.id === profiles.active,
          click: () => switchProfile(p.id),
        })),
        { type: 'separator' },
        { label: tr('tray.manageProfiles'), click: showProfiles },
      ],
    },
    {
      label: tr('tray.helperStart'),
      visible: IS_WIN && !state.helperConnected && !state.isAdmin && cfg.hotkeysEnabled,
      click: () => {
        helperDeclined = false;
        maybeStartHelper(true);
      },
    },
    { type: 'separator' },
    {
      // Nur installiert, sonst startet Windows die nackte electron.exe
      label: tr('tray.autostart'),
      type: 'checkbox',
      visible: app.isPackaged,
      checked: app.isPackaged && app.getLoginItemSettings().openAtLogin,
      click: (item) => {
        app.setLoginItemSettings({ openAtLogin: item.checked });
        log(`autostart: ${item.checked}`);
        updateTrayMenu();
      },
    },
    {
      label: tr('tray.language'),
      submenu: I18n.LANGUAGES.map((l) => ({
        label: l.label,
        type: 'radio',
        checked: l.code === lang,
        click: () => setLanguage(l.code),
      })),
    },
    {
      label: tr('tray.display'),
      visible: displays.length > 1,
      submenu: displays.map((d, i) => ({
        label: tr('tray.displayItem', {
          n: i + 1,
          primary: d.id === primaryId ? tr('tray.primary') : '',
          width: d.size.width,
          height: d.size.height,
        }),
        type: 'radio',
        checked: d.id === currentId,
        click: () => setDisplay(d.id),
      })),
    },
    {
      label: tr('gameClosed.setting'),
      visible: IS_WIN,
      submenu: GAME_CLOSE_MODES.map((mode) => ({
        label: tr(`gameClosed.mode.${mode}`),
        type: 'radio',
        checked: cfg.onGameClose === mode,
        click: () => setOnGameClose(mode),
      })),
    },
    {
      label: tr('tray.advanced'),
      submenu: [
        { label: tr('tray.refreshData'), click: () => loadMarkerData(true) },
        { label: tr('tray.rebuild'), click: rebuildReference },
        {
          label: tr('tray.hotkeysEnabled'),
          type: 'checkbox',
          checked: cfg.hotkeysEnabled,
          click: (item) => {
            updateSettings({ hotkeysEnabled: item.checked });
            registerHotkeys();
          },
        },
        { type: 'separator' },
        { label: tr('tray.openSettings'), click: () => shell.openPath(config.filePath()) },
        { label: tr('tray.openBackups'), click: openBackups },
        { label: tr('tray.reloadSettings'), click: reloadSettings },
      ],
    },
    { type: 'separator' },
    // Which build runs, without opening the installer's file name; greyed out, it is only information
    { label: buildLabel().replace(/&/g, '&&'), enabled: false },
    { label: tr('tray.quit'), click: () => app.quit() },
  ]));
}

// ---------- IPC ----------

function fromOverlay(event) {
  return alive(overlayWin) && event.sender === overlayWin.webContents;
}

function fromTracker(event) {
  return alive(trackerWin) && event.sender === trackerWin.webContents;
}

ipcMain.on('overlay:mouse', (event, capture) => {
  if (!fromOverlay(event)) return;
  overlayWin.setIgnoreMouseEvents(!capture, { forward: true });
});

// Tasten im Panel ändern. F-Tasten allein, sonst mit Modifier (die Taste fehlte sonst im Spiel);
// von anderen Programmen belegt zeigt registerHotkeys als Fehler
const HOTKEY_NAMES = Object.keys(config.DEFAULTS.hotkeys);
const ACCELERATOR = /^((Ctrl|Alt|Shift|Super)\+)*(F([1-9]|1\d|2[0-4])|[A-Z0-9]|num[0-9]|numadd|numsub|nummult|numdiv|numdec|Up|Down|Left|Right|Space|Tab|Insert|Delete|Home|End|PageUp|PageDown|Backspace|[-=[\]\\;',./`])$/;

function validAccelerator(accel) {
  return ACCELERATOR.test(accel) && (accel.includes('+') || /^F\d+$/.test(accel)) && accel !== 'Alt+F4';
}

ipcMain.handle('overlay:hotkey', (event, name, accelerator) => {
  if (!fromOverlay(event) || !HOTKEY_NAMES.includes(name) || typeof accelerator !== 'string') return { error: 'invalid' };
  if (accelerator && !validAccelerator(accelerator)) return { error: 'invalid' };
  const other = accelerator && HOTKEY_NAMES.find((n) => n !== name && cfg.hotkeys[n] === accelerator);
  if (other) return { error: 'taken', other };
  log(`hotkeys: ${name} = ${accelerator || '(keine)'}`);
  updateSettings({ hotkeys: { ...cfg.hotkeys, [name]: accelerator } });
  registerHotkeys();
  return { ok: true };
});

ipcMain.handle('overlay:hotkeys-reset', (event) => {
  if (!fromOverlay(event)) return null;
  updateSettings({ hotkeys: { ...config.DEFAULTS.hotkeys } });
  registerHotkeys();
  return { ok: true };
});

ipcMain.on('overlay:key-capture', (event, on) => {
  if (!fromOverlay(event) || state.keyCapture === !!on) return;
  state.keyCapture = !!on;
  registerHotkeys();
});

// Fokus nur fürs Suchfeld und die Tastenaufnahme, danach zurück ans Spiel
ipcMain.on('overlay:keyboard', (event, wanted) => {
  if (!fromOverlay(event)) return;
  overlayWin.setFocusable(wanted);
  overlayWin.setSkipTaskbar(true);
  if (wanted) overlayWin.focus();
  else overlayWin.blur();
});

ipcMain.on('overlay:settings', (event, patch) => {
  if (!fromOverlay(event) || !patch || typeof patch !== 'object') return;
  const allowed = {};
  if (Array.isArray(patch.enabledTypes)) allowed.enabledTypes = patch.enabledTypes.filter((t) => /^o\d+$/.test(t));
  if (typeof patch.hideFound === 'boolean') allowed.hideFound = patch.hideFound;
  if (typeof patch.showInCaptures === 'boolean') {
    allowed.showInCaptures = patch.showInCaptures;
    overlayWin.setContentProtection(!patch.showInCaptures);
  }
  if (Number.isFinite(patch.opacity)) allowed.opacity = Math.min(1, Math.max(0.2, patch.opacity));
  if (Number.isFinite(patch.markerSize)) allowed.markerSize = Math.min(48, Math.max(14, patch.markerSize));
  updateSettings(allowed);
  if (typeof patch.minimap === 'boolean') setMinimap(patch.minimap);
  if (IS_WIN && typeof patch.onGameClose === 'string') setOnGameClose(patch.onGameClose);
});

ipcMain.on('overlay:found-toggle', (event, id) => {
  if (!fromOverlay(event)) return;
  const isFound = found.toggle(id);
  if (isFound) foundHistory.record(profiles.active, id);
  else foundHistory.forget(profiles.active, id);
  sendToOverlay('found:changed', { id: Number(id), found: isFound });
  sendRecent();
});

// Undo from the Recently marked list: only ever takes a mark away, never sets one (a stale click cannot mark anything)
ipcMain.on('overlay:found-undo', (event, id) => {
  if (!fromOverlay(event)) return;
  const n = Number(id);
  if (found.ids.has(n)) {
    found.toggle(n);
    log(`found: Marker ${n} über „Zuletzt markiert“ zurückgenommen`);
  }
  foundHistory.forget(profiles.active, n);
  sendToOverlay('found:changed', { id: n, found: false });
  sendRecent();
});

ipcMain.on('overlay:profiles', (event) => {
  if (fromOverlay(event)) showProfiles();
});

ipcMain.on('overlay:refresh-data', (event) => {
  if (fromOverlay(event)) loadMarkerData(true);
});

ipcMain.on('overlay:hide', (event) => {
  if (fromOverlay(event)) setActive(false);
});

ipcMain.handle('overlay:icon', async (event, type) => {
  if (!fromOverlay(event)) return null;
  try {
    return await store.icon(type);
  } catch {
    return null;
  }
});

// Fehler kommen als { error } zurück
ipcMain.handle('overlay:comments', async (event, type, id, page) => {
  if (!fromOverlay(event)) return null;
  try {
    return await store.comments(String(type), Number(id), Number(page) || 1);
  } catch (err) {
    log(`comments: ${type}/${id} – ${err.message}`);
    return { error: err.message };
  }
});

ipcMain.handle('overlay:comment-image', async (event, imagePath) => {
  if (!fromOverlay(event)) return null;
  try {
    return await store.commentImage(imagePath);
  } catch {
    return null;
  }
});

ipcMain.handle('overlay:video-thumb', async (event, videoId) => {
  if (!fromOverlay(event)) return null;
  try {
    return await store.videoThumb(videoId);
  } catch {
    return null;
  }
});

// Nur http(s) an den Standardbrowser
ipcMain.on('overlay:open-link', (event, url) => {
  if (!fromOverlay(event) || typeof url !== 'string' || !/^https?:\/\/\S+$/i.test(url)) return;
  shell.openExternal(url);
});

// Tracker
ipcMain.handle('tracker:settings', (event) => (fromTracker(event) ? trackerSettings() : null));

ipcMain.handle('tracker:tile', async (event, z, x, y, layerKey) => {
  if (!fromTracker(event)) return null;
  if (layerKey !== null && !(typeof layerKey === 'string' && /^[\w-]+$/.test(layerKey))) return null;
  try {
    return await store.tile(z, x, y, layerKey);
  } catch {
    // false = Laden gescheitert (anders als null = gibt es nicht): der Aufbau der Referenz bricht dann ab statt ein Loch zu bauen
    return false;
  }
});

// Bild eines Stockwerks (PNG) nach Ebenen-Index
ipcMain.handle('tracker:floor-image', async (event, index) => {
  if (!fromTracker(event) || !Number.isInteger(index)) return null;
  try {
    return await store.floorImage(index);
  } catch {
    return false;
  }
});

// Kacheln der Zusatzkarten und Stockwerk-Bilder vorladen, nur was die Teile noch brauchen:
// spec = { levels, maps: [Schlüssel], floors: [Ebenen-Index] }; Fortschritt = Kacheln/Bilder, die schon da sind
ipcMain.handle('tracker:prefetch-layers', async (event, spec) => {
  if (!fromTracker(event) || !spec || !Array.isArray(spec.levels) || !spec.levels.every((z) => Number.isInteger(z) && z >= 10 && z <= 15)) return;
  const maps = (Array.isArray(spec.maps) ? spec.maps : []).filter((key) => store.layerTileset(key));
  const floors = (Array.isArray(spec.floors) ? spec.floors : []).filter((i) => Number.isInteger(i));
  const slots = maps.map((key) => Layers.tileSlots(store.layers.layers[store.layers.indexOfKey(key)].map, spec.levels));
  const total = slots.reduce((a, b) => a + b, 0) + floors.length;
  if (!total) return;
  let before = 0;
  let lastPercent = -1;
  const report = (done) => {
    const percent = Math.min(100, Math.floor((100 * done) / total));
    if (percent === lastPercent) return;
    lastPercent = percent;
    setExtras({ key: 'status.extrasDownload', params: { percent }, progress: done / total });
  };
  report(0);
  for (let i = 0; i < maps.length; i++) {
    await store.prefetchLayerTiles(maps[i], spec.levels, (done) => report(before + done));
    before += slots[i];
    report(before);
  }
  await store.prefetchFloorImages((done) => report(before + done), 8, floors);
});

ipcMain.handle('tracker:prefetch', async (event, levels) => {
  if (!fromTracker(event)) return;
  await store.prefetchTiles(levels, (done, total) => {
    if (done % 20 === 0 || done === total) {
      setTrackerStatus({ phase: 'download', key: 'status.download', params: { done, total }, progress: done / total });
    }
  });
});

// Referenz: Cache → eigener Server → null (Tracker baut sie dann aus den Kacheln)
ipcMain.handle('tracker:reference-load', async (event, key, localOnly) => {
  if (!fromTracker(event)) return null;
  try {
    return fs.readFileSync(referenceFile(key));
  } catch {
    // nicht im Cache
  }
  if (localOnly) return null;
  try {
    setTrackerStatus({ phase: 'download', key: 'status.downloadStart', progress: 0 });
    const buf = await store.reference(key);
    if (!buf) return null;
    fs.mkdirSync(path.dirname(referenceFile(key)), { recursive: true });
    fs.writeFileSync(referenceFile(key), buf);
    log(`reference: ${key} vom Server geladen (${Math.round(buf.length / 1024)} KB)`);
    return buf;
  } catch (err) {
    log(`reference: Download fehlgeschlagen – ${err.message}`);
    return null;
  }
});

// Fertige Referenz der Zusatzebenen aus dem Installer (tools/build-layer-ref.js), gzip-gepackt; null, wenn nicht dabei
ipcMain.handle('tracker:shipped-layer-reference', (event) => {
  if (!fromTracker(event)) return null;
  try {
    return zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'data', 'layers.ref.gz')));
  } catch {
    return null;
  }
});

ipcMain.on('tracker:extras', (event, extras) => {
  if (!fromTracker(event)) return;
  if (extras === null) setExtras(null);
  else if (extras && typeof extras.key === 'string' && /^status\.extras\w+$/.test(extras.key)) {
    const percent = Math.max(0, Math.min(100, Math.round(Number(extras.params && extras.params.percent) || 0)));
    setExtras({ key: extras.key, params: { percent }, progress: Math.max(0, Math.min(1, Number(extras.progress) || 0)) });
  }
});

// Vergleichsbild der Minimap (Fehlersuche), höchstens 40 im Ordner minimap-debug
ipcMain.handle('tracker:debug-image', (event, name, bytes) => {
  if (!fromTracker(event) || typeof name !== 'string' || !/^minimap-[\w-]{1,60}-\d{10,15}\.png$/.test(name) || !bytes || bytes.length > 6e6) return false;
  const dir = path.join(app.getPath('userData'), 'minimap-debug');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), Buffer.from(bytes));
  // die ältesten löschen (Zeitstempel im Namen, nicht der Name selbst: sonst gehen Ebenen weit vorn im Alphabet zuerst verloren)
  const stamp = (f) => Number((f.match(/-(\d{10,15})\.png$/) || [])[1]) || 0;
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort((a, b) => stamp(a) - stamp(b));
  for (const old of files.slice(0, Math.max(0, files.length - 40))) fs.unlinkSync(path.join(dir, old));
  return true;
});

// TEST BUILD ONLY: corner pictures of the game (hud-samples folder). Asked twice, before the picture is cut out and again before it is
// written: only while the game is the window in front and fills the captured screen; on any doubt nothing is kept
let hudFrontLast = null;
async function hudGameInFront() {
  if (!app.isPackaged && process.env.GMO_TEST_GAME_IN_FRONT === '1') return true;
  const { info, error } = await hudSample.foreground();
  const d = targetDisplay();
  const ok = hudSample.isGameInFront(info, d.bounds, d.scaleFactor);
  const key = error ? `error: ${error}` : ok ? 'game in front' : 'game not in front';
  if (key !== hudFrontLast) {
    hudFrontLast = key;
    log(`hud-sample: ${key}`);
  }
  return ok;
}

ipcMain.handle('tracker:hud-front', async (event) => {
  if (!fromTracker(event)) return false;
  return hudGameInFront();
});

ipcMain.handle('tracker:hud-save', async (event, name, bytes) => {
  if (!fromTracker(event)) return false;
  if (!(await hudGameInFront())) return false;
  return hudSample.save(path.join(app.getPath('userData'), 'hud-samples'), name, bytes);
});

ipcMain.handle('tracker:reference-save', (event, key, bytes) => {
  if (!fromTracker(event)) return;
  fs.mkdirSync(path.dirname(referenceFile(key)), { recursive: true });
  fs.writeFileSync(referenceFile(key), Buffer.from(bytes));
});

function referenceFile(key) {
  return path.join(app.getPath('userData'), 'cache', 'reference', `${String(key).replace(/[^\w.-]/g, '_')}.bin`);
}

ipcMain.on('tracker:status', (event, status) => {
  if (fromTracker(event)) setTrackerStatus(status);
});

ipcMain.on('tracker:log', (event, text) => {
  if (fromTracker(event)) log(`tracker: ${text}`);
});

ipcMain.on('tracker:view', (event, view) => {
  if (!fromTracker(event)) return;
  logLayer('map', view.locked ? view.layer : 0, view.locked);
  if (view.locked !== state.locked) {
    state.locked = view.locked;
    log(view.locked
      ? `map-lock: acquired mode=${view.mode} inliers=${view.inliers}`
      : `map-lock: lost reason=${view.closed ? 'scene-cut' : 'tracking-loss-or-reset'}`);
    if (tray) tray.setToolTip(tr('tray.tooltip', { status: tr(view.locked ? 'tray.locked' : 'tray.searching') }));
  }
  sendToOverlay('view', view);
});

ipcMain.on('overlay:map-diagnostics', (event, stats) => {
  if (!fromOverlay(event)) return;
  log(`${stats.kind === 'minimap' ? 'minimap-draw' : 'map-draw'}: ${JSON.stringify(stats)}`);
});

// Marker in der Nähe der Spielfigur (Id) oder null → Nähe-Taste an/aus
ipcMain.on('overlay:nearby', (event, id) => {
  if (!fromOverlay(event)) return;
  const next = Number.isFinite(id) ? id : null;
  if (next === state.nearby) return;
  state.nearby = next;
  updateNearbyHotkey();
});

// Stellen, an denen das Overlay Minimap-Symbole zeichnet (flach: x, y, Breite, Höhe in 1080p-Pixeln) → Tracker blendet sie aus
ipcMain.on('overlay:minimap-icons', (event, rects) => {
  if (!fromOverlay(event) || !Array.isArray(rects) || rects.length > 4000 || rects.length % 4 !== 0) return;
  if (!rects.every((v) => Number.isFinite(v) && Math.abs(v) < 1e5)) return;
  sendToTracker('tracker:minimap-icons', rects);
});

// Spielfigur auf der Minimap (Kartenpixel) oder null
ipcMain.on('tracker:minimap', (event, pos) => {
  if (!fromTracker(event)) return;
  logLayer('minimap', pos ? pos.layer : 0, !!pos);
  sendToOverlay('minimap', pos);
});

// What the minimap is doing while it shows no markers ({ kind, area, long, quiet } or null); the overlay turns it into a hint next to the minimap
// (and, while it is working on the position, a faint ring around it; `quiet` = the ring alone, the words follow)
ipcMain.on('tracker:minimap-status', (event, status) => {
  if (!fromTracker(event)) return;
  const kinds = ['locating', 'lost', 'needs-map', 'map-unrecognised'];
  const ok = status && kinds.includes(status.kind);
  sendToOverlay('minimap-status', ok
    ? { kind: status.kind, area: typeof status.area === 'string' ? status.area : null, long: status.long === true, quiet: status.quiet === true }
    : null);
});

// Ebenenwechsel ins Protokoll (Fehlersuche: welche Ebene hat die Erkennung gewählt?)
function logLayer(kind, layer, tracking) {
  const field = kind === 'map' ? 'mapLayer' : 'minimapLayer';
  const next = tracking ? layer || 0 : 0;
  if (next === state[field]) return;
  state[field] = next;
  const def = store.layers.layers[next];
  // Stockwerk einer Zusatzkarte mit dem Namen der Karte (z. B. "Ancient Sacred Mountain B1")
  const parent = def && def.kind === 'floor' && def.parent ? store.layers.layers[def.parent] : null;
  if (def) log(`layers: ${kind} → ${def.key}${def.kind === 'floor' ? ` (${parent ? `${parent.name} ` : ''}${def.name})` : def.kind === 'map' ? ` (${def.name})` : ''}`);
}

// Profil-Abfrage
function fromProfiles(event) {
  return alive(profileWin) && event.sender === profileWin.webContents;
}

ipcMain.handle('profiles:state', (event) => (fromProfiles(event) ? profileState() : null));

ipcMain.handle('profiles:add', (event) => {
  if (!fromProfiles(event)) return null;
  const id = editProfiles(() => profiles.add(''));
  profilesChanged();
  return { id, state: profileState() };
});

// Standardname („Profil 2“) nicht festschreiben, sonst bleibt er beim Sprachwechsel deutsch
ipcMain.handle('profiles:rename', (event, id, name) => {
  if (!fromProfiles(event) || typeof name !== 'string') return null;
  const key = String(id);
  editProfiles(() => profiles.rename(key, name.trim() === tr('profile.default', { n: key }) ? '' : name));
  profilesChanged();
  return profileState();
});

ipcMain.handle('profiles:remove', (event, id) => {
  if (!fromProfiles(event)) return null;
  removeProfile(String(id));
  return profileState();
});

ipcMain.on('profiles:choose', (event, id) => {
  if (!fromProfiles(event)) return;
  switchProfile(String(id));
  profileWin.close();
});

ipcMain.on('profiles:ask', (event, on) => {
  if (fromProfiles(event) && typeof on === 'boolean') updateSettings({ askProfile: on });
});

ipcMain.on('profiles:close', (event) => {
  if (fromProfiles(event)) profileWin.close();
});

ipcMain.on('profiles:height', (event, height) => {
  if (fromProfiles(event) && Number.isFinite(height)) fitProfiles(height);
});

// Abfrage „Genshin wurde beendet“
function fromGameClosed(event) {
  return alive(gameClosedWin) && event.sender === gameClosedWin.webContents;
}

ipcMain.handle('gameclosed:state', (event) => (fromGameClosed(event) ? { language: lang } : null));

ipcMain.on('gameclosed:choose', (event, choice, remember) => {
  if (!fromGameClosed(event) || (choice !== 'tray' && choice !== 'quit')) return;
  log(`game: Abfrage beantwortet – ${choice}${remember === true ? ' (gemerkt)' : ''}`);
  if (remember === true) updateSettings({ onGameClose: choice });
  gameWatch.answered();
  gameClosedWin.close();
  if (choice === 'quit') app.quit();
});

ipcMain.on('gameclosed:close', (event) => {
  if (fromGameClosed(event)) gameClosedWin.close();
});

ipcMain.on('gameclosed:height', (event, height) => {
  if (fromGameClosed(event) && Number.isFinite(height)) fitGameClosed(height);
});
