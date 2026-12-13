// Selene Voice: announcer app. Live "God mic", pre-recorded announcements, text-to-speech, timed calls.
// Main process: window, menus, show files (.selenevoice), audio files, speech rendering, OSC in/out,
// and the phone remote + HTTP API on the local network.
const { app, BrowserWindow, ipcMain, dialog, Menu, shell, session, systemPreferences } = require('electron');
const path = require('path');
const fs = require('fs');
const dgram = require('dgram');
const http = require('http');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');

const AUDIO_EXT = ['wav', 'aif', 'aiff', 'mp3', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'caf', 'webm'];
const SHOW_EXT = 'selenevoice';
let win = null;
let pendingOpen = null;
let forceQuit = false;

const prefsFile = () => path.join(app.getPath('userData'), 'prefs.json');
function readPrefs() { try { return JSON.parse(fs.readFileSync(prefsFile(), 'utf8')); } catch { return {}; } }
function writePrefs(p) { try { fs.mkdirSync(path.dirname(prefsFile()), { recursive: true }); fs.writeFileSync(prefsFile(), JSON.stringify(p, null, 2)); } catch {} }
const docsDir = () => path.join(app.getPath('documents'), 'Selene Voice');

function createWindow() {
  const b = readPrefs().bounds || {};
  win = new BrowserWindow({
    width: b.width || 1360, height: b.height || 860, x: b.x, y: b.y, minWidth: 1000, minHeight: 640,
    backgroundColor: '#0d0e10', title: 'Selene Voice',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  const saveBounds = () => { if (!win || win.isMinimized()) return; const p = readPrefs(); p.bounds = win.getBounds(); writePrefs(p); };
  win.on('resize', saveBounds); win.on('move', saveBounds);
  win.on('close', (e) => { if (forceQuit) return; e.preventDefault(); win.webContents.send('app:close-request'); });
  win.on('closed', () => { win = null; });
  win.webContents.on('did-finish-load', () => { if (pendingOpen) { openShowPath(pendingOpen); pendingOpen = null; } });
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
    const show = JSON.parse(fs.readFileSync(p, 'utf8'));
    addRecent(p);
    send('show:opened', { path: p, show });
  } catch (err) { dialog.showErrorBox('Could not open show', `${p}\n\n${err.message}`); }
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
        ...recent.map((p) => ({ label: path.basename(p, '.' + SHOW_EXT), sublabel: p, click: () => send('menu', 'open-path', p) })),
        { type: 'separator' }, { label: 'Clear Menu', click: () => { const pr = readPrefs(); pr.recent = []; writePrefs(pr); buildMenu(); } },
      ] : [{ label: 'No recent shows', enabled: false }] },
      { type: 'separator' },
      { label: 'Save', accelerator: 'CmdOrCtrl+S', click: cmd('save') },
      { label: 'Save As…', accelerator: 'CmdOrCtrl+Shift+S', click: cmd('save-as') },
      { label: 'Collect Show Into Folder…', click: cmd('collect') },
      { type: 'separator' },
      { label: 'Import Audio Files…', accelerator: 'CmdOrCtrl+I', click: cmd('add-files') },
      { label: 'Export As-Run Log…', click: cmd('export-log') },
      ...(isMac ? [] : [{ type: 'separator' }, { label: 'Settings…', accelerator: 'Ctrl+,', click: cmd('settings') }, { type: 'separator' }, { role: 'quit' }]),
    ] },
    { label: 'Edit', submenu: [
      { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: cmd('undo') },
      { label: 'Redo', accelerator: 'CmdOrCtrl+Shift+Z', click: cmd('redo') },
      { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
    ] },
    { label: 'Announce', submenu: [
      { label: 'New Spoken Announcement (text to speech)', accelerator: 'CmdOrCtrl+1', click: cmd('new-tts') },
      { label: 'Record New Announcement', accelerator: 'CmdOrCtrl+2', click: cmd('record') },
      { label: 'Import Audio Files…', accelerator: 'CmdOrCtrl+3', click: cmd('add-files') },
      { label: 'Make Show Calls…', accelerator: 'CmdOrCtrl+4', click: cmd('calls') },
      { type: 'separator' },
      { label: 'Talk (hold Space)', enabled: false },
      { label: 'Latch Talk On / Off', accelerator: 'CmdOrCtrl+T', click: cmd('latch') },
      { label: 'Play Chime', accelerator: 'CmdOrCtrl+J', click: cmd('chime') },
      { label: 'Stop All', accelerator: 'Escape', registerAccelerator: false, click: cmd('stop-all') },
      { type: 'separator' },
      { label: 'Show Mode (lock editing)', accelerator: 'CmdOrCtrl+L', click: cmd('toggle-lock') },
    ] },
    { label: 'View', submenu: [
      { label: 'Announcements', accelerator: 'CmdOrCtrl+Alt+1', click: cmd('view-ann') },
      { label: 'Schedule', accelerator: 'CmdOrCtrl+Alt+2', click: cmd('view-sched') },
      { label: 'As-Run Log', accelerator: 'CmdOrCtrl+Alt+3', click: cmd('view-log') },
      { type: 'separator' },
      { role: 'togglefullscreen' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
      ...(app.isPackaged ? [] : [{ type: 'separator' }, { role: 'toggleDevTools' }, { role: 'reload' }]),
    ] },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------- files ----------
ipcMain.handle('file:read', async (_e, p) => { const b = await fs.promises.readFile(p); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); });
ipcMain.handle('file:exists', (_e, p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
ipcMain.handle('dialog:audio', async (_e, multi = true) => {
  const r = await dialog.showOpenDialog(win, { title: 'Import audio', properties: multi ? ['openFile', 'multiSelections'] : ['openFile'], filters: [{ name: 'Audio', extensions: AUDIO_EXT }] });
  return r.canceled ? [] : r.filePaths;
});
const safeName = (s) => String(s || 'Recording').replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 80) || 'Recording';
ipcMain.handle('rec:save', async (_e, { name, data }) => {
  const dir = path.join(docsDir(), 'Recordings');
  await fs.promises.mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '.');
  const f = path.join(dir, `${safeName(name)} ${stamp}.wav`);
  await fs.promises.writeFile(f, Buffer.from(data));
  return f;
});
ipcMain.handle('show:open-dialog', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Open show', properties: ['openFile'], filters: [{ name: 'Selene Voice show', extensions: [SHOW_EXT] }] });
  if (r.canceled) return null;
  openShowPath(r.filePaths[0]); return r.filePaths[0];
});
ipcMain.handle('show:open-path', (_e, p) => { openShowPath(p); return p; });
const relFix = (show, dir) => { (show.announcements || []).forEach((a) => { if (a.file && a.file.path) a.file.rel = path.relative(dir, a.file.path).split(path.sep).join('/'); }); return show; };
ipcMain.handle('show:save', async (_e, { path: p, show, saveAs }) => {
  let target = p;
  if (!target || saveAs) {
    await fs.promises.mkdir(docsDir(), { recursive: true });
    const r = await dialog.showSaveDialog(win, { title: 'Save show', defaultPath: target || path.join(docsDir(), `${safeName(show.name || 'Untitled show')}.${SHOW_EXT}`), filters: [{ name: 'Selene Voice show', extensions: [SHOW_EXT] }] });
    if (r.canceled) return null;
    target = r.filePath;
  }
  const data = relFix(JSON.parse(JSON.stringify(show)), path.dirname(target));
  const tmp = target + '.tmp';
  await fs.promises.writeFile(tmp, JSON.stringify(data, null, 2));
  await fs.promises.rename(tmp, target);
  addRecent(target);
  return target;
});
ipcMain.handle('show:resolve', (_e, { showPath, file }) => {
  if (!file) return null;
  const ok = (p) => { try { return p && fs.statSync(p).isFile() ? p : null; } catch { return null; } };
  const dir = showPath ? path.dirname(showPath) : null;
  return ok(file.path) || (dir && file.rel && ok(path.resolve(dir, file.rel)))
    || (dir && file.path && ok(path.join(dir, 'Audio', path.basename(file.path)))) || (dir && file.path && ok(path.join(dir, path.basename(file.path)))) || null;
});
ipcMain.handle('show:collect', async (_e, { show }) => {
  const r = await dialog.showOpenDialog(win, { title: 'Pick an empty folder for the show', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled) return null;
  const dir = r.filePaths[0]; const audio = path.join(dir, 'Audio');
  await fs.promises.mkdir(audio, { recursive: true });
  const copy = JSON.parse(JSON.stringify(show)); const used = new Set(); let n = 0;
  for (const a of copy.announcements || []) {
    if (!a.file || !a.file.path) continue;
    let name = path.basename(a.file.path); const ext = path.extname(name); const base = path.basename(name, ext); let i = 2;
    while (used.has(name.toLowerCase())) name = `${base} ${i++}${ext}`;
    used.add(name.toLowerCase());
    try { await fs.promises.copyFile(a.file.path, path.join(audio, name)); a.file.path = path.join(audio, name); n++; } catch {}
  }
  const target = path.join(dir, `${safeName(copy.name || 'Show')}.${SHOW_EXT}`);
  await fs.promises.writeFile(target, JSON.stringify(relFix(copy, dir), null, 2));
  addRecent(target);
  return { path: target, show: copy, count: n };
});
ipcMain.handle('log:save', async (_e, { name, csv }) => {
  const r = await dialog.showSaveDialog(win, { title: 'Export as-run log', defaultPath: path.join(app.getPath('documents'), `${safeName(name)}.csv`), filters: [{ name: 'CSV', extensions: ['csv'] }] });
  if (r.canceled) return null;
  await fs.promises.writeFile(r.filePath, csv); return r.filePath;
});
ipcMain.handle('prefs:get', () => readPrefs().app || {});
ipcMain.handle('prefs:set', (_e, v) => { const p = readPrefs(); p.app = v; writePrefs(p); return true; });
ipcMain.handle('app:info', () => ({ version: app.getVersion(), platform: process.platform }));
ipcMain.handle('app:confirm-close', () => { forceQuit = true; app.quit(); });
ipcMain.handle('app:ask-unsaved', async () => {
  const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Save', "Don't Save", 'Cancel'], defaultId: 0, cancelId: 2, message: 'Save changes to this show?', detail: 'Your changes are lost if you don’t save them.' });
  return ['save', 'discard', 'cancel'][r.response];
});
ipcMain.handle('shell:reveal', (_e, p) => shell.showItemInFolder(p));
ipcMain.handle('mic:access', async () => {
  // macOS asks once for the microphone; this shows the system prompt early (at launch) instead of mid-show
  if (process.platform !== 'darwin') return 'granted';
  const st = systemPreferences.getMediaAccessStatus('microphone');
  if (st === 'granted') return st;
  if (st === 'not-determined') return (await systemPreferences.askForMediaAccess('microphone')) ? 'granted' : 'denied';
  return st;
});
ipcMain.handle('mic:open-settings', () => {
  if (process.platform === 'darwin') shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone');
  else shell.openExternal('ms-settings:privacy-microphone');
});

// ---------- text to speech: rendered to a WAV with the computer's own voices ----------
// Rendering (instead of speaking live) means speech goes to the chosen output, through the limiter and ducking,
// can have a chime in front, and starts instantly the next time.
const ttsDir = () => path.join(app.getPath('userData'), 'speech-cache');
function run(cmd, args, opts = {}) {
  return new Promise((res, rej) => execFile(cmd, args, { maxBuffer: 8 << 20, windowsHide: true, timeout: 60000, ...opts }, (err, out, errOut) => (err ? rej(new Error(String(errOut || err.message).trim())) : res(String(out)))));
}
let voiceList = null;
ipcMain.handle('tts:voices', async () => {
  if (voiceList) return voiceList;
  try {
    if (process.platform === 'darwin') {
      const out = await run('/usr/bin/say', ['-v', '?']);
      voiceList = out.split('\n').map((l) => l.match(/^(.+?)\s{2,}([a-z]{2,3}[_-][A-Za-z0-9_]+)\s+#/)).filter(Boolean)
        .map((m) => ({ id: m[1].trim(), name: m[1].trim(), lang: m[2].replace('_', '-') }));
    } else if (process.platform === 'win32') {
      const ps = 'Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo.Name + "|" + $_.VoiceInfo.Culture.Name }';
      const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
      voiceList = out.split(/\r?\n/).filter((l) => l.includes('|')).map((l) => { const [name, lang] = l.trim().split('|'); return { id: name, name: name.replace(/^Microsoft /, '').replace(/ Desktop$/, ''), lang }; });
    } else voiceList = [];
  } catch (e) { console.warn('voices', e.message); voiceList = []; }
  return voiceList;
});
ipcMain.handle('tts:render', async (_e, { text, voice, rate }) => {
  text = String(text || '').trim(); if (!text) throw new Error('Nothing to say');
  rate = Math.max(0.5, Math.min(2, +rate || 1));
  const key = crypto.createHash('sha1').update(JSON.stringify([process.platform, text, voice || '', rate])).digest('hex').slice(0, 20);
  await fs.promises.mkdir(ttsDir(), { recursive: true });
  const out = path.join(ttsDir(), key + '.wav');
  if (!fs.existsSync(out)) {
    const txt = path.join(ttsDir(), key + '.txt');
    await fs.promises.writeFile(txt, text, 'utf8');
    try {
      if (process.platform === 'darwin') {
        const args = ['-o', out, '--file-format=WAVE', '--data-format=LEI16@48000', '-r', String(Math.round(180 * rate)), '-f', txt];
        if (voice) args.unshift('-v', voice);
        await run('/usr/bin/say', args);
      } else if (process.platform === 'win32') {
        const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
        const ps = ['Add-Type -AssemblyName System.Speech;', '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;',
          voice ? `try { $s.SelectVoice(${q(voice)}) } catch {}` : '',
          `$s.Rate = ${Math.round(Math.max(-10, Math.min(10, (rate - 1) * 10)))};`,
          `$s.SetOutputToWaveFile(${q(out)});`, `$s.Speak([IO.File]::ReadAllText(${q(txt)}));`, '$s.Dispose()'].join(' ');
        await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
      } else throw new Error('Speech rendering needs macOS or Windows');
    } finally { fs.promises.unlink(txt).catch(() => {}); }
  }
  const b = await fs.promises.readFile(out);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
});

// ---------- OSC ----------
// In: /voice/... on UDP (Companion's generic OSC module, Selene Cue's network cues, QLab, a mixer).
// Out: messages on talk and announcement start/end, to duck music in Selene Cue or mute a stage mic on a desk.
function oscString(buf, i) { const end = buf.indexOf(0, i); const s = buf.toString('utf8', i, end < 0 ? buf.length : end); return [s, end < 0 ? buf.length : (end + 4) & ~3]; }
function parseOsc(buf) {
  const [addr, i0] = oscString(buf, 0);
  if (!addr.startsWith('/')) return null;
  const args = [];
  if (i0 < buf.length && buf[i0] === 44) { // ','
    let [tags, i] = oscString(buf, i0);
    for (const t of tags.slice(1)) {
      if (t === 'i') { args.push(buf.readInt32BE(i)); i += 4; }
      else if (t === 'f') { args.push(buf.readFloatBE(i)); i += 4; }
      else if (t === 's') { const [s, j] = oscString(buf, i); args.push(s); i = j; }
      else if (t === 'T') args.push(true); else if (t === 'F') args.push(false);
      else if (t === 'd') { args.push(buf.readDoubleBE(i)); i += 8; } else if (t === 'h') { args.push(Number(buf.readBigInt64BE(i))); i += 8; }
      else break;
    }
  }
  return { address: addr, args };
}
function oscPad(s) { const b = Buffer.from(s + '\0', 'utf8'); const n = (b.length + 3) & ~3; const o = Buffer.alloc(n); b.copy(o); return o; }
function buildOsc(address, args = []) {
  const parts = [oscPad(address)]; let tags = ',';
  const data = [];
  for (const a of args) {
    if (a && typeof a === 'object' && 'f' in a) { tags += 'f'; const b = Buffer.alloc(4); b.writeFloatBE(+a.f || 0); data.push(b); } // force a float
    else if (typeof a === 'number' && Number.isInteger(a)) { tags += 'i'; const b = Buffer.alloc(4); b.writeInt32BE(a); data.push(b); }
    else if (typeof a === 'number') { tags += 'f'; const b = Buffer.alloc(4); b.writeFloatBE(a); data.push(b); }
    else { tags += 's'; data.push(oscPad(String(a))); }
  }
  parts.push(oscPad(tags), ...data);
  return Buffer.concat(parts);
}
let oscSock = null;
const outSock = dgram.createSocket('udp4');
outSock.on('error', () => {});
ipcMain.handle('osc:listen', (_e, { on, port }) => new Promise((resolve) => {
  if (oscSock) { try { oscSock.close(); } catch {} oscSock = null; }
  if (!on) return resolve({ listening: false });
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  const handle = (msg) => {
    if (msg.toString('utf8', 0, 7) === '#bundle') {
      let i = 16; while (i + 4 <= msg.length) { const n = msg.readInt32BE(i); handle(msg.subarray(i + 4, i + 4 + n)); i += 4 + n; }
      return;
    }
    const m = parseOsc(msg); if (m) send('osc', m);
  };
  sock.on('message', handle);
  sock.on('error', (err) => { resolve({ listening: false, error: err.code === 'EADDRINUSE' ? `Port ${port} is in use` : err.message }); try { sock.close(); } catch {} if (oscSock === sock) oscSock = null; });
  sock.bind(port, () => { oscSock = sock; resolve({ listening: true, port }); });
}));
ipcMain.on('osc:send', (_e, { host, port, address, args }) => {
  if (!host || !port || !address || !String(address).startsWith('/')) return;
  try { outSock.send(buildOsc(address, args || []), +port, host); } catch (e) { console.warn('osc send', e.message); }
});

// ---------- phone remote + HTTP API ----------
// http://<computer>:<port>/?k=<pin> is a remote for phones and tablets; /api/... is for Companion's generic HTTP module.
const WebSocket = require('ws');
const RENDERER = path.join(__dirname, 'renderer');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json' };
let remote = { server: null, wss: null, port: 0, pin: '', state: null, error: null };
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push({ name, address: a.address });
  const rank = (n) => (/^(en|eth|wlan|Wi-Fi|Ethernet)/i.test(n) ? 0 : /^(utun|tailscale|ts|bridge|vmnet|docker|veth)/i.test(n) ? 2 : 1);
  return out.sort((a, b) => rank(a.name) - rank(b.name));
}
function remoteInfo() {
  const host = os.hostname().replace(/\.local$/i, '');
  const urls = remote.server ? [...lanAddresses().map((a) => `http://${a.address}:${remote.port}/?k=${remote.pin}`), `http://${host}.local:${remote.port}/?k=${remote.pin}`] : [];
  return { on: !!remote.server, port: remote.port, pin: remote.pin, urls, clients: remote.wss ? remote.wss.clients.size : 0, error: remote.error };
}
function stopRemote() {
  if (remote.wss) { for (const c of remote.wss.clients) c.terminate(); remote.wss.close(); }
  if (remote.server) remote.server.close();
  remote.server = null; remote.wss = null;
}
function startRemote({ port, pin }) {
  stopRemote();
  remote.error = null; remote.pin = pin || String(crypto.randomInt(1000, 10000));
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x');
      const p = decodeURIComponent(u.pathname);
      if (p.startsWith('/api/')) {
        // Companion: GET http://host:port/api/play/3?k=PIN  (also /api/stop, /api/talk/on|off|toggle, /api/chime, /api/say?text=...)
        if (u.searchParams.get('k') !== remote.pin) { res.writeHead(401, { 'Content-Type': 'application/json' }); return res.end('{"ok":false,"error":"PIN"}'); }
        const parts = p.slice(5).split('/').filter(Boolean);
        const args = parts.slice(1);
        if (u.searchParams.get('text')) args.push(u.searchParams.get('text'));
        send('remote:cmd', { cmd: parts[0] || '', args, via: 'HTTP' });
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        return res.end(JSON.stringify({ ok: true, state: remote.state ? { talking: remote.state.talking, playing: remote.state.playing } : null }));
      }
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
      ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; });
      if (remote.state) ws.send(JSON.stringify({ t: 'state', s: remote.state }));
      ws.on('message', (data) => { let m; try { m = JSON.parse(data); } catch { return; } if (m && typeof m.cmd === 'string') send('remote:cmd', { cmd: m.cmd, args: Array.isArray(m.args) ? m.args : [], via: 'Remote' }); });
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
ipcMain.handle('remote:qr', async (_e, text) => require('qrcode').toDataURL(text, { margin: 1, width: 220 }));
ipcMain.on('remote:state', (_e, s) => {
  remote.state = s; if (!remote.wss) return;
  const msg = JSON.stringify({ t: 'state', s });
  for (const c of remote.wss.clients) if (c.readyState === 1) c.send(msg);
});

// ---------- app lifecycle ----------
app.on('open-file', (e, p) => { e.preventDefault(); if (win && !win.webContents.isLoading()) openShowPath(p); else pendingOpen = p; });
const argShow = process.argv.find((a) => a.endsWith('.' + SHOW_EXT));
if (argShow) pendingOpen = argShow;
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', (_e, argv) => {
  const p = argv.find((a) => a.endsWith('.' + SHOW_EXT));
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); if (p) openShowPath(p); }
});
app.whenReady().then(() => {
  const allow = ['media', 'midi', 'midiSysex', 'speaker-selection'];
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(allow.includes(perm)));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => allow.includes(perm));
  buildMenu();
  createWindow();
  app.on('activate', () => { if (!win) createWindow(); });
});
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { stopRemote(); if (oscSock) try { oscSock.close(); } catch {} });
