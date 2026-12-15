// Ponte segura entre o renderer e o main (contextIsolation + sandbox).
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const SEND = new Set(['shape', 'drag', 'clicked', 'dblclicked', 'menu', 'renderer-event', 'viewer-reload', 'choice', 'ask-submit', 'ask-close']);
const RECV = new Set(['activity', 'say', 'look', 'cmd', 'layout', 'signals', 'mood', 'react', 'say-update', 'ask-init', 'reactions']);

contextBridge.exposeInMainWorld('clippy', {
  init: () => ipcRenderer.invoke('init'),
  send: (ch, data) => { if (SEND.has(ch)) ipcRenderer.send(ch, data); },
  on: (ch, cb) => { if (RECV.has(ch)) ipcRenderer.on(ch, (_e, data) => cb(data)); },
});
