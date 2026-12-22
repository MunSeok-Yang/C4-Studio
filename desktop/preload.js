'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('c4api', {
  isElectron: true,
  openProject: () => ipcRenderer.invoke('dialog:openProject'),
  readFile: (p) => ipcRenderer.invoke('file:read', p),
  saveProject: (args) => ipcRenderer.invoke('dialog:saveProject', args),
  exportFile: (args) => ipcRenderer.invoke('dialog:exportFile', args),
  recentList: () => ipcRenderer.invoke('recent:list'),
  setTitle: (t) => ipcRenderer.send('set-title', t),
  forceClose: () => ipcRenderer.send('force-close'),
  confirmDiscard: (next) => ipcRenderer.send('confirm-discard', next),
  onMenu: (cb) => ipcRenderer.on('menu', (e, action, payload) => cb(action, payload)),
  onDiscardResult: (cb) => ipcRenderer.on('discard-result', (e, r) => cb(r))
});
