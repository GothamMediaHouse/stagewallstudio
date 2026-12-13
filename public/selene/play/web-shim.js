// Selene Play on iPhone / iPad / any browser: stands in for the desktop app's file functions.
// Songs and playlists are kept in the browser's own storage (IndexedDB), so it plays with no computer and no internet.
/* global window, document, indexedDB, navigator, localStorage */
(function () {
  if (window.sc) return; // inside the desktop app: preload.js already did this
  const listeners = {};
  const emit = (ch, ...a) => (listeners[ch] || []).forEach((fn) => fn(...a));
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const tmp = new Map(); // files picked this session, while they are still being stored

  let dbP = null;
  function db() {
    if (!dbP) dbP = new Promise((res, rej) => {
      const r = indexedDB.open('selene-play', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('files'); r.result.createObjectStore('kv'); };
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
    idb('files', 'readwrite', (st) => st.put({ blob: f, name: f.name, type: f.type, added: Date.now() }, id))
      .then(() => tmp.delete(id))
      .catch((e) => { console.warn('store', e); window.alert('This device is out of space for more music.'); });
    return `idb:${id}/${f.name}`;
  }
  async function blobOf(p) {
    const id = idOf(p); if (!id) throw new Error('Not on this device');
    if (tmp.has(id)) return tmp.get(id);
    const v = await idb('files', 'readonly', (st) => st.get(id));
    if (!v) throw new Error('Missing');
    return v.blob;
  }
  function pick() {
    return new Promise((res) => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'audio/*,.mp3,.m4a,.aac,.wav,.aif,.aiff,.flac,.ogg,.caf'; inp.multiple = true;
      inp.style.display = 'none'; document.body.appendChild(inp);
      inp.onchange = () => { const out = [...inp.files].map(storeFile); inp.remove(); res(out); };
      inp.click();
    });
  }

  window.sc = {
    web: true,
    loadLibrary: () => idb('kv', 'readonly', (st) => st.get('library')),
    saveLibrary: (v) => idb('kv', 'readwrite', (st) => st.put(v, 'library')),
    readFile: async (p, max) => { const b = await blobOf(p); return (max > 0 && b.size > max ? b.slice(0, max) : b).arrayBuffer(); },
    fileSize: async (p) => { try { return (await blobOf(p)).size; } catch { return 0; } },
    exists: async (p) => { const id = idOf(p); if (!id) return false; if (tmp.has(id)) return true; return !!(await idb('files', 'readonly', (st) => st.getKey(id))); },
    expand: async (paths) => paths,
    mediaUrl: async (p) => URL.createObjectURL(await blobOf(p)),
    forget: (p) => { const id = idOf(p); if (id) { tmp.delete(id); idb('files', 'readwrite', (st) => st.delete(id)).catch(() => {}); } },
    pickAudio: pick,
    getPrefs: async () => { try { return JSON.parse(localStorage.getItem('seleneplay-prefs') || '{}'); } catch { return {}; } },
    setPrefs: async (v) => { localStorage.setItem('seleneplay-prefs', JSON.stringify(v)); return true; },
    info: async () => ({ version: document.documentElement.dataset.version || '', platform: 'web' }),
    reveal: async () => {},
    pathForFile: (f) => storeFile(f),
    on: (ch, fn) => { (listeners[ch] = listeners[ch] || []).push(fn); },
  };

  // the iPhone/iPad app calls this for lock-screen and headphone buttons
  window.seleneNative = (cmd, ...a) => {
    if (cmd === 'osc') { emit('osc', a[0], a[1] || [], a[2] || 'native'); return; }
    if (['toggle', 'play', 'pause', 'next', 'stop'].includes(cmd)) emit('remote:cmd', { cmd });
  };

  // iPhone/iPad: play through the silent switch like a music app, and keep the screen awake while it plays
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; /* also inside the iOS app: Web Audio runs in WebKit's own process, so the native session alone isn't enough */ } catch {}
  let wakeLock = null;
  const keepAwake = async () => { try { if (navigator.wakeLock && !document.hidden && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch {} };
  document.addEventListener('visibilitychange', keepAwake);
  window.addEventListener('pointerdown', keepAwake);
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
