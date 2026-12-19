// Selene Play: walk-in and background music for venues.
// Main process: window, menus, the music library file, streaming songs to the player, phone remote, OSC.
const { app, BrowserWindow, ipcMain, dialog, Menu, shell, session, protocol } = require('electron');
const path = require('path');
const fs = require('fs');
const { Readable } = require('stream');
const dgram = require('dgram');
const http = require('http');
const os = require('os');
const crypto = require('crypto');

const AUDIO_EXT = ['mp3', 'm4a', 'aac', 'wav', 'aif', 'aiff', 'flac', 'ogg', 'opus', 'caf', 'webm', 'mp4'];
const AUDIO_RX = new RegExp(`\\.(${AUDIO_EXT.join('|')})$`, 'i');
const RENDERER = path.join(__dirname, 'renderer');
let win = null;
let forceQuit = false;
let pendingFiles = [];

// The app's pages and the songs are served from selene://, one origin, so the player can stream and seek
// in long files without loading them into memory.
protocol.registerSchemesAsPrivileged([{ scheme: 'selene', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);

const userFile = (n) => path.join(app.getPath('userData'), n);
function readJSON(f, d) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } }
function writeJSON(f, v) { fs.mkdirSync(path.dirname(f), { recursive: true }); const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(v)); fs.renameSync(t, f); }
const readPrefs = () => readJSON(userFile('prefs.json'), {});
const writePrefs = (p) => { try { writeJSON(userFile('prefs.json'), p); } catch {} };

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.aif': 'audio/aiff', '.aiff': 'audio/aiff', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.caf': 'audio/x-caf', '.webm': 'audio/webm' };

