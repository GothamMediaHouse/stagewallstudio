// Selene Cue on iPhone / iPad / any browser: stands in for the desktop app's file and menu functions.
// Sounds and shows are kept in the browser's own storage (IndexedDB), so the app works with no computer and no internet.
/* global window, document, indexedDB, navigator */
(function () {
  if (window.sc) return; // inside the desktop app: preload.js already did this
  const listeners = {};
  const emit = (ch, ...a) => (listeners[ch] || []).forEach((fn) => fn(...a));
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const tmp = new Map(); // files dropped/picked this session, before storage finishes

  // ---- IndexedDB ----
  let dbP = null;
  function db() {
    if (!dbP) dbP = new Promise((res, rej) => {
      const r = indexedDB.open('selene-cue', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('files'); r.result.createObjectStore('shows'); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    return dbP;
  }
  async function idb(store, mode, fn) {
    const d = await db();
    return new Promise((res, rej) => {
      const tx = d.transaction(store, mode); const st = tx.objectStore(store);
      const req = fn(st);
      tx.oncomplete = () => res(req && req.result); tx.onerror = () => rej(tx.error);
    });
  }
  const idOf = (p) => (p && p.startsWith('idb:') ? p.slice(4).split('/')[0] : null);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  function storeFile(f) {
    const id = uid();
    tmp.set(id, f);
    idb('files', 'readwrite', (st) => st.put({ blob: f, name: f.name, type: f.type, added: Date.now() }, id)).catch((e) => console.warn('store', e));
    return `idb:${id}/${f.name}`;
  }
  function pick(multiple) {
    return new Promise((res) => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'audio/*,.wav,.aif,.aiff,.mp3,.m4a,.aac,.flac,.ogg,.caf'; inp.multiple = multiple;
      inp.style.display = 'none'; document.body.appendChild(inp);
      inp.onchange = () => { const out = [...inp.files].map(storeFile); inp.remove(); res(out); };
      // iOS gives no event on cancel; the promise just stays open, which is harmless
      inp.click();
    });
  }

  // ---- show list sheet ----
  function showSheet(title, html, wire) {
    let m = document.getElementById('webSheet');
    if (!m) { m = document.createElement('div'); m.id = 'webSheet'; m.className = 'modal'; document.body.appendChild(m); }
    m.innerHTML = `<div class="sheet"><div class="sheet-h"><h2>${title}</h2><button class="icon-btn" data-x title="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" stroke-width="2" fill="none"/></svg></button></div><div class="sheet-b">${html}</div></div>`;
    m.hidden = false;
    const close = () => { m.hidden = true; };
    m.onclick = (e) => { if (e.target === m || e.target.closest('[data-x]')) close(); };
    wire(m, close);
  }
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function listShows() {
    const d = await db();
    return new Promise((res) => {
      const out = []; const tx = d.transaction('shows'); const cur = tx.objectStore('shows').openCursor();
      cur.onsuccess = () => { const c = cur.result; if (c) { out.push({ key: c.key, name: c.value.name, saved: c.value.saved }); c.continue(); } else res(out.sort((a, b) => b.saved - a.saved)); };
    });
  }
  async function openDialog() {
    const shows = await listShows();
    showSheet('Open show', shows.length ? `<div class="showlist">${shows.map((s) => `<div class="showrow" data-k="${esc(s.key)}"><button class="sr-open"><b>${esc(s.name)}</b><small>Saved ${new Date(s.saved).toLocaleString()}</small></button><button class="ghost danger sr-del">Delete</button></div>`).join('')}</div>` : '<p class="hint">No saved shows on this device yet.</p>', (m, close) => {
      m.querySelectorAll('.showrow').forEach((r) => {
        r.querySelector('.sr-open').onclick = async () => { const v = await idb('shows', 'readonly', (st) => st.get(r.dataset.k)); close(); if (v) emit('show:opened', { path: 'show:' + r.dataset.k, show: v.show }); };
        r.querySelector('.sr-del').onclick = async () => { if (!window.confirm('Delete this show? Its sounds stay on the device.')) return; await idb('shows', 'readwrite', (st) => st.delete(r.dataset.k)); r.remove(); };
      });
    });
  }

  // ---- export / import: one .selenepack file with the show and every sound it uses ----
  const blobToB64 = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
  async function fileBlob(p) {
    const id = idOf(p); if (!id) return null;
    if (tmp.has(id)) return tmp.get(id);
    const v = await idb('files', 'readonly', (st) => st.get(id));
    return v ? v.blob : null;
  }
  const fileRefs = (s) => { const out = []; const cs = [...(s.cues || []), ...(s.lists || []).flatMap((l) => l.cues || [])]; for (const c of cs) { if (c.file) out.push(c.file); for (const f of c.files || []) out.push(f); } for (const b of s.banks || []) for (const p of b.pads || []) if (p.file) out.push(p.file); return out; };
  function usedPaths(show) {
    const out = new Set();
    for (const f of fileRefs(show)) if (f.path) out.add(f.path);
    return [...out].filter((p) => p.startsWith('idb:'));
  }
  async function exportShow(show) {
    try {
      const files = {};
      for (const p of usedPaths(show)) {
        const b = await fileBlob(p); if (!b) continue;
        files[p] = { name: p.split('/').slice(1).join('/'), type: b.type || '', data: await blobToB64(b) };
      }
      const pack = JSON.stringify({ app: 'selene-cue-pack', version: 1, exported: new Date().toISOString(), show, files });
      const fname = `${(show.name || 'Show').replace(/[\\/:*?"<>|]+/g, '-')}.selenepack`;
      const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.selene;
      if (h) { h.postMessage({ type: 'export', name: fname, data: pack }); return true; }
      const file = new File([pack], fname, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: show.name }); return true; }
      const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = fname; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
      return true;
    } catch (e) { if (e && e.name === 'AbortError') return true; console.warn('export', e); return false; }
  }
  const b64ToBlob = (s, type) => { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type }); };
  async function loadPack(text) {
    const pack = JSON.parse(text);
    let show = pack.show;
    if (pack.app === 'selene-cue') show = pack; // a plain show file
    if (!show || show.app !== 'selene-cue') throw new Error('Not a Selene Cue show');
    const map = {};
    for (const [oldPath, f] of Object.entries(pack.files || {})) {
      const blob = b64ToBlob(f.data, f.type || '');
      const file = new File([blob], f.name || 'sound', { type: f.type || '' });
      map[oldPath] = storeFile(file);
    }
    const fix = (o) => { if (o && o.file && map[o.file.path]) o.file.path = map[o.file.path]; };
    fileRefs(show).forEach((f) => { if (map[f.path]) f.path = map[f.path]; });
    const key = uid();
    await idb('shows', 'readwrite', (st) => st.put({ name: show.name, saved: Date.now(), show }, key));
    localStorage.setItem('selenecue-last', key);
    emit('show:opened', { path: 'show:' + key, show });
  }
  function importShow() {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.selenepack,.selene,application/json';
    inp.style.display = 'none'; document.body.appendChild(inp);
    inp.onchange = async () => { const f = inp.files[0]; inp.remove(); if (!f) return; try { await loadPack(await f.text()); } catch (e) { window.alert('That file could not be opened as a Selene Cue show.'); } };
    inp.click();
  }
  // the iPhone/iPad app calls this for lock-screen and headphone buttons, and to open a .selenepack it was handed
  window.seleneNative = (cmd, arg) => {
    if (cmd === 'open-pack' && arg) { loadPack(arg).catch(() => window.alert('That file could not be opened as a Selene Cue show.')); return; }
    emit('remote:cmd', { cmd });
  };

  window.sc = {
    web: true,
    libraryIndex: () => fetch('library/library.json').then((r) => r.json()).catch(() => ({})),
    readFile: async (p) => {
      if (p.startsWith('lib:')) { const r = await fetch('library/' + p.slice(4)); if (!r.ok) throw new Error('Missing'); return r.arrayBuffer(); }
      const id = idOf(p); if (!id) throw new Error('Not on this device');
      if (tmp.has(id)) return tmp.get(id).arrayBuffer();
      const v = await idb('files', 'readonly', (st) => st.get(id));
      if (!v) throw new Error('Missing');
      return v.blob.arrayBuffer();
    },
    exists: async (p) => { if (p.startsWith('lib:')) return true; const id = idOf(p); if (!id) return false; if (tmp.has(id)) return true; return !!(await idb('files', 'readonly', (st) => st.getKey(id))); },
    pickAudio: () => pick(true),
    locate: () => pick(false).then((a) => a[0] || null),
    openShowDialog: openDialog,
    openShowPath: async (p) => { const k = p.replace(/^show:/, ''); const v = await idb('shows', 'readonly', (st) => st.get(k)); if (v) emit('show:opened', { path: p, show: v.show }); },
    saveShow: async ({ path, show, saveAs, auto }) => {
      let key = path && path.startsWith('show:') && !saveAs ? path.slice(5) : null;
      if (!key && auto) key = uid();
      if (!key) { const n = window.prompt('Save show as', show.name || 'Untitled show'); if (!n) return null; show.name = n; key = uid(); }
      await idb('shows', 'readwrite', (st) => st.put({ name: show.name, saved: Date.now(), show: JSON.parse(JSON.stringify(show)) }, key));
      localStorage.setItem('selenecue-last', key);
      return 'show:' + key;
    },
    resolve: async ({ file }) => (file && (await window.sc.exists(file.path)) ? file.path : null),
    collect: async () => { window.alert('On iPhone and iPad, shows and their sounds are already kept together on the device.'); return null; },
    getPrefs: async () => { try { return JSON.parse(localStorage.getItem('selenecue-prefs') || '{}'); } catch { return {}; } },
    setPrefs: async (v) => { localStorage.setItem('selenecue-prefs', JSON.stringify(v)); return true; },
    info: async () => ({ version: document.documentElement.dataset.version || '', platform: 'web' }),
    confirmClose: async () => {},
    askUnsaved: async () => (window.confirm('This show has changes that are not saved. Save them first?') ? 'save' : 'discard'),
    reveal: async () => {},
    pathForFile: (f) => storeFile(f),
    oscListen: async () => ({ listening: false, error: 'Only in the Mac and Windows app' }),
    httpSend: async ({ url, method, body }) => {
      try { const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 4000); await fetch(url, { method: method || 'GET', mode: 'no-cors', body: method && method !== 'GET' && body ? body : undefined, signal: ac.signal }); clearTimeout(t); return { ok: true }; }
      catch (e) { return { error: e.name === 'AbortError' ? 'No answer' : 'Could not reach it (on iPhone and iPad, some devices only accept requests from the Mac app)' }; }
    },
    on: (ch, fn) => { (listeners[ch] = listeners[ch] || []).push(fn); },
    exportShow,
    importShow,
    // menu for the web version (the desktop app uses the real menu bar)
    menu: (cmd, arg) => emit('menu', cmd, arg),
  };

  // iPhone/iPad: play through the ringer/silent switch like a music app, and keep the screen awake during a show
  // also inside the native iOS app: WebKit plays Web Audio in its own process, so the app's AVAudioSession category alone does not get past the silent switch
  // Matt 2026-12-13: Spotify must keep playing, so "play over other apps" is the default ('auto' = how WebKit mixes);
  // turning it off gives 'playback': plays with the Silent switch on and in the background, but stops Spotify
  window.__applyAudioSession = () => { try { if (navigator.audioSession) navigator.audioSession.type = localStorage.getItem('selene-mix') === '0' ? 'playback' : 'auto'; } catch {} };
  window.__applyAudioSession();
  let wakeLock = null;
  const keepAwake = async () => { try { if (navigator.wakeLock && !document.hidden && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch {} };
  document.addEventListener('visibilitychange', keepAwake);
  window.addEventListener('pointerdown', keepAwake);

  // open the last show when the app starts
  window.addEventListener('DOMContentLoaded', () => {
    const last = localStorage.getItem('selenecue-last');
    if (last) setTimeout(() => window.sc.openShowPath('show:' + last), 50);
  });
  window.addEventListener('beforeunload', (e) => { if (document.getElementById('dirty')?.classList.contains('on')) { e.preventDefault(); e.returnValue = ''; } });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
