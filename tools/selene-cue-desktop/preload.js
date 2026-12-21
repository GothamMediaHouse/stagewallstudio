const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('sc', {
  readFile: (p) => ipcRenderer.invoke('file:read', p),
  libraryIndex: () => ipcRenderer.invoke('library:index'),
  exists: (p) => ipcRenderer.invoke('file:exists', p),
  pickAudio: () => ipcRenderer.invoke('dialog:audio'),
  locate: (name) => ipcRenderer.invoke('dialog:locate', name),
  openShowDialog: () => ipcRenderer.invoke('show:open-dialog'),
  openShowPath: (p) => ipcRenderer.invoke('show:open-path', p),
  saveShow: (args) => ipcRenderer.invoke('show:save', args),
  resolve: (args) => ipcRenderer.invoke('show:resolve', args),
  collect: (args) => ipcRenderer.invoke('show:collect', args),
  getPrefs: () => ipcRenderer.invoke('prefs:get'),
  setPrefs: (v) => ipcRenderer.invoke('prefs:set', v),
  info: () => ipcRenderer.invoke('app:info'),
  confirmClose: () => ipcRenderer.invoke('app:confirm-close'),
  askUnsaved: () => ipcRenderer.invoke('app:ask-unsaved'),
  reveal: (p) => ipcRenderer.invoke('shell:reveal', p),
  oscListen: (o) => ipcRenderer.invoke('osc:listen', o),
  oscSend: (m) => ipcRenderer.invoke('osc:send', m),
  httpSend: (m) => ipcRenderer.invoke('http:send', m),
  remoteStart: (o) => ipcRenderer.invoke('remote:start', o),
  remoteStop: () => ipcRenderer.invoke('remote:stop'),
  remoteInfo: () => ipcRenderer.invoke('remote:info'),
  remoteQr: (t) => ipcRenderer.invoke('remote:qr', t),
  remoteState: (s) => ipcRenderer.send('remote:state', s),
  remoteTick: (s) => ipcRenderer.send('remote:tick', s),
  pathForFile: (f) => { try { return webUtils.getPathForFile(f); } catch { return f.path || ''; } },
  on: (ch, fn) => {
    const ok = ['menu', 'show:opened', 'app:close-request', 'osc', 'remote:cmd', 'remote:clients'];
    if (!ok.includes(ch)) return;
    ipcRenderer.on(ch, (_e, ...a) => fn(...a));
  },
});
