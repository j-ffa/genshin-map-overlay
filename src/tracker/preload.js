// Brücke für das unsichtbare Tracker-Fenster.
const { contextBridge, ipcRenderer } = require('electron');

const EVENTS = ['tracker:settings', 'tracker:rebuild', 'tracker:restart-capture', 'tracker:minimap-icons'];

contextBridge.exposeInMainWorld('trackerApi', {
  settings: () => ipcRenderer.invoke('tracker:settings'),
  tile: (z, x, y, layerKey) => ipcRenderer.invoke('tracker:tile', z, x, y, layerKey || null),
  floorImage: (index) => ipcRenderer.invoke('tracker:floor-image', index),
  prefetch: (levels) => ipcRenderer.invoke('tracker:prefetch', levels),
  prefetchLayers: (spec) => ipcRenderer.invoke('tracker:prefetch-layers', spec),
  loadReference: (key, localOnly) => ipcRenderer.invoke('tracker:reference-load', key, !!localOnly),
  shippedLayerReference: () => ipcRenderer.invoke('tracker:shipped-layer-reference'),
  extras: (extras) => ipcRenderer.send('tracker:extras', extras),
  debugImage: (name, bytes) => ipcRenderer.invoke('tracker:debug-image', name, bytes),
  hudFront: () => ipcRenderer.invoke('tracker:hud-front'),
  hudSave: (name, bytes) => ipcRenderer.invoke('tracker:hud-save', name, bytes),
  saveReference: (key, bytes) => ipcRenderer.invoke('tracker:reference-save', key, bytes),
  status: (status) => ipcRenderer.send('tracker:status', status),
  view: (view) => ipcRenderer.send('tracker:view', view),
  minimap: (pos) => ipcRenderer.send('tracker:minimap', pos),
  minimapStatus: (status) => ipcRenderer.send('tracker:minimap-status', status),
  log: (text) => ipcRenderer.send('tracker:log', String(text)),
  on: (channel, callback) => {
    if (EVENTS.includes(channel)) ipcRenderer.on(channel, (_event, payload) => callback(payload));
  },
});
