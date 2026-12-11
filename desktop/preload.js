// Narrow, audited bridge between the UI and the OS. Nothing else is exposed.
const { contextBridge, ipcRenderer } = require('electron');

const info = ipcRenderer.sendSync('celulap:info'); // { serverUrl, canControl, platform }

contextBridge.exposeInMainWorld('celulapNative', {
  serverUrl: info.serverUrl,
  canControl: info.canControl,
  platform: info.platform,
  input: (m) => ipcRenderer.send('celulap:input', m),
  sessionState: (s) => ipcRenderer.send('celulap:session', s),
  focusWindow: () => ipcRenderer.send('celulap:focus'),
  stop: () => ipcRenderer.send('celulap:stop'),
  onStop: (cb) => ipcRenderer.on('celulap:stop', () => cb())
});