async function serveMedia(req, file) {
  let st;
  try { st = await fs.promises.stat(file); } catch { return new Response('Not found', { status: 404 }); }
  if (!st.isFile() || !AUDIO_RX.test(file)) return new Response('Not found', { status: 404 });
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const range = req.headers.get('range');
  const m = range && range.match(/bytes=(\d*)-(\d*)/);
  if (m) {
    let start = m[1] ? parseInt(m[1], 10) : 0;
    let end = m[2] ? parseInt(m[2], 10) : st.size - 1;
    if (!m[1] && m[2]) { start = Math.max(0, st.size - parseInt(m[2], 10)); end = st.size - 1; }
    end = Math.min(end, st.size - 1);
    if (start > end || start >= st.size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${st.size}` } });
    const stream = Readable.toWeb(fs.createReadStream(file, { start, end }));
    return new Response(stream, { status: 206, headers: { 'Content-Type': type, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Accept-Ranges': 'bytes' } });
  }
  return new Response(Readable.toWeb(fs.createReadStream(file)), { status: 200, headers: { 'Content-Type': type, 'Content-Length': String(st.size), 'Accept-Ranges': 'bytes' } });
}

function registerProtocol() {
  protocol.handle('selene', async (req) => {
    const u = new URL(req.url);
    // songs: selene://app/media/<path>, the same origin as the page, so the player may read their sound
    if (u.host === 'app' && u.pathname.startsWith('/media/')) return serveMedia(req, decodeURIComponent(u.pathname.slice(7)));
    if (u.host === 'app') {
      const f = path.normalize(path.join(RENDERER, decodeURIComponent(u.pathname)));
      if (!f.startsWith(RENDERER)) return new Response('Not found', { status: 404 });
      try {
        const data = await fs.promises.readFile(f);
        return new Response(data, { headers: { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' } });
      } catch { return new Response('Not found', { status: 404 }); }
    }
    return new Response('Not found', { status: 404 });
  });
}

function createWindow() {
  const prefs = readPrefs();
  const b = prefs.bounds || {};
  win = new BrowserWindow({
    width: b.width || 1360, height: b.height || 840, x: b.x, y: b.y,
    minWidth: 900, minHeight: 600,
    backgroundColor: '#0d0e11',
    title: 'Selene Play',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false, // crossfades and the schedule must keep running when the window is behind others
      autoplayPolicy: 'no-user-gesture-required', // the schedule can start the music with nobody at the computer
    },
  });
  win.loadURL('selene://app/index.html');
  const saveBounds = () => { if (!win || win.isMinimized()) return; const p = readPrefs(); p.bounds = win.getBounds(); writePrefs(p); };
  win.on('resize', saveBounds); win.on('move', saveBounds);
  win.on('close', async (e) => {
    if (forceQuit) return;
    e.preventDefault();
    const playing = await win.webContents.executeJavaScript('document.body.classList.contains("playing")').catch(() => false);
    if (playing) {
      const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Quit', 'Cancel'], defaultId: 1, cancelId: 1, message: 'Music is playing. Quit Selene Play?' });
      if (r.response !== 0) return;
    }
    forceQuit = true; app.quit();
  });
  win.on('closed', () => { win = null; });
  win.webContents.on('did-finish-load', () => { if (pendingFiles.length) { send('files:open', pendingFiles); pendingFiles = []; } });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('selene://')) { e.preventDefault(); shell.openExternal(url); } });
}

function send(ch, ...a) { if (win) win.webContents.send(ch, ...a); }

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const cmd = (c) => () => send('menu', c);
  const template = [
    ...(isMac ? [{ label: app.name, submenu: [
      { role: 'about' }, { type: 'separator' },
      { label: 'Settings…', accelerator: 'Cmd+,', click: cmd('settings') },
      { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' },
    ] }] : []),
    { label: 'File', submenu: [
      { label: 'Add Music…', accelerator: 'CmdOrCtrl+I', click: cmd('add-files') },
      { label: 'Add a Folder…', accelerator: 'CmdOrCtrl+Shift+I', click: cmd('add-folder') },
      { label: 'New Playlist', accelerator: 'CmdOrCtrl+N', click: cmd('new-list') },
      { type: 'separator' },
      { label: 'Export Playlists…', click: cmd('export') },
      { label: 'Import Playlists…', click: cmd('import') },
      ...(isMac ? [] : [{ type: 'separator' }, { label: 'Settings…', accelerator: 'Ctrl+,', click: cmd('settings') }, { type: 'separator' }, { role: 'quit' }]),
    ] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'Play', submenu: [
      { label: 'Play / Pause', accelerator: 'Space', registerAccelerator: false, click: cmd('toggle') },
      { label: 'Next Song', accelerator: 'Right', registerAccelerator: false, click: cmd('next') },
      { label: 'Fade Out', accelerator: 'F', registerAccelerator: false, click: cmd('fade') },
      { label: 'Stop', accelerator: 'Escape', registerAccelerator: false, click: cmd('stop') },
      { type: 'separator' },
      { label: 'Talk Over (hold T)', enabled: false },
    ] },
    { label: 'View', submenu: [
      { role: 'togglefullscreen' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
      ...(app.isPackaged ? [] : [{ type: 'separator' }, { role: 'toggleDevTools' }, { role: 'reload' }]),
    ] },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---- IPC ----
ipcMain.handle('lib:load', () => readJSON(userFile('library.json'), null));
ipcMain.handle('lib:save', (_e, v) => { writeJSON(userFile('library.json'), v); return true; });
ipcMain.handle('file:read', async (_e, p, max) => {
  if (max > 0) {
    const fh = await fs.promises.open(p, 'r');
    try { const buf = Buffer.alloc(max); const { bytesRead } = await fh.read(buf, 0, max, 0); return buf.buffer.slice(buf.byteOffset, buf.byteOffset + bytesRead); } finally { await fh.close(); }
  }
  const buf = await fs.promises.readFile(p);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
});
ipcMain.handle('file:size', async (_e, p) => { try { return (await fs.promises.stat(p)).size; } catch { return 0; } });
ipcMain.handle('file:exists', (_e, p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
async function expand(paths) {
  // folders become every music file inside them (sorted by name, sub-folders included)
  const out = [];
  const walk = async (p, depth) => {
    let st; try { st = await fs.promises.stat(p); } catch { return; }
    if (st.isDirectory()) {
      if (depth > 6) return;
      const names = (await fs.promises.readdir(p)).filter((n) => !n.startsWith('.')).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      for (const n of names) await walk(path.join(p, n), depth + 1);
    } else if (AUDIO_RX.test(p)) out.push(p);
  };
  for (const p of paths) await walk(p, 0);
  return out;
}
ipcMain.handle('files:expand', (_e, paths) => expand(paths));
ipcMain.handle('dialog:audio', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Add music', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Music', extensions: AUDIO_EXT }] });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle('dialog:folder', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Add a folder of music', properties: ['openDirectory', 'multiSelections'] });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle('lists:export', async (_e, data) => {
  const r = await dialog.showSaveDialog(win, { title: 'Export playlists', defaultPath: 'Selene Play playlists.seleneplay', filters: [{ name: 'Selene Play playlists', extensions: ['seleneplay'] }] });
  if (r.canceled) return false;
  await fs.promises.writeFile(r.filePath, JSON.stringify(data, null, 1));
  return true;
});
ipcMain.handle('lists:import', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Import playlists', properties: ['openFile'], filters: [{ name: 'Selene Play playlists', extensions: ['seleneplay', 'json'] }] });
  if (r.canceled) return null;
  try { return JSON.parse(await fs.promises.readFile(r.filePaths[0], 'utf8')); } catch { return { app: 'bad' }; }
});
ipcMain.handle('prefs:get', () => readPrefs().app || {});
ipcMain.handle('prefs:set', (_e, v) => { const p = readPrefs(); p.app = v; writePrefs(p); return true; });
ipcMain.handle('app:info', () => ({ version: app.getVersion(), platform: process.platform }));
ipcMain.handle('shell:reveal', (_e, p) => shell.showItemInFolder(p));

// ---- OSC (UDP) for Companion / Stream Deck, and Selene Voice ducking ----
// Selene Voice sends /selene/duck <int 1|0> <float depth dB> <string source> to this port, repeating the 1 every second.
let oscSock = null;
function oscPad(i) { return (i + 4) & ~3; }
function oscParse(buf) {
  // address, type tags, then int32 / float32 / string args (enough for Companion and Selene Voice)
  const z = buf.indexOf(0); if (z < 1) return null;
  const addr = buf.toString('utf8', 0, z); if (!addr.startsWith('/')) return null;
  let i = oscPad(z); const args = [];
  if (buf[i] === 0x2c) {
    const tz = buf.indexOf(0, i); const tags = buf.toString('utf8', i + 1, tz); i = oscPad(tz);
    for (const t of tags) {
      if (i > buf.length) break;
      if (t === 'i') { args.push(buf.readInt32BE(i)); i += 4; }
      else if (t === 'f') { args.push(buf.readFloatBE(i)); i += 4; }
      else if (t === 's') { const e = buf.indexOf(0, i); args.push(buf.toString('utf8', i, e)); i = oscPad(e); }
      else if (t === 'T') args.push(1); else if (t === 'F') args.push(0);
      else break;
    }
  }
  return { addr, args };
}
ipcMain.handle('osc:listen', (_e, { on, port }) => new Promise((resolve) => {
  if (oscSock) { try { oscSock.close(); } catch {} oscSock = null; }
  if (!on) return resolve({ listening: false });
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  sock.on('message', (msg, rinfo) => {
    const from = `${rinfo.address}:${rinfo.port}`;
    if (msg.toString('utf8', 0, 7) === '#bundle') {
      let i = 16;
      while (i + 4 <= msg.length) { const n = msg.readInt32BE(i); const m = oscParse(msg.subarray(i + 4, i + 4 + n)); if (m) send('osc', m.addr, m.args, from); i += 4 + n; }
      return;
    }
    const m = oscParse(msg); if (m) send('osc', m.addr, m.args, from);
  });
  sock.on('error', (err) => { resolve({ listening: false, error: err.code === 'EADDRINUSE' ? `Port ${port} is in use` : err.message }); try { sock.close(); } catch {} if (oscSock === sock) oscSock = null; });
  sock.bind(port, () => { oscSock = sock; resolve({ listening: true, port }); });
}));

// ---- Phone / iPad remote: this computer serves a small remote page on the local network ----
const WebSocket = require('ws');
let remote = { server: null, wss: null, port: 0, pin: '', state: null, error: null };
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push({ name, address: a.address });
  const rank = (n) => (/^(en|eth|wlan|Wi-Fi|Ethernet)/i.test(n) ? 0 : /^(utun|tailscale|ts|bridge|vmnet|docker|veth)/i.test(n) ? 2 : 1);
  return out.sort((a, b) => rank(a.name) - rank(b.name));
}
function remoteInfo() {
  const host = os.hostname().replace(/\.local$/i, '');
  const urls = remote.server ? [...lanAddresses().map((a) => `http://${a.address}:${remote.port}/remote.html?k=${remote.pin}`), `http://${host}.local:${remote.port}/remote.html?k=${remote.pin}`] : [];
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
      const p = decodeURIComponent(u.pathname);
      if (p === '/') { res.writeHead(302, { Location: `/remote.html${u.search}` }); return res.end(); }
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
      ws.on('message', (data) => { let m; try { m = JSON.parse(data); } catch { return; } if (m && typeof m.cmd === 'string') send('remote:cmd', m); });
      ws.on('close', () => send('remote:clients', wss.clients.size));
      send('remote:clients', wss.clients.size);
    });
    const ping = setInterval(() => { for (const c of wss.clients) { if (!c.isAlive) { c.terminate(); continue; } c.isAlive = false; try { c.ping(); } catch {} } }, 5000);
    server.on('close', () => clearInterval(ping));
    server.on('error', (err) => { remote.error = err.code === 'EADDRINUSE' ? `Port ${port} is in use` : err.message; remote.server = null; remote.wss = null; resolve(remoteInfo()); });
    server.listen(port, '0.0.0.0', () => { remote.server = server; remote.wss = wss; remote.port = port; resolve(remoteInfo()); });
  });
}
ipcMain.handle('remote:start', (_e, o) => startRemote(o));
ipcMain.handle('remote:stop', () => { stopRemote(); return remoteInfo(); });
ipcMain.handle('remote:info', () => remoteInfo());
ipcMain.handle('remote:qr', async (_e, text) => require('qrcode').toDataURL(text, { margin: 1, width: 220, color: { dark: '#000000', light: '#ffffff' } }));
const broadcast = (msg) => { if (!remote.wss) return; for (const c of remote.wss.clients) if (c.readyState === 1) c.send(msg); };
ipcMain.on('remote:state', (_e, s) => { remote.state = s; broadcast(JSON.stringify({ t: 'state', s })); });
ipcMain.on('remote:tick', (_e, s) => broadcast(JSON.stringify({ t: 'tick', s })));

// Music files dropped on the Dock icon or opened with the app
app.on('open-file', (e, p) => { e.preventDefault(); if (win && !win.webContents.isLoading()) send('files:open', [p]); else pendingFiles.push(p); });
pendingFiles.push(...process.argv.slice(1).filter((a) => AUDIO_RX.test(a)));

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
app.on('second-instance', (_e, argv) => {
  const ps = argv.filter((a) => AUDIO_RX.test(a));
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); if (ps.length) send('files:open', ps); }
});

app.whenReady().then(() => {
  registerProtocol();
  const ok = ['media', 'speaker-selection', 'audioCapture'];
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(ok.includes(perm)));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => ok.includes(perm));
  buildMenu();
  createWindow();
  app.on('activate', () => { if (!win) createWindow(); });
});
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { stopRemote(); if (oscSock) try { oscSock.close(); } catch {} });
