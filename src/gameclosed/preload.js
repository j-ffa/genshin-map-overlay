// Brücke zwischen der Abfrage „Genshin wurde beendet“ und dem Hauptprozess.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gameClosedApi', {
  state: () => ipcRenderer.invoke('gameclosed:state'),
  // Farbschema wurde im Panel geändert, während die Abfrage offen ist
  onTheme: (callback) => ipcRenderer.on('gameclosed:theme', (_event, theme) => callback(theme)),
  // choice: 'tray' | 'quit'; remember: Wahl als Einstellung speichern
  choose: (choice, remember) => ipcRenderer.send('gameclosed:choose', choice, remember),
  close: () => ipcRenderer.send('gameclosed:close'),
  height: (px) => ipcRenderer.send('gameclosed:height', px),
});
