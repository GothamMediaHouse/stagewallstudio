// Selene Voice on iPhone / iPad / any browser: stands in for the desktop app's file and menu functions.
// Sounds, recordings and shows are kept in the browser's own storage (IndexedDB): no computer or internet needed.
/* global window, document, indexedDB, navigator, localStorage */
(function () {
  if (window.sc) return; // inside the desktop app: preload.js already did this
  const listeners = {};
  const emit = (ch, ...a) => (listeners[ch] || []).forEach((fn) => fn(...a));
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const tmp = new Map();
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let dbP = null;
  function db() {
    if (!dbP) dbP = new Promise((res, rej) => {
      const r = indexedDB.open('selene-voice', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('files'); r.result.createObjectStore('shows'); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    return dbP;
  }
  async function idb(store, mode, fn) {
    const d = await db();
    return new Promise((res, rej) => { const tx = d.transaction(store, mode); const req = fn(tx.objectStore(store)); tx.oncomplete = () => res(req && req.result); tx.onerror = () => rej(tx.error); });
  }
  const idOf = (p) => (p && p.startsWith('idb:') ? p.slice(4).split('/')[0] : null);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  function storeFile(f) {
    const id = uid(); tmp.set(id, f);
    idb('files', 'readwrite', (st) => st.put({ blob: f, name: f.name, type: f.type, added: Date.now() }, id)).catch((e) => console.warn('store', e));
    return `idb:${id}/${f.name}`;
  }
  function pick(multiple, accept = 'audio/*,.wav,.aif,.aiff,.mp3,.m4a,.aac,.flac,.ogg,.caf') {
    return new Promise((res) => {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = accept; inp.multiple = multiple; inp.style.display = 'none';
      document.body.appendChild(inp);
      inp.onchange = () => { const out = [...inp.files].map(storeFile); inp.remove(); res(out); };
      inp.click();
    });
  }
  async function fileBlob(p) { const id = idOf(p); if (!id) return null; if (tmp.has(id)) return tmp.get(id); const v = await idb('files', 'readonly', (st) => st.get(id)); return v ? v.blob : null; }

  function sheet(title, html, wire) {
    let m = document.getElementById('webSheet');
    if (!m) { m = document.createElement('div'); m.id = 'webSheet'; m.className = 'modal'; document.body.appendChild(m); }
    m.innerHTML = `<div class="sheet narrow"><div class="sheet-h"><h2>${title}</h2><button class="icon-btn" data-x><svg><use href="#i-x"/></svg></button></div><div class="sheet-b">${html}</div></div>`;
    m.hidden = false;
    const close = () => { m.hidden = true; };
    m.onclick = (e) => { if (e.target === m || e.target.closest('[data-x]')) close(); };
    wire(m, close);
  }
  async function listShows() {
    const d = await db();
    return new Promise((res) => { const out = []; const cur = d.transaction('shows').objectStore('shows').openCursor(); cur.onsuccess = () => { const c = cur.result; if (c) { out.push({ key: c.key, name: c.value.name, saved: c.value.saved }); c.continue(); } else res(out.sort((a, b) => b.saved - a.saved)); }; });
  }
  async function openDialog() {
    const shows = await listShows();
    sheet('Open show', shows.length ? `<div class="showlist">${shows.map((s) => `<div class="showrow" data-k="${esc(s.key)}"><button class="sr-open"><b>${esc(s.name)}</b><small>Saved ${new Date(s.saved).toLocaleString()}</small></button><button class="btn danger sr-del">Delete</button></div>`).join('')}</div>` : '<p class="hint">No saved shows on this device yet.</p>', (m, close) => {
      m.querySelectorAll('.showrow').forEach((r) => {
        r.querySelector('.sr-open').onclick = async () => { const v = await idb('shows', 'readonly', (st) => st.get(r.dataset.k)); close(); if (v) { localStorage.setItem('selenevoice-last', r.dataset.k); emit('show:opened', { path: 'show:' + r.dataset.k, show: v.show }); } };
        r.querySelector('.sr-del').onclick = async () => { if (!window.confirm('Delete this show? Its sounds stay on the device.')) return; await idb('shows', 'readwrite', (st) => st.delete(r.dataset.k)); r.remove(); };
      });
    });
  }

  // one .selenevoicepack file = the show + every recording and sound it uses (to move it to another device)
  const blobToB64 = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
  const b64ToBlob = (s, type) => { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type }); };
  async function exportShow(show) {
    try {
      const files = {};
      for (const a of show.announcements || []) {
        const p = a.file && a.file.path; if (!p || files[p]) continue;
        const b = await fileBlob(p); if (b) files[p] = { name: p.split('/').slice(1).join('/'), type: b.type || '', data: await blobToB64(b) };
      }
      const pack = JSON.stringify({ app: 'selene-voice-pack', version: 1, exported: new Date().toISOString(), show, files });
      const fname = `${(show.name || 'Show').replace(/[\\/:*?"<>|]+/g, '-')}.selenevoicepack`;
      const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.selene;
      if (h) { h.postMessage({ kind: 'export', name: fname, data: pack }); return true; }
      const file = new File([pack], fname, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: show.name }); return true; }
      download(file, fname);
      return true;
    } catch (e) { if (e && e.name === 'AbortError') return true; console.warn('export', e); return false; }
  }
  function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000); }
  async function loadPack(text) {
    const pack = JSON.parse(text);
    const show = pack.app === 'selene-voice' ? pack : pack.show;
    if (!show || show.app !== 'selene-voice') throw new Error('Not a Selene Voice show');
    const map = {};
    for (const [oldPath, f] of Object.entries(pack.files || {})) map[oldPath] = storeFile(new File([b64ToBlob(f.data, f.type || '')], f.name || 'sound', { type: f.type || '' }));
    (show.announcements || []).forEach((a) => { if (a.file && map[a.file.path]) a.file.path = map[a.file.path]; });
    const key = uid();
    await idb('shows', 'readwrite', (st) => st.put({ name: show.name, saved: Date.now(), show }, key));
    localStorage.setItem('selenevoice-last', key);
    emit('show:opened', { path: 'show:' + key, show });
  }
  function importShow() {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.selenevoicepack,.selenevoice,application/json'; inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.onchange = async () => { const f = inp.files[0]; inp.remove(); if (!f) return; try { await loadPack(await f.text()); } catch (e) { window.alert('That file could not be opened as a Selene Voice show.'); } };
    inp.click();
  }
  window.seleneNative = (cmd, arg) => {
    if (cmd === 'open-pack' && arg) { loadPack(arg).catch(() => window.alert('That file could not be opened as a Selene Voice show.')); return; }
    emit('remote:cmd', { cmd, args: arg ? [arg] : [], via: 'Device' });
  };

  window.sc = {
    web: true,
    readFile: async (p) => { const b = await fileBlob(p); if (!b) throw new Error('Not on this device'); return b.arrayBuffer(); },
    exists: async (p) => !!(await fileBlob(p)),
    pickAudio: (multi = true) => pick(multi),
    saveRecording: async (name, data) => storeFile(new File([data], `${String(name || 'Recording').replace(/[\\/:*?"<>|]+/g, '-')}.wav`, { type: 'audio/wav' })),
    openShowDialog: openDialog,
    openShowPath: async (p) => { const k = p.replace(/^show:/, ''); const v = await idb('shows', 'readonly', (st) => st.get(k)); if (v) emit('show:opened', { path: p, show: v.show }); },
    saveShow: async ({ path, show, saveAs, auto }) => {
      let key = path && path.startsWith('show:') && !saveAs ? path.slice(5) : null;
      if (!key && auto) key = uid();
      if (!key) { const n = window.prompt('Save show as', show.name || 'Untitled show'); if (!n) return null; show.name = n; key = uid(); }
      await idb('shows', 'readwrite', (st) => st.put({ name: show.name, saved: Date.now(), show: JSON.parse(JSON.stringify(show)) }, key));
      localStorage.setItem('selenevoice-last', key);
      return 'show:' + key;
    },
    resolve: async ({ file }) => (file && (await window.sc.exists(file.path)) ? file.path : null),
    collect: async () => { window.alert('On iPhone, iPad and in the browser, shows and their sounds are already kept together.'); return null; },
    saveLog: async ({ name, csv }) => { download(new Blob([csv], { type: 'text/csv' }), `${name}.csv`); return name; },
    getPrefs: async () => { try { return JSON.parse(localStorage.getItem('selenevoice-prefs') || '{}'); } catch { return {}; } },
    setPrefs: async (v) => { localStorage.setItem('selenevoice-prefs', JSON.stringify(v)); return true; },
    info: async () => ({ version: document.documentElement.dataset.version || '', platform: 'web' }),
    confirmClose: async () => {},
    askUnsaved: async () => 'discard',
    reveal: async () => {},
    pathForFile: (f) => storeFile(f),
    oscListen: async () => ({ listening: false, error: 'Only in the Mac and Windows app' }),
    on: (ch, fn) => { (listeners[ch] = listeners[ch] || []).push(fn); },
    exportShow, importShow,
    menu: (cmd, arg) => emit('menu', cmd, arg),
  };

  // iPhone/iPad: play and record like a PA app, through the silent switch, and keep the screen awake.
  // Also inside the native app: Web Audio runs in WebKit's own process, so the app's AVAudioSession alone isn't enough.
  try { if (navigator.audioSession) navigator.audioSession.type = 'play-and-record'; } catch {}
  let wakeLock = null;
  const keepAwake = async () => { try { if (navigator.wakeLock && !document.hidden && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch {} };
  document.addEventListener('visibilitychange', keepAwake);
  window.addEventListener('pointerdown', keepAwake);
  window.addEventListener('DOMContentLoaded', () => { const last = localStorage.getItem('selenevoice-last'); if (last) setTimeout(() => window.sc.openShowPath('show:' + last), 50); });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
