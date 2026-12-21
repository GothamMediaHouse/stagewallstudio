const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('sc', {
  readFile: (p) => ipcRenderer.invoke('file:read', p),
  exists: (p) => ipcRenderer.invoke('file:exists', p),
  pickAudio: (multi) => ipcRenderer.invoke('dialog:audio', multi),
  saveRecording: (name, data) => ipcRenderer.invoke('rec:save', { name, data }),
  openShowDialog: () => ipcRenderer.invoke('show:open-dialog'),
  openShowPath: (p) => ipcRenderer.invoke('show:open-path', p),
  saveShow: (args) => ipcRenderer.invoke('show:save', args),
  resolve: (args) => ipcRenderer.invoke('show:resolve', args),
  collect: (args) => ipcRenderer.invoke('show:collect', args),
  saveLog: (args) => ipcRenderer.invoke('log:save', args),
  getPrefs: () => ipcRenderer.invoke('prefs:get'),
  setPrefs: (v) => ipcRenderer.invoke('prefs:set', v),
  info: () => ipcRenderer.invoke('app:info'),
  confirmClose: () => ipcRenderer.invoke('app:confirm-close'),
  askUnsaved: () => ipcRenderer.invoke('app:ask-unsaved'),
  reveal: (p) => ipcRenderer.invoke('shell:reveal', p),
  micAccess: () => ipcRenderer.invoke('mic:access'),
  micSettings: () => ipcRenderer.invoke('mic:open-settings'),
  ttsVoices: () => ipcRenderer.invoke('tts:voices'),
  ttsRender: (o) => ipcRenderer.invoke('tts:render', o),
  oscListen: (o) => ipcRenderer.invoke('osc:listen', o),
  oscSend: (m) => ipcRenderer.send('osc:send', m),
  remoteStart: (o) => ipcRenderer.invoke('remote:start', o),
  remoteStop: () => ipcRenderer.invoke('remote:stop'),
  remoteInfo: () => ipcRenderer.invoke('remote:info'),
  remoteQr: (t) => ipcRenderer.invoke('remote:qr', t),
  remoteState: (s) => ipcRenderer.send('remote:state', s),
  pathForFile: (f) => { try { return webUtils.getPathForFile(f); } catch { return f.path || ''; } },
  on: (ch, fn) => {
    if (!['menu', 'show:opened', 'app:close-request', 'osc', 'remote:cmd', 'remote:clients'].includes(ch)) return;
    ipcRenderer.on(ch, (_e, ...a) => fn(...a));
  },
});
