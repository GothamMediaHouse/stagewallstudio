const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('sc', {
  loadLibrary: () => ipcRenderer.invoke('lib:load'),
  saveLibrary: (v) => ipcRenderer.invoke('lib:save', v),
  readFile: (p, max) => ipcRenderer.invoke('file:read', p, max || 0),
  fileSize: (p) => ipcRenderer.invoke('file:size', p),
  exists: (p) => ipcRenderer.invoke('file:exists', p),
  expand: (paths) => ipcRenderer.invoke('files:expand', paths),
  mediaUrl: async (p) => 'selene://app/media/' + encodeURIComponent(p),
  pickAudio: () => ipcRenderer.invoke('dialog:audio'),
  pickFolder: () => ipcRenderer.invoke('dialog:folder'),
  exportLists: (d) => ipcRenderer.invoke('lists:export', d),
  importLists: () => ipcRenderer.invoke('lists:import'),
  getPrefs: () => ipcRenderer.invoke('prefs:get'),
  setPrefs: (v) => ipcRenderer.invoke('prefs:set', v),
  info: () => ipcRenderer.invoke('app:info'),
  reveal: (p) => ipcRenderer.invoke('shell:reveal', p),
  oscListen: (o) => ipcRenderer.invoke('osc:listen', o),
  remoteStart: (o) => ipcRenderer.invoke('remote:start', o),
  remoteStop: () => ipcRenderer.invoke('remote:stop'),
  remoteInfo: () => ipcRenderer.invoke('remote:info'),
  remoteQr: (t) => ipcRenderer.invoke('remote:qr', t),
  remoteState: (s) => ipcRenderer.send('remote:state', s),
  remoteTick: (s) => ipcRenderer.send('remote:tick', s),
  pathForFile: (f) => { try { return webUtils.getPathForFile(f); } catch { return f.path || ''; } },
  on: (ch, fn) => {
    const ok = ['menu', 'files:open', 'osc', 'remote:cmd', 'remote:clients'];
    if (!ok.includes(ch)) return;
    ipcRenderer.on(ch, (_e, ...a) => fn(...a));
  },
});
