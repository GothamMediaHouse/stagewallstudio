// Selene Cue: show audio cue list + sound pads.
// Main process: window, menus, show files (.selene), reading audio files for the renderer.
const { app, BrowserWindow, ipcMain, dialog, Menu, shell, session } = require('electron');
const path = require('path');
const fs = require('fs');
const dgram = require('dgram');
const http = require('http');
const os = require('os');
const crypto = require('crypto');

const AUDIO_EXT = ['wav', 'aif', 'aiff', 'mp3', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'caf', 'webm'];
let win = null;
let pendingOpen = null; // show file asked for before the window was ready (double-click in Finder)
let forceQuit = false;

const prefsFile = () => path.join(app.getPath('userData'), 'prefs.json');
function readPrefs() {
  try { return JSON.parse(fs.readFileSync(prefsFile(), 'utf8')); } catch { return {}; }
}
function writePrefs(p) {
  try { fs.mkdirSync(path.dirname(prefsFile()), { recursive: true }); fs.writeFileSync(prefsFile(), JSON.stringify(p, null, 2)); } catch {}
}

function createWindow() {
  const prefs = readPrefs();
  const b = prefs.bounds || {};
  win = new BrowserWindow({
    width: b.width || 1360, height: b.height || 860, x: b.x, y: b.y,
    minWidth: 980, minHeight: 620,
    backgroundColor: '#0d0e10',
    title: 'Selene Cue',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false, // timers must keep running when the window is behind others
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  const saveBounds = () => { if (!win || win.isMinimized()) return; const p = readPrefs(); p.bounds = win.getBounds(); writePrefs(p); };
  win.on('resize', saveBounds); win.on('move', saveBounds);
  win.on('close', (e) => {
    if (forceQuit) return;
    e.preventDefault();
    win.webContents.send('app:close-request');
  });
  win.on('closed', () => { win = null; });
  win.webContents.on('did-finish-load', () => {
    if (pendingOpen) { openShowPath(pendingOpen); pendingOpen = null; }
  });
  // Links open in the browser, never inside the app
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

function send(ch, ...a) { if (win) win.webContents.send(ch, ...a); }

function addRecent(p) {
  const prefs = readPrefs();
  prefs.recent = [p, ...(prefs.recent || []).filter((x) => x !== p)].slice(0, 10);
  writePrefs(prefs);
  try { app.addRecentDocument(p); } catch {}
  buildMenu();
}

function openShowPath(p) {
  try {
    const text = fs.readFileSync(p, 'utf8');
    const show = JSON.parse(text);
    addRecent(p);
    send('show:opened', { path: p, show });
  } catch (err) {
    dialog.showErrorBox('Could not open show', `${p}\n\n${err.message}`);
  }
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const recent = (readPrefs().recent || []).filter((p) => fs.existsSync(p));
  const cmd = (c) => () => send('menu', c);
  const template = [
    ...(isMac ? [{ label: app.name, submenu: [
      { role: 'about' }, { type: 'separator' },
      { label: 'Settings…', accelerator: 'Cmd+,', click: cmd('settings') },
      { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' },
    ] }] : []),
    { label: 'File', submenu: [
      { label: 'New Show', accelerator: 'CmdOrCtrl+N', click: cmd('new') },
      { label: 'Open Show…', accelerator: 'CmdOrCtrl+O', click: cmd('open') },
      { label: 'Open Recent', submenu: recent.length ? [
        ...recent.map((p) => ({ label: path.basename(p, '.selene'), sublabel: p, click: () => send('menu', 'open-path', p) })),
        { type: 'separator' },
        { label: 'Clear Menu', click: () => { const pr = readPrefs(); pr.recent = []; writePrefs(pr); buildMenu(); } },
      ] : [{ label: 'No recent shows', enabled: false }] },
      { type: 'separator' },
      { label: 'Save', accelerator: 'CmdOrCtrl+S', click: cmd('save') },
      { label: 'Save As…', accelerator: 'CmdOrCtrl+Shift+S', click: cmd('save-as') },
      { label: 'Collect Show Into Folder…', click: cmd('collect') },
      { type: 'separator' },
      { label: 'Add Audio Files…', accelerator: 'CmdOrCtrl+I', click: cmd('add-files') },
      ...(isMac ? [] : [{ type: 'separator' }, { label: 'Settings…', accelerator: 'Ctrl+,', click: cmd('settings') }, { type: 'separator' }, { role: 'quit' }]),
    ] },
    { label: 'Edit', submenu: [
      { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: cmd('undo') },
      { label: 'Redo', accelerator: 'CmdOrCtrl+Shift+Z', click: cmd('redo') },
      { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      { type: 'separator' },
      { label: 'Duplicate Cue', accelerator: 'CmdOrCtrl+D', click: cmd('duplicate') },
      { label: 'Renumber Cues', click: cmd('renumber') },
    ] },
    { label: 'Cue', submenu: [
      { label: 'New Audio Cue', accelerator: 'CmdOrCtrl+1', click: cmd('new-audio') },
      { label: 'New Fade Cue', accelerator: 'CmdOrCtrl+2', click: cmd('new-fade') },
      { label: 'New Stop Cue', accelerator: 'CmdOrCtrl+3', click: cmd('new-stop') },
      { label: 'New Wait Cue', accelerator: 'CmdOrCtrl+4', click: cmd('new-wait') },
      { label: 'New Note', accelerator: 'CmdOrCtrl+5', click: cmd('new-note') },
      { label: 'New Group Cue', accelerator: 'CmdOrCtrl+6', click: cmd('new-group') },
      { label: 'New Playlist Cue', accelerator: 'CmdOrCtrl+7', click: cmd('new-playlist') },
      { label: 'New Control Cue', accelerator: 'CmdOrCtrl+8', click: cmd('new-control') },
      { type: 'separator' },
      { label: 'New Cue List', accelerator: 'CmdOrCtrl+Shift+N', click: cmd('new-list') },
      { type: 'separator' },
      { label: 'Preview Selected Cue', accelerator: 'V', registerAccelerator: false, click: cmd('preview') },
    ] },
    { label: 'Show', submenu: [
      { label: 'GO', accelerator: 'Space', registerAccelerator: false, click: cmd('go') },
      { label: 'Pause / Resume All', accelerator: 'P', registerAccelerator: false, click: cmd('pause-all') },
      { label: 'Fade Out All', accelerator: 'F', registerAccelerator: false, click: cmd('fade-all') },
      { label: 'Stop All', accelerator: 'Escape', registerAccelerator: false, click: cmd('stop-all') },
      { type: 'separator' },
      { label: 'Show Mode (lock editing)', accelerator: 'CmdOrCtrl+L', click: cmd('toggle-lock') },
      { label: 'Arm / Disarm Time and Timecode Triggers', accelerator: 'CmdOrCtrl+T', click: cmd('arm-triggers') },
    ] },
    { label: 'View', submenu: [
      { label: 'Cue List', accelerator: 'CmdOrCtrl+Alt+1', click: cmd('view-cues') },
      { label: 'Sound Pads', accelerator: 'CmdOrCtrl+Alt+2', click: cmd('view-pads') },
      { type: 'separator' },
      { role: 'togglefullscreen' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
      ...(app.isPackaged ? [] : [{ type: 'separator' }, { role: 'toggleDevTools' }, { role: 'reload' }]),
    ] },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---- IPC ----
const LIB_DIR = path.join(__dirname, 'renderer', 'library');
const libPath = (p) => { const f = path.normalize(path.join(LIB_DIR, p.slice(4))); if (!f.startsWith(LIB_DIR)) throw new Error('bad path'); return f; };
ipcMain.handle('library:index', async () => { try { return JSON.parse(await fs.promises.readFile(path.join(LIB_DIR, 'library.json'), 'utf8')); } catch { return {}; } });
ipcMain.handle('file:read', async (_e, p) => {
  const buf = await fs.promises.readFile(p.startsWith('lib:') ? libPath(p) : p);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
});
ipcMain.handle('file:exists', (_e, p) => { try { return fs.statSync(p.startsWith('lib:') ? libPath(p) : p).isFile(); } catch { return false; } });
ipcMain.handle('dialog:audio', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Add audio files', properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Audio', extensions: AUDIO_EXT }],
  });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle('dialog:locate', async (_e, name) => {
  const r = await dialog.showOpenDialog(win, {
    title: `Find ${name}`, properties: ['openFile'], filters: [{ name: 'Audio', extensions: AUDIO_EXT }],
  });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('show:open-dialog', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Open show', properties: ['openFile'], filters: [{ name: 'Selene Cue show', extensions: ['selene'] }] });
  if (r.canceled) return null;
  openShowPath(r.filePaths[0]);
  return r.filePaths[0];
});
ipcMain.handle('show:open-path', (_e, p) => { openShowPath(p); return p; });
ipcMain.handle('show:save', async (_e, { path: p, show, saveAs }) => {
  let target = p;
  if (!target || saveAs) {
    const r = await dialog.showSaveDialog(win, {
      title: 'Save show', defaultPath: target || `${show.name || 'Untitled show'}.selene`,
      filters: [{ name: 'Selene Cue show', extensions: ['selene'] }],
    });
    if (r.canceled) return null;
    target = r.filePath;
  }
  // Store each file's path relative to the show too, so a show folder can move between computers
  const dir = path.dirname(target);
  const withRel = JSON.parse(JSON.stringify(show));
  const rel = (f) => { if (f && f.path && !f.path.startsWith('lib:')) f.rel = path.relative(dir, f.path).split(path.sep).join('/'); };
  fileRefs(withRel).forEach(rel);
  const tmp = target + '.tmp';
  await fs.promises.writeFile(tmp, JSON.stringify(withRel, null, 2));
  await fs.promises.rename(tmp, target);
  addRecent(target);
  return target;
});
const fileRefs = (s) => { const out = []; const cs = [...(s.cues || []), ...(s.lists || []).flatMap((l) => l.cues || [])]; for (const c of cs) { if (c.file) out.push(c.file); for (const f of c.files || []) out.push(f); } for (const b of s.banks || []) for (const p of b.pads || []) if (p.file) out.push(p.file); return out; };
ipcMain.handle('show:resolve', (_e, { showPath, file }) => {
  // Find an audio file: absolute path first, then relative to the show, then same name next to the show
  if (!file) return null;
  if (file.path && file.path.startsWith('lib:')) return file.path; // built-in library sound
  const tryP = (p) => { try { return p && fs.statSync(p).isFile() ? p : null; } catch { return null; } };
  const dir = showPath ? path.dirname(showPath) : null;
  return tryP(file.path)
    || (dir && file.rel && tryP(path.resolve(dir, file.rel)))
    || (dir && file.path && tryP(path.join(dir, path.basename(file.path))))
    || (dir && file.path && tryP(path.join(dir, 'Audio', path.basename(file.path))))
    || null;
});
ipcMain.handle('show:collect', async (_e, { show }) => {
  // Copy the show and every audio file it uses into one folder (to move it to the show computer)
  const r = await dialog.showOpenDialog(win, { title: 'Pick an empty folder for the show', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled) return null;
  const dir = r.filePaths[0];
  const audioDir = path.join(dir, 'Audio');
  await fs.promises.mkdir(audioDir, { recursive: true });
  const copied = new Map();
  const used = new Set();
  const copyOne = async (f) => {
    if (!f || !f.path || f.path.startsWith('lib:')) return;
    if (!copied.has(f.path)) {
      let name = path.basename(f.path);
      const ext = path.extname(name); const base = path.basename(name, ext);
      let i = 2;
      while (used.has(name.toLowerCase())) name = `${base} ${i++}${ext}`;
      used.add(name.toLowerCase());
      const dest = path.join(audioDir, name);
      await fs.promises.copyFile(f.path, dest);
      copied.set(f.path, dest);
    }
    f.path = copied.get(f.path);
  };
  const copy = JSON.parse(JSON.stringify(show));
  for (const f of fileRefs(copy)) await copyOne(f);
  const target = path.join(dir, `${copy.name || 'Show'}.selene`);
  const rel = (f) => { if (f && f.path && !f.path.startsWith('lib:')) f.rel = path.relative(dir, f.path).split(path.sep).join('/'); };
  fileRefs(copy).forEach(rel);
  await fs.promises.writeFile(target, JSON.stringify(copy, null, 2));
  addRecent(target);
  return { path: target, show: copy, count: copied.size };
});
ipcMain.handle('prefs:get', () => readPrefs().app || {});
ipcMain.handle('prefs:set', (_e, v) => { const p = readPrefs(); p.app = v; writePrefs(p); return true; });
ipcMain.handle('app:info', () => ({ version: app.getVersion(), platform: process.platform }));
ipcMain.handle('app:confirm-close', () => { forceQuit = true; app.quit(); });
ipcMain.handle('app:ask-unsaved', async () => {
  const r = await dialog.showMessageBox(win, {
    type: 'warning', buttons: ['Save', "Don't Save", 'Cancel'], defaultId: 0, cancelId: 2,
    message: 'Save changes to this show?', detail: 'Your changes are lost if you don’t save them.',
  });
  return ['save', 'discard', 'cancel'][r.response];
});
ipcMain.handle('shell:reveal', (_e, p) => shell.showItemInFolder(p));

// ---- OSC (UDP) for Companion / Stream Deck ----
let oscSock = null;
function oscAddress(buf) {
  // an OSC message starts with its address, a 0-terminated string ("/go", "/pad/1/5"); bundles start "#bundle"
  const end = buf.indexOf(0);
  const a = buf.toString('utf8', 0, end < 0 ? buf.length : end);
  return a.startsWith('/') ? a : null;
}
// arguments of an OSC message (i, f, s), for /selene/duck from Selene Voice
function oscArgsOf(buf) {
  try {
    const at = (n) => (n + 4) & ~3;
    let i = at(buf.indexOf(0)); if (buf[i] !== 44) return [];
    const tEnd = buf.indexOf(0, i); const tags = buf.toString('utf8', i + 1, tEnd); i = at(tEnd);
    const out = [];
    for (const t of tags) {
      if (t === 'i') { out.push(buf.readInt32BE(i)); i += 4; }
      else if (t === 'f') { out.push(buf.readFloatBE(i)); i += 4; }
      else if (t === 's') { const e = buf.indexOf(0, i); out.push(buf.toString('utf8', i, e)); i = at(e); }
      else if (t === 'T') out.push(1); else if (t === 'F') out.push(0);
      else break;
    }
    return out;
  } catch { return []; }
}
// ---------- sending: OSC over UDP, HTTP requests (control cues) ----------
const pad4 = (b) => Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))]);
const oscStr = (s) => pad4(Buffer.from(String(s), 'utf8'));
function oscEncode(address, args) {
  const tags = ',' + (args || []).map((x) => x.t).join('');
  const parts = [oscStr(address), oscStr(tags)];
  for (const x of args || []) {
    if (x.t === 'i') { const b = Buffer.alloc(4); b.writeInt32BE(x.v | 0); parts.push(b); }
    else if (x.t === 'f') { const b = Buffer.alloc(4); b.writeFloatBE(+x.v); parts.push(b); }
    else parts.push(oscStr(x.v));
  }
  return Buffer.concat(parts);
}
let oscOut = null;
ipcMain.handle('osc:send', (_e, { host, port, address, args }) => new Promise((resolve) => {
  if (!host || !port || !address || address[0] !== '/') return resolve({ error: 'Set the computer, port and an address starting with /' });
  if (!oscOut) { oscOut = dgram.createSocket('udp4'); oscOut.on('error', () => {}); oscOut.bind(() => { try { oscOut.setBroadcast(true); } catch {} }); }
  oscOut.send(oscEncode(address, args), +port, host, (err) => resolve(err ? { error: err.message } : { ok: true }));
}));
ipcMain.handle('http:send', async (_e, { url, method, body }) => {
  try {
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 4000);
    const r = await fetch(url, { method: method || 'GET', body: method && method !== 'GET' && body ? body : undefined, signal: ac.signal, headers: body ? { 'Content-Type': body.trim().startsWith('{') ? 'application/json' : 'text/plain' } : undefined });
    clearTimeout(t);
    return r.ok ? { ok: true, status: r.status } : { error: `The other computer answered ${r.status}` };
  } catch (e) { return { error: e.name === 'AbortError' ? 'No answer (check the address and that it is on the same network)' : e.message }; }
});
ipcMain.handle('osc:listen', (_e, { on, port }) => new Promise((resolve) => {
  if (oscSock) { try { oscSock.close(); } catch {} oscSock = null; }
  if (!on) return resolve({ listening: false });
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  sock.on('message', (msg) => {
    if (msg.toString('utf8', 0, 7) === '#bundle') {
      // walk the bundle's elements: 8-byte tag + 8-byte time, then size-prefixed messages
      let i = 16;
      while (i + 4 <= msg.length) { const n = msg.readInt32BE(i); const m = msg.subarray(i + 4, i + 4 + n); const a = oscAddress(m); if (a) send('osc', a, oscArgsOf(m)); i += 4 + n; }
      return;
    }
    const a = oscAddress(msg); if (a) send('osc', a, oscArgsOf(msg));
  });
  sock.on('error', (err) => { resolve({ listening: false, error: err.code === 'EADDRINUSE' ? `Port ${port} is in use` : err.message }); try { sock.close(); } catch {} if (oscSock === sock) oscSock = null; });
  sock.bind(port, () => { oscSock = sock; resolve({ listening: true, port }); });
}));

// ---- Phone / iPad remote: the Mac serves a remote page on the local network ----
// The phone opens http://<this computer>:<port>/?k=<pin> (QR code in Settings) and gets GO, the cue list and the pads.
const WebSocket = require('ws');
const RENDERER = path.join(__dirname, 'renderer');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
let remote = { server: null, wss: null, port: 0, pin: '', state: null, error: null };
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push({ name, address: a.address });
  }
  // real network ports first (en0 / Ethernet / Wi-Fi), VPNs and bridges last
  const rank = (n) => (/^(en|eth|wlan|Wi-Fi|Ethernet)/i.test(n) ? 0 : /^(utun|tailscale|ts|bridge|vmnet|docker|veth)/i.test(n) ? 2 : 1);
  return out.sort((a, b) => rank(a.name) - rank(b.name));
}
function remoteInfo() {
  const addrs = lanAddresses();
  const host = os.hostname().replace(/\.local$/i, '');
  const urls = remote.server ? [
    ...addrs.map((a) => `http://${a.address}:${remote.port}/remote.html?k=${remote.pin}`),
    `http://${host}.local:${remote.port}/remote.html?k=${remote.pin}`,
  ] : [];
  return { on: !!remote.server, port: remote.port, pin: remote.pin, urls, clients: remote.wss ? remote.wss.clients.size : 0, error: remote.error };
}
function stopRemote() {
  if (remote.wss) { for (const c of remote.wss.clients) c.terminate(); remote.wss.close(); }
  if (remote.server) remote.server.close();
  remote.server = null; remote.wss = null;
}
function startRemote({ port, pin }) {
  stopRemote();
  remote.error = null;
  remote.pin = pin || String(crypto.randomInt(1000, 10000));
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x');
      let p = decodeURIComponent(u.pathname);
      if (p === '/') { res.writeHead(302, { Location: `/remote.html${u.search}` }); return res.end(); }
      // only the remote page and what it needs are served, nothing else from the computer
      const allowed = ['/remote.html', '/remote.js', '/remote.css', '/fonts/Inter.woff2', '/fonts/Sora.woff2', '/icon.png'];
      if (!allowed.includes(p)) { res.writeHead(404); return res.end('Not found'); }
      const file = p === '/icon.png' ? path.join(__dirname, 'build', 'icon.png') : path.join(RENDERER, p);
      fs.readFile(file, (err, data) => {
        if (err) { res.writeHead(404); return res.end('Not found'); }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
        res.end(data);
      });
    });
    const wss = new WebSocket.Server({ noServer: true });
    server.on('upgrade', (req, sock, head) => {
      const u = new URL(req.url, 'http://x');
      if (u.pathname !== '/ws' || u.searchParams.get('k') !== remote.pin) { sock.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return sock.destroy(); }
      wss.handleUpgrade(req, sock, head, (ws) => wss.emit('connection', ws));
    });
    wss.on('connection', (ws) => {
      ws.isAlive = true;
      ws.on('pong', () => { ws.isAlive = true; });
      if (remote.state) ws.send(JSON.stringify({ t: 'state', s: remote.state }));
      ws.on('message', (data) => {
        let m; try { m = JSON.parse(data); } catch { return; }
        if (m && typeof m.cmd === 'string') send('remote:cmd', m);
      });
      ws.on('close', () => send('remote:clients', wss.clients.size));
      send('remote:clients', wss.clients.size);
    });
    const ping = setInterval(() => { for (const c of wss.clients) { if (!c.isAlive) { c.terminate(); continue; } c.isAlive = false; try { c.ping(); } catch {} } }, 5000);
    server.on('close', () => clearInterval(ping));
    server.on('error', (err) => {
      remote.error = err.code === 'EADDRINUSE' ? `Port ${port} is in use` : err.message;
      remote.server = null; remote.wss = null;
      resolve(remoteInfo());
    });
    server.listen(port, '0.0.0.0', () => { remote.server = server; remote.wss = wss; remote.port = port; resolve(remoteInfo()); });
  });
}
ipcMain.handle('remote:start', (_e, o) => startRemote(o));
ipcMain.handle('remote:stop', () => { stopRemote(); return remoteInfo(); });
ipcMain.handle('remote:info', () => remoteInfo());
ipcMain.handle('remote:qr', async (_e, text) => require('qrcode').toDataURL(text, { margin: 1, width: 220, color: { dark: '#000000', light: '#ffffff' } }));
ipcMain.on('remote:state', (_e, s) => {
  remote.state = s;
  if (!remote.wss) return;
  const msg = JSON.stringify({ t: 'state', s });
  for (const c of remote.wss.clients) if (c.readyState === 1) c.send(msg);
});
ipcMain.on('remote:tick', (_e, s) => {
  // fast-changing part (times, progress) sent often; the full state only when something changes
  if (!remote.wss) return;
  const msg = JSON.stringify({ t: 'tick', s });
  for (const c of remote.wss.clients) if (c.readyState === 1) c.send(msg);
});

// Double-click a .selene file in Finder / Explorer
app.on('open-file', (e, p) => { e.preventDefault(); if (win && !win.webContents.isLoading()) openShowPath(p); else pendingOpen = p; });
const argShow = process.argv.find((a) => a.endsWith('.selene'));
if (argShow) pendingOpen = argShow;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
app.on('second-instance', (_e, argv) => {
  const p = argv.find((a) => a.endsWith('.selene'));
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); if (p) openShowPath(p); }
});

app.whenReady().then(() => {
  // MIDI controllers (GO buttons, pad controllers) need permission in Chromium
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(['midi', 'midiSysex', 'media', 'speaker-selection'].includes(perm)));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => ['midi', 'midiSysex', 'media', 'speaker-selection'].includes(perm));
  buildMenu();
  createWindow();
  app.on('activate', () => { if (!win) createWindow(); });
});
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { stopRemote(); if (oscSock) try { oscSock.close(); } catch {} });
