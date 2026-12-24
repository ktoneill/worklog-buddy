'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('submission', {
  ready: () => ipcRenderer.send('submission:ready'),
  onPreview: (callback) => ipcRenderer.once('submission:preview', (_, summary) => callback(summary)),
  pause: (paused, reset) => ipcRenderer.send('submission:pause', paused === true, reset === true),
  cancel: () => ipcRenderer.send('submission:cancel'),
  submit: () => ipcRenderer.send('submission:now'),
  onTick: (callback) =>
    ipcRenderer.on('submission:tick', (_, seconds, paused) => callback(seconds, paused))
});
