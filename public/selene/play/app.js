// Selene Play: walk-in and background music. Playlists, automatic crossfades, and ducking under a mic.
/* global window, document, navigator, localStorage */
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const sc = window.sc;
  const { Player, gainToDb } = window.SPlay;
  const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const fmt = (s) => { if (!isFinite(s) || s < 0) s = 0; s = Math.floor(s + 0.0001); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
  const fmtLong = (s) => { s = Math.round(s || 0); const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h ? `${h} h ${m} min` : `${m} min`; };
  const baseName = (p) => String(p || '').split(/[\\/]/).pop().replace(/\.[a-z0-9]{2,5}$/i, '');

  // ---------- library (saved automatically) ----------
  const DEF = () => ({
    app: 'selene-play', version: 1,
    tracks: {},
    lists: [{ id: uid(), name: 'Walk-in', items: [] }],
    sel: null,
    mix: { xfade: 4, fadeLen: 6, trim: true, even: true, evenTarget: -16, shuffle: false, repeat: true },
    duck: { on: false, th: -38, depth: -15, rel: 2 },
    sched: { startOn: false, start: '18:30', fadeOn: false, fade: '19:30', fadeLen: 10 },
    master: 0, talkMode: 'hold',
  });
  let lib = DEF();
  let prefs = {}; // this device only: output, mic, remote, osc
  let saveT = null;
  const save = () => { clearTimeout(saveT); saveT = setTimeout(() => sc.saveLibrary(JSON.parse(JSON.stringify(lib))).catch((e) => console.warn('save', e)), 600); };
  const savePrefs = () => sc.setPrefs(prefs);

  const listById = (id) => lib.lists.find((l) => l.id === id);
  const selList = () => listById(lib.sel) || lib.lists[0];
  const trackOf = (it) => (it ? lib.tracks[it.t] : null);
  const itemIn = (list, k) => (list ? list.items.find((i) => i.k === k) : null);
  const titleOf = (t) => (t ? t.title || t.name || baseName(t.path) : '');

  function bounds(t, audio) {
    const dur = (t && t.duration) || (audio && isFinite(audio.duration) ? audio.duration : 0);
    if (!t || !lib.mix.trim || !t.analysed) return { start: 0, end: dur };
    const start = clamp(t.silStart || 0, 0, Math.max(0, dur - 1));
    let end = t.silEnd > start + 1 ? Math.min(t.silEnd, dur || t.silEnd) : dur;
    if (end <= start) end = dur;
    return { start, end };
  }
  function gainFor(t) {
    if (!t || !lib.mix.even || !t.analysed || !isFinite(t.loud) || t.loud < -60) return 0;
    let g = (lib.mix.evenTarget ?? -16) - t.loud;
    g = clamp(g, -14, 8);
    if (isFinite(t.peak)) g = Math.min(g, -0.5 - t.peak); // never push a song into clipping
    return Math.round(g * 10) / 10;
  }
  const playLen = (t) => { const b = bounds(t); return Math.max(0, b.end - b.start); };

  // ---------- playback ----------
  const P = new Player();
  const pb = { state: 'stopped', deck: null, listId: null, k: null, cursor: null, override: null, order: {}, seq: 0, stopAfter: false, busy: false };
  P.decks.forEach((d) => {
    d.onEnded = (deck) => { if (deck === pb.deck && pb.state === 'playing') onSongEnd(); };
    d.onError = (deck) => { if (deck === pb.deck && pb.state === 'playing') { toast(`Couldn't play “${titleOf(deck.track)}”. Skipping it.`); markMissing(deck.track); onSongEnd(); } };
  });

  // the order songs play in: list order, or a shuffled order kept per playlist
  function sequence(list) {
    if (!list) return [];
    if (!lib.mix.shuffle) return list.items.map((i) => i.k);
    let o = pb.order[list.id];
    const keys = new Set(list.items.map((i) => i.k));
    if (!o || o.length !== keys.size || o.some((k) => !keys.has(k))) {
      const have = o ? o.filter((k) => keys.has(k)) : [];
      const add = [...keys].filter((k) => !have.includes(k));
      o = have.length ? [...have, ...shuffle(add)] : shuffle([...keys]);
      pb.order[list.id] = o;
    }
    return o;
  }
  function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  // what plays after `fromK` in a playlist (null = the end)
  function nextAfter(list, fromK, { wrap = lib.mix.repeat } = {}) {
    if (!list || !list.items.length) return null;
    if (pb.override && itemIn(list, pb.override) && pb.override !== fromK) return pb.override;
    const seq = sequence(list);
    const playable = (k) => { const t = trackOf(itemIn(list, k)); return t && !t.missing; };
    let i = fromK ? seq.indexOf(fromK) : -1;
    for (let n = 0; n < seq.length; n++) {
      i++;
      if (i >= seq.length) {
        if (!wrap && fromK) return null;
        i = 0;
        if (lib.mix.shuffle && fromK) { pb.order[list.id] = shuffle(seq.slice()); return nextAfter(list, null, { wrap }); }
      }
      if (playable(seq[i])) return seq[i];
    }
    return null;
  }
  function upNext() {
    if (pb.state === 'playing' || pb.state === 'paused' || pb.state === 'fading') {
      if (pb.stopAfter) return null;
      return nextAfter(listById(pb.listId), pb.k);
    }
    const list = selList();
    if (pb.override && itemIn(list, pb.override)) return pb.override;
    if (pb.cursor && pb.cursor.listId === list.id && itemIn(list, pb.cursor.k)) return pb.cursor.k;
    return nextAfter(list, null);
  }

  async function startItem(listId, k, { xfade = 0, fadeIn = 0 } = {}) {
    const list = listById(listId); const it = itemIn(list, k); const t = trackOf(it);
    if (!t) return false;
    const seq = ++pb.seq;
    const old = pb.deck;
    const deck = P.decks.find((d) => d !== old) || P.decks[0];
    deck.stopNow();
    deck.track = t;
    let url;
    try {
      url = await sc.mediaUrl(t.path);
      const b = bounds(t);
      await deck.load(url, b.start);
      if (seq !== pb.seq) return false;
    } catch (e) {
      if (seq !== pb.seq) return false;
      console.warn('load', e);
      markMissing(t);
      toast(`Couldn't open “${titleOf(t)}”. Is the file still there?`);
      const nk = nextAfter(list, k);
      if (nk && nk !== k && pb._skips++ < 8) return startItem(listId, nk, { xfade, fadeIn });
      pb._skips = 0;
      return false;
    }
    pb._skips = 0;
    if (!t.duration && isFinite(deck.audio.duration)) { t.duration = deck.audio.duration; save(); }
    deck.setTrim(gainFor(t));
    // a crossfade never runs longer than what is left of the old song, or half the new one
    let xf = xfade;
    if (old && old.playing) {
      const ob = bounds(old.track, old.audio);
      xf = Math.min(xf, Math.max(0.05, ob.end - old.time), Math.max(0.3, playLen(t) / 2));
    }
    try { await deck.start(old && old.playing ? Math.max(0.05, xf) : fadeIn); } catch (e) {
      toast('The browser blocked playback. Press Play again.'); console.warn(e); return false;
    }
    if (old && old !== deck) {
      const leaving = old;
      leaving.fade(0, Math.max(0.05, xf), 'out').then(() => { if (pb.deck !== leaving) leaving.stopNow(); });
    }
    pb.deck = deck; pb.listId = listId; pb.k = k; pb.state = 'playing';
    if (pb.override === k) pb.override = null;
    it.played = true;
    pb.cursor = null;
    pb.advancing = false;
    save(); renderAll(); sendState();
    return true;
  }

  function onSongEnd() {
    if (pb.advancing) return;
    const list = listById(pb.listId);
    const nk = pb.stopAfter ? null : nextAfter(list, pb.k);
    if (nk) { pb.advancing = true; startItem(pb.listId, nk, { xfade: 0 }); return; }
    finishStop();
  }
  function finishStop() {
    const list = listById(pb.listId);
    const was = pb.k;
    P.decks.forEach((d) => d.stopNow());
    pb.state = 'stopped'; pb.deck = null;
    if (pb.stopAfter) { pb.stopAfter = false; $('#stopAfter').checked = false; }
    const nk = list ? nextAfter(list, was) : null;
    pb.cursor = nk ? { listId: list.id, k: nk } : null;
    pb.k = null;
    renderAll(); sendState();
  }

  async function play() {
    await P.resume();
    if (pb.state === 'paused') return resume();
    if (pb.state === 'playing') return;
    const list = selList();
    const k = upNext();
    if (!k) { if (!list.items.length) toast('Add some music first.'); return; }
    await startItem(list.id, k, { fadeIn: 0.6 });
  }
  function pause() {
    if (pb.state !== 'playing' || !pb.deck) return;
    const d = pb.deck; pb.state = 'paused';
    P.decks.forEach((x) => { if (x !== d) x.stopNow(); });
    d.fade(0, 0.25, 'out').then(() => { if (pb.state === 'paused' && pb.deck === d) d.audio.pause(); });
    renderAll(); sendState();
  }
  async function resume() {
    if (pb.state !== 'paused' || !pb.deck) return;
    await P.resume();
    pb.state = 'playing';
    try { await pb.deck.audio.play(); } catch {}
    pb.deck.fade(1, 0.35, 'in');
    renderAll(); sendState();
  }
  const toggle = () => (pb.state === 'playing' ? pause() : play());
  async function next() {
    if (pb.state === 'stopped' || pb.state === 'fading') { if (pb.state === 'fading') return; const k = upNext(); if (k) { const l = selList(); return startItem(l.id, k, { fadeIn: 0.3 }); } return; }
    const list = listById(pb.listId);
    const nk = nextAfter(list, pb.k, { wrap: true });
    if (!nk) return fadeOut();
    if (pb.state === 'paused') { pb.deck.stopNow(); pb.deck = null; pb.state = 'stopped'; return startItem(pb.listId, nk, { fadeIn: 0.3 }); }
    pb.advancing = true;
    return startItem(pb.listId, nk, { xfade: Math.max(1, lib.mix.xfade || 0) });
  }
  function fadeOut(len) {
    if (!pb.deck || pb.state === 'stopped') return;
    len = len || lib.mix.fadeLen || 6;
    if (pb.state === 'paused') return finishStop();
    pb.state = 'fading';
    const d = pb.deck; const seq = pb.seq;
    P.decks.forEach((x) => { if (x !== d) x.fade(0, Math.min(len, 1)); });
    d.fade(0, len, 'smooth').then(() => { if (pb.seq === seq && pb.state === 'fading') finishStop(); });
    renderAll(); sendState();
  }
  function stop() {
    if (pb.state === 'stopped') return;
    pb.seq++;
    P.decks.forEach((d) => d.fade(0, 0.12));
    setTimeout(finishStop, 140);
  }
  async function playNow(listId, k) {
    await P.resume();
    if (pb.state === 'playing' || pb.state === 'fading') { pb.advancing = true; return startItem(listId, k, { xfade: Math.max(1, lib.mix.xfade || 0) }); }
    if (pb.deck) { pb.deck.stopNow(); pb.deck = null; }
    return startItem(listId, k, { fadeIn: 0.3 });
  }

  // ---------- the clock: auto crossfade, schedule, meters, ducking ----------
  let lastSecond = -1;
  function tick() {
    const d = pb.deck;
    if (d && pb.state === 'playing' && !pb.advancing && d.track) {
      const b = bounds(d.track, d.audio);
      const rem = b.end - d.time;
      const xf = lib.mix.xfade || 0;
      if (b.end > 0 && d.audio.readyState >= 2) {
        if (pb.stopAfter) {
          if (rem <= 0.6 && !pb._endFade) { pb._endFade = true; fadeOut(Math.max(0.1, Math.min(0.6, rem))); }
        } else if (xf > 0 && rem <= xf) {
          const nk = nextAfter(listById(pb.listId), pb.k);
          if (nk) { pb.advancing = true; startItem(pb.listId, nk, { xfade: xf }); } else if (rem <= 0.6) { pb.advancing = true; fadeOut(Math.max(0.1, rem)); }
        } else if (rem <= 0.04 && b.end < (d.audio.duration || Infinity) - 0.05) {
          onSongEnd(); // trimmed end reached (no crossfade)
        }
      }
    } else pb._endFade = false;
    duckTick();
    const now = new Date();
    if (now.getSeconds() !== lastSecond) { lastSecond = now.getSeconds(); clockTick(now); }
  }
  setInterval(tick, 40);

  function clockTick(now) {
    $('#clock').textContent = now.toTimeString().slice(0, 8);
    const hm = now.toTimeString().slice(0, 5);
    const s = lib.sched;
    if (now.getSeconds() === 0) {
      if (s.startOn && s.start === hm && pb.state !== 'playing') { toast(`Starting at ${hm}`); play(); }
      if (s.fadeOn && s.fade === hm && (pb.state === 'playing' || pb.state === 'paused')) { toast(`Fading out at ${hm}`); fadeOut(s.fadeLen || 10); }
    }
    // countdown to the next scheduled event
    const line = [];
    const until = (t) => { const [h, m] = t.split(':').map(Number); const x = new Date(now); x.setHours(h, m, 0, 0); if (x <= now) x.setDate(x.getDate() + 1); return (x - now) / 1000; };
    if (s.startOn && pb.state !== 'playing') line.push(`Starts ${s.start} · ${fmt(until(s.start))}`);
    if (s.fadeOn && pb.state !== 'stopped') line.push(`Fades ${s.fade} · ${fmt(until(s.fade))}`);
    $('#schedLine').textContent = line[0] || '';
    sendTick();
  }

  // ---------- ducking ----------
  // Several things can duck the music at once (Talk button, the mic, Companion, Selene Voice): it stays down
  // while any of them is active, as far as the deepest one asks.
  const duck = { talk: false, latched: false, osc: false, lastAbove: -1e9, mic: -Infinity, active: false, depth: 0, remote: new Map(), label: '' };
  function duckTick() {
    const now = performance.now();
    if (P.mic) {
      duck.mic = P.micLevelDb();
      if (lib.duck.on && duck.mic > lib.duck.th) duck.lastAbove = now;
    }
    const micDuck = lib.duck.on && P.mic && now - duck.lastAbove < (lib.duck.rel || 2) * 1000;
    const local = duck.talk || duck.latched || duck.osc || !!micDuck;
    let depth = local ? lib.duck.depth : 0; let who = local ? '' : null;
    for (const [k, r] of duck.remote) {
      if (r.until < now) { duck.remote.delete(k); continue; } // no heartbeat for 3 s: a crashed sender never leaves the music down
      if (who === null) who = r.name;
      depth = Math.min(depth, r.depth);
    }
    const on = local || duck.remote.size > 0;
    const label = on ? `Ducking ${depth} dB${who ? ` · ${who}` : ''}` : lib.duck.on ? 'Listening' : 'Off';
    if (on !== duck.active || (on && depth !== duck.depth)) {
      const was = duck.active;
      duck.active = on; duck.depth = depth;
      P.setDuck(on, depth, on ? 0.3 : 1.0);
      document.body.classList.toggle('ducked', on);
      if (was !== on) sendTick();
    }
    if (label !== duck.label) { duck.label = label; $('#duckState').textContent = label; }
  }
  function remoteDuck(src, on, depthDb, name) {
    if (on) duck.remote.set(src, { until: performance.now() + 3000, depth: -Math.abs(depthDb || 14), name });
    else duck.remote.delete(src);
  }
  async function setMic() {
    if (!lib.duck.on) { P.closeMic(); $('#duckState').textContent = 'Off'; return; }
    try { await P.openMic(prefs.mic || ''); $('#duckState').textContent = 'Listening'; listDevices(); } catch (e) {
      console.warn('mic', e);
      $('#duckState').textContent = 'No mic: allow microphone access';
      toast('Selene Play needs microphone access for ducking.');
    }
  }
  function talk(on) { duck.talk = on; $('#talkBtn').classList.toggle('on', on || duck.latched); }
  function latch(on) { duck.latched = on; $('#talkBtn').classList.toggle('on', on || duck.talk); $('#talkWord').textContent = on ? 'Talking' : 'Talk'; }

  // ---------- adding music ----------
  const AUDIO_RX = /\.(mp3|m4a|aac|wav|aif|aiff|flac|ogg|opus|caf|webm|mp4)$/i;
  async function addPaths(paths, list = selList(), at = null) {
    if (!paths || !paths.length) return;
    paths = await sc.expand(paths);
    paths = paths.filter((p) => AUDIO_RX.test(p) || p.startsWith('idb:'));
    if (!paths.length) { toast('No music files there.'); return; }
    const byPath = new Map(Object.values(lib.tracks).map((t) => [t.path, t]));
    const items = paths.map((p) => {
      let t = byPath.get(p);
      if (!t) { t = { id: uid(), path: p, name: baseName(p.split('/').pop()), analysed: false }; lib.tracks[t.id] = t; byPath.set(p, t); queueAnalyse(t.id); }
      return { k: uid(), t: t.id, played: false };
    });
    if (at == null) list.items.push(...items); else list.items.splice(at, 0, ...items);
    save(); renderAll(); sendState();
    toast(`Added ${items.length} song${items.length === 1 ? '' : 's'} to ${list.name}`);
  }
  async function addFiles() { addPaths(await sc.pickAudio()); }
  async function addFolder() { if (sc.pickFolder) addPaths(await sc.pickFolder()); }

  // analyse one song at a time: tags, length, loudness, silent ends, waveform
  const aq = []; let aBusy = false;
  function queueAnalyse(id) { if (!aq.includes(id)) aq.push(id); runAnalyse(); }
  async function runAnalyse() {
    if (aBusy) return; aBusy = true;
    while (aq.length) {
      const t = lib.tracks[aq.shift()]; if (!t || t.analysed) continue;
      try {
        const size = await sc.fileSize(t.path);
        const big = size > 160 * 1024 * 1024; // a long mix: tags and length only, no waveform
        const ab = await sc.readFile(t.path, big ? 1024 * 1024 : 0);
        const r = await P.analyse(ab, !big);
        if (r.tags.title) t.title = r.tags.title;
        if (r.tags.artist) t.artist = r.tags.artist;
        if (!t.title && !t.artist) { const m = t.name.match(/^(.+?)\s+[-–]\s+(.+)$/); if (m) { t.artist = m[1].replace(/^\d+[\s.-]+/, ''); t.title = m[2]; } }
        if (!big) Object.assign(t, { duration: r.duration, loud: r.loud, peak: r.peak, silStart: r.silStart, silEnd: r.silEnd, wave: r.wave });
        else t.duration = await probeDuration(t.path);
        t.analysed = !big; t.missing = false; t.checked = true;
      } catch (e) {
        console.warn('analyse', t.path, e);
        t.checked = true;
        if (!(await sc.exists(t.path))) t.missing = true;
        else if (!t.duration) t.duration = await probeDuration(t.path).catch(() => 0);
      }
      save(); renderTracksSoon(); renderLists();
      await new Promise((r) => setTimeout(r, 30));
    }
    aBusy = false;
  }
  async function probeDuration(p) {
    const url = await sc.mediaUrl(p);
    return new Promise((res) => {
      const a = new window.Audio(); a.preload = 'metadata';
      a.onloadedmetadata = () => { res(isFinite(a.duration) ? a.duration : 0); if (url.startsWith('blob:')) URL.revokeObjectURL(url); };
      a.onerror = () => res(0);
      a.src = url;
    });
  }
  function markMissing(t) { if (t) { t.missing = true; save(); renderTracksSoon(); } }

  function removeItems(list, ks) {
    const set = new Set(ks);
    if (pb.listId === list.id && set.has(pb.k) && pb.state !== 'stopped') stop();
    list.items = list.items.filter((i) => !set.has(i.k));
    if (pb.override && set.has(pb.override)) pb.override = null;
    gcTracks(); save(); renderAll(); sendState();
  }
  function gcTracks() {
    const used = new Set(); lib.lists.forEach((l) => l.items.forEach((i) => used.add(i.t)));
    for (const id of Object.keys(lib.tracks)) if (!used.has(id)) { const p = lib.tracks[id].path; delete lib.tracks[id]; sc.forget && sc.forget(p); }
  }

  // ---------- rendering ----------
  let selK = new Set(); let anchorK = null;
  function renderAll() { renderTop(); renderLists(); renderTracks(); renderUp(); }

  function renderTop() {
    const b = document.body;
    b.classList.toggle('playing', pb.state === 'playing');
    b.classList.toggle('paused', pb.state === 'paused');
    b.classList.toggle('fading', pb.state === 'fading');
    $('#nowState').textContent = { playing: 'Playing', paused: 'Paused', fading: 'Fading out', stopped: 'Stopped' }[pb.state];
    const t = pb.deck && pb.deck.track;
    $('#nowTitle').textContent = t ? titleOf(t) : (pb.state === 'stopped' ? 'Nothing playing' : '');
    $('#nowArtist').textContent = t ? t.artist || '' : '';
    const list = listById(pb.listId);
    $('#nowNext').textContent = t && list ? list.name : '';
    drawWave(true);
    mediaSession(t);
  }
  // lock screen, Control Center, keyboard media keys, headphone buttons
  let msKey = null;
  function mediaSession(t) {
    // the iPhone/iPad app shows the song on the lock screen itself
    const nat = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.selene;
    if (nat) { try { nat.postMessage({ kind: 'state', title: t ? titleOf(t) : '', artist: t ? t.artist || '' : '', list: (listById(pb.listId) || {}).name || '', duration: t ? playLen(t) : 0, playing: pb.state === 'playing' || pb.state === 'fading' }); } catch {} return; }
    const ms = navigator.mediaSession; if (!ms) return;
    try {
      const key = t ? t.id : '';
      if (key !== msKey && window.MediaMetadata) { msKey = key; ms.metadata = t ? new window.MediaMetadata({ title: titleOf(t), artist: t.artist || '', album: (listById(pb.listId) || {}).name || 'Selene Play', artwork: /^https?:$/.test(location.protocol) ? [{ src: 'icon-512.png', sizes: '512x512', type: 'image/png' }] : [] }) : null; }
      ms.playbackState = pb.state === 'playing' || pb.state === 'fading' ? 'playing' : pb.state === 'paused' ? 'paused' : 'none';
    } catch {}
  }
  if (navigator.mediaSession && !window.__seleneNative) {
    const h = { play: () => play(), pause: () => pause(), stop: () => stop(), nexttrack: () => next() };
    for (const [k, fn] of Object.entries(h)) { try { navigator.mediaSession.setActionHandler(k, fn); } catch {} }
  }
  function renderUp() {
    const k = upNext();
    const list = pb.state === 'stopped' ? selList() : listById(pb.listId);
    const t = trackOf(itemIn(list, k));
    $('#upTitle').textContent = pb.stopAfter ? 'Stops after this song' : t ? titleOf(t) : (lib.mix.repeat ? '—' : 'End of playlist');
    $('#upArtist').textContent = !pb.stopAfter && t ? [t.artist, fmt(playLen(t))].filter(Boolean).join(' · ') : '';
    $('#skipNext').disabled = !t || pb.stopAfter;
  }
  function renderLists() {
    $('#lists').innerHTML = lib.lists.map((l, i) => {
      const len = l.items.reduce((a, it) => a + playLen(trackOf(it)), 0);
      const on = l.id === selList().id; const live = pb.listId === l.id && pb.state !== 'stopped';
      return `<div class="li${on ? ' on' : ''}${live ? ' live' : ''}" data-id="${l.id}" draggable="true"><span class="li-n">${i + 1}</span><span class="li-name">${esc(l.name)}</span><span class="li-meta">${l.items.length} · ${fmtLong(len)}</span></div>`;
    }).join('');
  }
  let rT = null; const renderTracksSoon = () => { clearTimeout(rT); rT = setTimeout(() => { renderTracks(); renderUp(); }, 120); };
  function renderTracks() {
    const list = selList();
    if (document.activeElement !== $('#listName')) $('#listName').value = list.name;
    const len = list.items.reduce((a, it) => a + playLen(trackOf(it)), 0);
    $('#listInfo').textContent = list.items.length ? `${list.items.length} song${list.items.length === 1 ? '' : 's'} · ${fmtLong(len)}` : '';
    $('#empty').hidden = list.items.length > 0;
    $('#shuffleBtn').classList.toggle('on', !!lib.mix.shuffle);
    $('#repeatBtn').classList.toggle('on', !!lib.mix.repeat);
    const live = pb.listId === list.id && pb.state !== 'stopped';
    const nk = upNext();
    const showNext = pb.state === 'stopped' ? true : live;
    $('#tracks').innerHTML = list.items.map((it, i) => {
      const t = trackOf(it) || {};
      const cls = ['tr'];
      if (live && it.k === pb.k) cls.push('cur', pb.state);
      else if (showNext && it.k === nk) cls.push('next');
      if (it.played && !(live && it.k === pb.k)) cls.push('played');
      if (selK.has(it.k)) cls.push('sel');
      if (t.missing) cls.push('missing');
      const g = gainFor(t);
      const lvl = !t.checked ? '<i class="busy"></i>' : lib.mix.even && t.analysed ? `${g > 0 ? '+' : ''}${g.toFixed(1)}` : '';
      return `<div class="${cls.join(' ')}" data-k="${it.k}" draggable="true"><span class="t-n">${i + 1}</span><span class="t-st"></span><span class="t-title">${esc(titleOf(t))}${t.missing ? ' <em>missing</em>' : ''}</span><span class="t-artist">${esc(t.artist || '')}</span><span class="t-gain">${lvl}</span><span class="t-len">${t.duration ? fmt(playLen(t)) : ''}</span><button class="t-x" title="Remove from playlist">×</button><div class="prog"></div></div>`;
    }).join('');
  }

  // waveform of the song playing, with the played part bright
  const wc = $('#nowWave'); const wctx = wc.getContext('2d');
  let waveKey = '';
  function drawWave(force) {
    const r = wc.getBoundingClientRect(); const dpr = window.devicePixelRatio || 1;
    const W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr));
    if (wc.width !== W || wc.height !== H) { wc.width = W; wc.height = H; force = true; }
    const d = pb.deck; const t = d && d.track;
    let frac = 0, b = null;
    if (t) { b = bounds(t, d.audio); const total = t.duration || d.audio.duration || 0; frac = total ? clamp(d.time / total, 0, 1) : 0; }
    const key = `${t ? t.id : ''}|${Math.round(frac * W)}|${W}|${H}|${lib.mix.trim}`;
    if (!force && key === waveKey) return; waveKey = key;
    wctx.clearRect(0, 0, W, H);
    const bars = Math.floor(W / (3 * dpr)); const bw = Math.max(1, 2 * dpr);
    let data = null;
    if (t && t.wave) { try { const s = window.atob(t.wave); data = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) data[i] = s.charCodeAt(i); } catch {} }
    const total = t ? (t.duration || d.audio.duration || 0) : 0;
    for (let i = 0; i < bars; i++) {
      const x = i * 3 * dpr; const f = i / bars;
      let v = 0.12;
      if (data) { const j = Math.floor(f * data.length); v = Math.max(0.06, data[j] / 255); } else if (t) v = 0.35;
      const h = Math.max(1, v * (H - 2));
      const inTrim = b && total ? (f * total >= b.start - 0.01 && f * total <= b.end + 0.01) : true;
      wctx.fillStyle = !t ? '#24272e' : f <= frac ? (pb.state === 'playing' ? '#e6e9ef' : '#9aa1ad') : inTrim ? '#4a4f5a' : '#2a2d34';
      wctx.fillRect(x, (H - h) / 2, bw, h);
    }
  }

  // big horizontal meters with peak hold (2 s) and a dB readout (same as Selene Cue)
  const bmHold = [{ v: -120, t: 0 }, { v: -120, t: 0 }];
  let bmWidth = 0;
  function bigMeterFrame(l, r) {
    const bar = $('#bmL')?.parentElement; if (!bar) return;
    const w = bar.clientWidth; if (w && w !== bmWidth) { bmWidth = w; $('#bigMeter').style.setProperty('--bmw', w + 'px'); }
    const t = performance.now();
    [[l, 'L'], [r, 'R']].forEach(([g, k], i) => {
      const db = 20 * Math.log10(g || 1e-6);
      $('#bm' + k).style.width = clamp((db + 60) / 60 * 100, 0, 100) + '%';
      const h = bmHold[i];
      if (db >= h.v || t - h.t > 2000) { h.v = db; h.t = t; }
      const pk = $('#bmP' + k); pk.style.left = `calc(${clamp((h.v + 60) / 60 * 100, 0, 100)}% - 2px)`;
      pk.classList.toggle('clip', h.v > -0.5);
      const o = $('#bm' + k + 'v'); const txt = h.v < -59 ? '-inf' : h.v.toFixed(1);
      if (o.textContent !== txt) o.textContent = txt;
      o.classList.toggle('hot', h.v > -3);
    });
  }
  function applyBigMeter() {
    document.body.classList.toggle('no-bigmeter', prefs.bigMeter === false);
    const cb = $('#bigMeterOn'); if (cb) cb.checked = prefs.bigMeter !== false;
  }
  function liveTick() {
    const d = pb.deck; const t = d && d.track;
    if (t) {
      const b = bounds(t, d.audio);
      const pos = Math.max(0, d.time - b.start); const len = Math.max(0, b.end - b.start);
      $('#nowPos').textContent = fmt(pos);
      $('#nowRem').textContent = '-' + fmt(Math.max(0, len - pos));
      const total = t.duration || d.audio.duration || 0;
      $('#nowHead').style.left = total ? `${clamp(d.time / total, 0, 1) * 100}%` : '0';
      const row = $(`#tracks .tr.cur .prog`); if (row) row.style.width = len ? `${clamp(pos / len, 0, 1) * 100}%` : '0';
      const rem = len - pos;
      $('#nowRem').classList.toggle('soon', pb.state === 'playing' && rem < Math.max(10, (lib.mix.xfade || 0) + 5));
    } else { $('#nowPos').textContent = '0:00'; $('#nowRem').textContent = '-0:00'; $('#nowHead').style.left = '0'; $('#nowRem').classList.remove('soon'); }
    drawWave(false);
    const lv = P.meterLevels();
    const pct = (v) => { const db = gainToDb(v); return clamp((db + 60) / 60, 0, 1) * 100; };
    $('#mL').style.height = pct(lv[0]) + '%'; $('#mR').style.height = pct(lv[1]) + '%';
    if (prefs.bigMeter !== false) bigMeterFrame(lv[0], lv[1]);
    if (P.mic) $('#micFill').style.width = `${clamp((duck.mic + 80) / 80, 0, 1) * 100}%`; else $('#micFill').style.width = '0';
    window.requestAnimationFrame(liveTick);
  }

  // ---------- toast ----------
  let toastT = null;
  function toast(msg) { const el = $('#toast'); el.textContent = msg; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { el.hidden = true; }, 3200); }

  // ---------- events: transport ----------
  $('#playBtn').onclick = () => toggle();
  $('#nextBtn').onclick = () => next();
  $('#fadeBtn').onclick = () => fadeOut();
  $('#stopBtn').onclick = () => stop();
  $('#skipNext').onclick = () => {
    const k = upNext(); if (!k) return;
    const list = pb.state === 'stopped' ? selList() : listById(pb.listId);
    if (pb.override === k) pb.override = null;
    const after = nextAfter(list, k);
    if (pb.state === 'stopped') pb.cursor = after ? { listId: list.id, k: after } : null;
    else pb.override = after;
    const it = itemIn(list, k); if (it) it.played = true;
    renderTracks(); renderUp(); sendState();
  };
  $('#stopAfter').onchange = (e) => { pb.stopAfter = e.target.checked; renderTracks(); renderUp(); sendState(); };
  // talk button: hold, or double-click / latch mode to keep it on
  const tb = $('#talkBtn');
  tb.addEventListener('pointerdown', (e) => { e.preventDefault(); if (lib.talkMode === 'latch') { latch(!duck.latched); return; } if (duck.latched) { latch(false); return; } talk(true); tb.setPointerCapture(e.pointerId); });
  tb.addEventListener('pointerup', () => talk(false));
  tb.addEventListener('pointercancel', () => talk(false));
  tb.addEventListener('dblclick', () => { if (lib.talkMode !== 'latch') latch(true); });

  // master volume
  const mv = $('#masterVol');
  mv.oninput = () => { lib.master = +mv.value; P.setMaster(lib.master); $('#masterOut').textContent = `${lib.master > 0 ? '+' : ''}${lib.master} dB`; save(); sendTick(); };
  mv.ondblclick = () => { mv.value = 0; mv.oninput(); };

  // ---------- events: playlists ----------
  $('#lists').onclick = (e) => { const r = e.target.closest('.li'); if (!r) return; lib.sel = r.dataset.id; selK.clear(); save(); renderAll(); if (isPhone()) setView('list'); sendState(); };
  $('#lists').ondblclick = (e) => { const r = e.target.closest('.li'); if (!r) return; const l = listById(r.dataset.id); const k = nextAfter(l, null); if (k) playNow(l.id, k); };
  $('#lists').oncontextmenu = (e) => {
    const r = e.target.closest('.li'); if (!r) return; e.preventDefault();
    const l = listById(r.dataset.id);
    if (lib.lists.length > 1 && window.confirm(`Delete the playlist “${l.name}”? The music files stay where they are.`)) {
      if (pb.listId === l.id) stop();
      lib.lists = lib.lists.filter((x) => x !== l); if (lib.sel === l.id) lib.sel = lib.lists[0].id;
      gcTracks(); save(); renderAll(); sendState();
    }
  };
  let dragList = null;
  $('#lists').addEventListener('dragstart', (e) => { const r = e.target.closest('.li'); if (!r) return; dragList = r.dataset.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'list'); });
  $('#lists').addEventListener('dragover', (e) => {
    const r = e.target.closest('.li'); if (!r) return;
    if (dragList || dragTracks) { e.preventDefault(); $$('.li').forEach((x) => x.classList.remove('drop')); r.classList.add('drop'); }
  });
  $('#lists').addEventListener('drop', (e) => {
    const r = e.target.closest('.li'); $$('.li').forEach((x) => x.classList.remove('drop')); if (!r) return; e.preventDefault();
    const target = listById(r.dataset.id);
    if (dragList && dragList !== target.id) {
      const from = lib.lists.findIndex((l) => l.id === dragList); const [l] = lib.lists.splice(from, 1);
      lib.lists.splice(lib.lists.indexOf(target), 0, l);
    } else if (dragTracks && target.id !== selList().id) {
      const src = selList(); const its = src.items.filter((i) => dragTracks.includes(i.k));
      target.items.push(...its.map((i) => ({ k: uid(), t: i.t, played: false })));
      toast(`Copied ${its.length} to ${target.name}`);
    }
    dragList = null; dragTracks = null; save(); renderAll(); sendState();
  });
  $('#lists').addEventListener('dragend', () => { dragList = null; $$('.li').forEach((x) => x.classList.remove('drop')); });
  function newList() {
    const n = lib.lists.length + 1;
    const l = { id: uid(), name: `Playlist ${n}`, items: [] };
    lib.lists.push(l); lib.sel = l.id; save(); renderAll(); sendState();
    const inp = $('#listName'); inp.focus(); inp.select();
    if (isPhone()) setView('list');
  }
  $('#newList').onclick = newList;
  $('#listName').onchange = (e) => { selList().name = e.target.value.trim() || 'Playlist'; save(); renderLists(); sendState(); };
  $('#listName').onkeydown = (e) => { if (e.key === 'Enter' || e.key === 'Escape') e.target.blur(); };
  $('#shuffleBtn').onclick = () => { lib.mix.shuffle = !lib.mix.shuffle; pb.order = {}; pb.override = null; save(); renderTracks(); renderUp(); sendState(); };
  $('#repeatBtn').onclick = () => { lib.mix.repeat = !lib.mix.repeat; save(); renderTracks(); renderUp(); sendState(); };
  $('#addBtn').onclick = addFiles; $('#emptyAdd').onclick = addFiles;

  // ---------- events: songs ----------
  const tracksEl = $('#tracks');
  tracksEl.addEventListener('click', (e) => {
    const r = e.target.closest('.tr'); if (!r) { selK.clear(); renderTracks(); return; }
    const k = r.dataset.k; const list = selList();
    if (e.target.closest('.t-x')) { removeItems(list, selK.has(k) ? [...selK] : [k]); selK.delete(k); return; }
    if (e.shiftKey && anchorK) {
      const ks = list.items.map((i) => i.k); const a = ks.indexOf(anchorK), b = ks.indexOf(k);
      selK = new Set(ks.slice(Math.min(a, b), Math.max(a, b) + 1));
    } else if (e.metaKey || e.ctrlKey) { selK.has(k) ? selK.delete(k) : selK.add(k); anchorK = k; } else { selK = new Set([k]); anchorK = k; }
    renderTracks();
    if (isTouch() && !e.target.closest('.t-x')) { /* phones: tap selects, the play button on the row plays */ }
  });
  tracksEl.addEventListener('dblclick', (e) => { const r = e.target.closest('.tr'); if (!r || e.target.closest('.t-x')) return; playNow(selList().id, r.dataset.k); });
  // phones: tap the number / status to play now
  tracksEl.addEventListener('click', (e) => { if (!isPhone()) return; const s = e.target.closest('.t-n, .t-st'); const r = e.target.closest('.tr'); if (s && r) openCtx(r.dataset.k, e.clientX, e.clientY); });
  tracksEl.addEventListener('contextmenu', (e) => { const r = e.target.closest('.tr'); if (!r) return; e.preventDefault(); if (!selK.has(r.dataset.k)) { selK = new Set([r.dataset.k]); anchorK = r.dataset.k; renderTracks(); } openCtx(r.dataset.k, e.clientX, e.clientY); });
  let ctxK = null;
  function openCtx(k, x, y) {
    ctxK = k; const m = $('#ctx'); m.hidden = false;
    const w = m.offsetWidth, h = m.offsetHeight;
    m.style.left = `${clamp(x, 6, window.innerWidth - w - 6)}px`; m.style.top = `${clamp(y, 6, window.innerHeight - h - 6)}px`;
  }
  $('#ctx').onclick = async (e) => {
    const c = e.target.closest('[data-c]'); if (!c) return; $('#ctx').hidden = true;
    const list = selList(); const ks = selK.size ? [...selK] : [ctxK]; const it = itemIn(list, ctxK);
    switch (c.dataset.c) {
      case 'play': playNow(list.id, ctxK); break;
      case 'next':
        if (pb.state === 'stopped') pb.cursor = { listId: list.id, k: ctxK };
        else if (pb.listId === list.id) pb.override = ctxK;
        else { const cur = listById(pb.listId); const tIt = { k: uid(), t: it.t, played: false }; const i = cur.items.findIndex((x) => x.k === pb.k); cur.items.splice(i + 1, 0, tIt); pb.override = tIt.k; toast(`Added to ${cur.name}, plays next`); }
        renderAll(); sendState(); break;
      case 'reset': ks.forEach((k) => { const x = itemIn(list, k); if (x) x.played = false; }); save(); renderTracks(); break;
      case 'copy': {
        const others = lib.lists.filter((l) => l.id !== list.id);
        if (!others.length) { toast('Make another playlist first.'); break; }
        const n = window.prompt(`Copy to which playlist?\n${others.map((l, i) => `${i + 1}. ${l.name}`).join('\n')}`, '1');
        const tgt = others[(parseInt(n, 10) || 0) - 1]; if (!tgt) break;
        ks.forEach((k) => { const x = itemIn(list, k); if (x) tgt.items.push({ k: uid(), t: x.t, played: false }); });
        save(); renderLists(); toast(`Copied to ${tgt.name}`); break;
      }
      case 'reveal': { const t = trackOf(it); if (t) sc.reveal(t.path); break; }
      case 'remove': removeItems(list, ks); selK.clear(); break;
      default:
    }
  };
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('#ctx')) $('#ctx').hidden = true;
    if (!e.target.closest('#menu') && !e.target.closest('#menuBtn')) $('#menu').hidden = true;
  });

  // drag to reorder, drag files in
  let dragTracks = null;
  tracksEl.addEventListener('dragstart', (e) => {
    const r = e.target.closest('.tr'); if (!r) return;
    if (!selK.has(r.dataset.k)) { selK = new Set([r.dataset.k]); }
    dragTracks = [...selK]; e.dataTransfer.effectAllowed = 'copyMove'; e.dataTransfer.setData('text/plain', 'songs');
    setTimeout(() => $$('.tr').forEach((x) => { if (dragTracks && dragTracks.includes(x.dataset.k)) x.classList.add('dragging'); }), 0);
  });
  tracksEl.addEventListener('dragend', () => { dragTracks = null; $$('.tr').forEach((x) => x.classList.remove('dragging', 'drop-before', 'drop-after')); });
  const dropPos = (e) => { const r = e.target.closest('.tr'); if (!r) return { k: null, after: true }; const bb = r.getBoundingClientRect(); return { k: r.dataset.k, after: e.clientY > bb.top + bb.height / 2, el: r }; };
  const listEl = $('.list');
  listEl.addEventListener('dragover', (e) => {
    const files = e.dataTransfer.types.includes('Files');
    if (!files && !dragTracks) return;
    e.preventDefault();
    $$('.tr').forEach((x) => x.classList.remove('drop-before', 'drop-after'));
    const p = dropPos(e); if (p.el) p.el.classList.add(p.after ? 'drop-after' : 'drop-before');
    listEl.classList.toggle('drop-files', files);
  });
  listEl.addEventListener('dragleave', (e) => { if (!listEl.contains(e.relatedTarget)) { listEl.classList.remove('drop-files'); $$('.tr').forEach((x) => x.classList.remove('drop-before', 'drop-after')); } });
  listEl.addEventListener('drop', (e) => {
    e.preventDefault(); listEl.classList.remove('drop-files');
    const list = selList(); const p = dropPos(e);
    $$('.tr').forEach((x) => x.classList.remove('drop-before', 'drop-after'));
    let at = p.k ? list.items.findIndex((i) => i.k === p.k) + (p.after ? 1 : 0) : list.items.length;
    if (e.dataTransfer.files && e.dataTransfer.files.length && !dragTracks) {
      const paths = [...e.dataTransfer.files].map((f) => sc.pathForFile(f)).filter(Boolean);
      addPaths(paths, list, at); return;
    }
    if (!dragTracks) return;
    const moving = list.items.filter((i) => dragTracks.includes(i.k));
    const before = list.items.slice(0, at).filter((i) => dragTracks.includes(i.k)).length;
    list.items = list.items.filter((i) => !dragTracks.includes(i.k));
    at -= before; list.items.splice(at, 0, ...moving);
    dragTracks = null; pb.order = {};
    save(); renderTracks(); renderUp(); sendState();
  });
  document.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
  document.addEventListener('drop', (e) => { if (!e.target.closest('.list')) { e.preventDefault(); if (e.dataTransfer.files.length) addPaths([...e.dataTransfer.files].map((f) => sc.pathForFile(f)).filter(Boolean)); } });

  // ---------- mix & ducking controls ----------
  function bindRange(id, get, set, show) {
    const el = $(id); const out = $(id + 'Out');
    el.value = get(); if (out) out.textContent = show(get());
    el.oninput = () => { set(+el.value); if (out) out.textContent = show(+el.value); save(); };
  }
  function bindMix() {
    bindRange('#xfade', () => lib.mix.xfade, (v) => { lib.mix.xfade = v; }, (v) => (v ? `${v} s` : 'Off'));
    bindRange('#fadeLen', () => lib.mix.fadeLen, (v) => { lib.mix.fadeLen = v; }, (v) => `${v} s`);
    bindRange('#duckTh', () => lib.duck.th, (v) => { lib.duck.th = v; markTh(); }, (v) => `${v} dB`);
    bindRange('#duckDepth', () => lib.duck.depth, (v) => { lib.duck.depth = v; sendState(); }, (v) => `${v} dB`);
    bindRange('#duckRel', () => lib.duck.rel, (v) => { lib.duck.rel = v; }, (v) => `${v} s`);
    $('#trimSil').checked = lib.mix.trim; $('#evenOut').checked = lib.mix.even; $('#duckOn').checked = lib.duck.on;
    $('#trimSil').onchange = (e) => { lib.mix.trim = e.target.checked; save(); renderAll(); };
    $('#evenOut').onchange = (e) => { lib.mix.even = e.target.checked; save(); if (pb.deck) pb.deck.setTrim(gainFor(pb.deck.track)); renderTracks(); renderLists(); };
    $('#duckOn').onchange = (e) => { lib.duck.on = e.target.checked; save(); setMic(); sendState(); };
    mv.value = lib.master; $('#masterOut').textContent = `${lib.master > 0 ? '+' : ''}${lib.master} dB`; P.setMaster(lib.master);
    const s = lib.sched;
    $('#schStartOn').checked = s.startOn; $('#schStart').value = s.start; $('#schFadeOn').checked = s.fadeOn; $('#schFade').value = s.fade; $('#schFadeLen').value = s.fadeLen;
    $('#schStartOn').onchange = (e) => { s.startOn = e.target.checked; save(); clockTick(new Date()); };
    $('#schFadeOn').onchange = (e) => { s.fadeOn = e.target.checked; save(); clockTick(new Date()); };
    $('#schStart').onchange = (e) => { s.start = e.target.value || s.start; save(); clockTick(new Date()); };
    $('#schFade').onchange = (e) => { s.fade = e.target.value || s.fade; save(); clockTick(new Date()); };
    $('#schFadeLen').onchange = (e) => { s.fadeLen = clamp(+e.target.value || 10, 1, 60); save(); };
    $('#evenTarget').value = String(lib.mix.evenTarget ?? -16);
    $('#evenTarget').onchange = (e) => { lib.mix.evenTarget = +e.target.value; save(); if (pb.deck) pb.deck.setTrim(gainFor(pb.deck.track)); renderTracks(); };
    $('#talkMode').value = lib.talkMode || 'hold';
    $('#talkMode').onchange = (e) => { lib.talkMode = e.target.value; latch(false); save(); };
    markTh();
  }
  function markTh() { $('#micMark').style.left = `${clamp((lib.duck.th + 80) / 80, 0, 1) * 100}%`; }

  // ---------- devices ----------
  async function listDevices() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    const devs = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    const outs = devs.filter((d) => d.kind === 'audiooutput');
    const ins = devs.filter((d) => d.kind === 'audioinput');
    const od = $('#outDev');
    od.innerHTML = outs.length ? outs.map((d) => `<option value="${esc(d.deviceId)}">${esc(d.label || (d.deviceId === 'default' ? 'System default' : 'Output'))}</option>`).join('') : '<option value="">System default</option>';
    od.value = prefs.output || (outs[0] ? outs[0].deviceId : '');
    const md = $('#micDev');
    md.innerHTML = ins.length ? ins.map((d) => `<option value="${esc(d.deviceId)}">${esc(d.label || 'Microphone')}</option>`).join('') : '<option value="">Default mic</option>';
    md.value = prefs.mic || (ins[0] ? ins[0].deviceId : '');
  }
  $('#outDev').onchange = async (e) => { prefs.output = e.target.value; savePrefs(); const ok = await P.setOutput(prefs.output); if (!ok && prefs.output) toast('This device can’t pick an output here.'); };
  $('#micDev').onchange = (e) => { prefs.mic = e.target.value; savePrefs(); setMic(); };
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', listDevices);

  // ---------- menus, settings, keys ----------
  $('#menuBtn').onclick = () => { const m = $('#menu'); m.hidden = !m.hidden; };
  $('#menu').onclick = (e) => { const b = e.target.closest('[data-m]'); if (!b) return; $('#menu').hidden = true; menu(b.dataset.m); };
  $('#settingsBtn').onclick = () => openSettings();
  $('#settings').addEventListener('click', (e) => { if (e.target.id === 'settings' || e.target.closest('[data-close]')) $('#settings').hidden = true; });
  function openSettings() { $('#settings').hidden = false; listDevices(); refreshRemote(); }
  async function menu(cmd, arg) {
    switch (cmd) {
      case 'add-files': return addFiles();
      case 'add-folder': return addFolder();
      case 'new-list': return newList();
      case 'settings': return openSettings();
      case 'export': return sc.exportLists && sc.exportLists({ app: 'selene-play-lists', version: 1, lists: lib.lists, tracks: lib.tracks });
      case 'import': {
        const data = sc.importLists && (await sc.importLists()); if (!data) return;
        if (data.app !== 'selene-play-lists') { toast('That is not a Selene Play playlist file.'); return; }
        const map = {};
        const byPath = new Map(Object.values(lib.tracks).map((t) => [t.path, t]));
        for (const t of Object.values(data.tracks || {})) { const have = byPath.get(t.path); if (have) map[t.id] = have.id; else { const id = uid(); lib.tracks[id] = { ...t, id }; map[t.id] = id; } }
        for (const l of data.lists || []) lib.lists.push({ id: uid(), name: l.name, items: l.items.filter((i) => map[i.t]).map((i) => ({ k: uid(), t: map[i.t], played: false })) });
        Object.values(lib.tracks).forEach((t) => { if (!t.checked) queueAnalyse(t.id); });
        save(); renderAll(); sendState(); toast(`Imported ${(data.lists || []).length} playlist(s)`); return;
      }
      case 'remove-played': { const l = selList(); const ks = l.items.filter((i) => i.played && !(pb.listId === l.id && i.k === pb.k)).map((i) => i.k); if (ks.length) removeItems(l, ks); return; }
      case 'connect-mac': {
        const a = window.prompt('Address shown in Selene Play on the Mac or PC (Settings › Phone & iPad remote), for example 192.168.1.20:53410', localStorage.getItem('seleneplay-mac') || '');
        if (!a) return; localStorage.setItem('seleneplay-mac', a);
        let u = a.trim(); if (!/^https?:\/\//.test(u)) u = 'http://' + u; if (!/remote\.html/.test(u)) u = u.replace(/\/?$/, '/remote.html');
        window.location.href = u; return;
      }
      case 'toggle': return toggle();
      case 'next': return next();
      case 'fade': return fadeOut();
      case 'stop': return stop();
      case 'open-path': return null;
      default: return arg;
    }
  }
  sc.on('menu', menu);
  sc.on('files:open', (paths) => addPaths(paths));

  const isTyping = (e) => { const t = e.target; return t && (t.tagName === 'INPUT' && !['range', 'checkbox'].includes(t.type)) || (t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')); };
  document.addEventListener('keydown', (e) => {
    if (isTyping(e)) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'i') { e.preventDefault(); addFiles(); return; }
    if (mod) return;
    if (e.key === ' ') { e.preventDefault(); if (!e.repeat) toggle(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); next(); }
    else if (e.key === 'f' || e.key === 'F') fadeOut();
    else if (e.key === 'Escape') { if (!$('#settings').hidden) $('#settings').hidden = true; else stop(); }
    else if ((e.key === 't' || e.key === 'T') && !e.repeat) { if (lib.talkMode === 'latch') latch(!duck.latched); else talk(true); }
    else if (e.key === 'Enter' && selK.size === 1) playNow(selList().id, [...selK][0]);
    else if ((e.key === 'Backspace' || e.key === 'Delete') && selK.size) { removeItems(selList(), [...selK]); selK.clear(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); const ks = selList().items.map((i) => i.k); if (!ks.length) return;
      const cur = anchorK ? ks.indexOf(anchorK) : -1; const n = clamp(cur + (e.key === 'ArrowDown' ? 1 : -1), 0, ks.length - 1);
      selK = new Set([ks[n]]); anchorK = ks[n]; renderTracks(); const r = $(`.tr[data-k="${ks[n]}"]`); if (r) r.scrollIntoView({ block: 'nearest' });
    }
  });
  document.addEventListener('keyup', (e) => { if ((e.key === 't' || e.key === 'T') && lib.talkMode !== 'latch') talk(false); });

  // phone tabs
  const isPhone = () => window.matchMedia('(max-width: 760px)').matches;
  const isTouch = () => window.matchMedia('(pointer: coarse)').matches;
  function setView(v) { document.body.className = document.body.className.replace(/\bview-\w+/g, '') + ` view-${v}`; $$('.ptab').forEach((b) => b.classList.toggle('on', b.dataset.view === v)); }
  $$('.ptab').forEach((b) => { b.onclick = () => setView(b.dataset.view); });

  // ---------- remote (phone) + OSC ----------
  function snapshot() {
    const list = pb.state === 'stopped' ? selList() : listById(pb.listId) || selList();
    const t = pb.deck && pb.deck.track; const nk = upNext(); const nt = trackOf(itemIn(list, nk));
    return {
      state: pb.state, title: t ? titleOf(t) : '', artist: t ? t.artist || '' : '',
      next: pb.stopAfter ? 'Stops after this song' : nt ? titleOf(nt) : '',
      listId: list.id, lists: lib.lists.map((l) => ({ id: l.id, name: l.name, n: l.items.length })),
      items: list.items.map((i) => ({ k: i.k, title: titleOf(trackOf(i)), artist: (trackOf(i) || {}).artist || '', played: !!i.played, cur: pb.k === i.k && pb.state !== 'stopped', next: i.k === nk })),
      master: lib.master, duckOn: lib.duck.on, depth: lib.duck.depth, talkMode: lib.talkMode, stopAfter: pb.stopAfter,
    };
  }
  let stT = null;
  function sendState() { if (!sc.remoteState) return; clearTimeout(stT); stT = setTimeout(() => sc.remoteState(snapshot()), 60); }
  function sendTick() {
    if (!sc.remoteTick) return;
    const d = pb.deck; const t = d && d.track; let pos = 0, len = 0;
    if (t) { const b = bounds(t, d.audio); pos = Math.max(0, d.time - b.start); len = Math.max(0, b.end - b.start); }
    sc.remoteTick({ pos, len, ducked: duck.active, talk: duck.talk || duck.latched, master: lib.master, sched: $('#schedLine').textContent });
  }
  setInterval(() => { if (pb.state === 'playing') sendTick(); }, 500);
  function remoteCmd(m) {
    switch (m.cmd) {
      case 'toggle': return toggle();
      case 'play': return play();
      case 'pause': return pause();
      case 'next': return next();
      case 'fade': return fadeOut();
      case 'stop': return stop();
      case 'talk': return lib.talkMode === 'latch' || m.latch ? latch(!!m.on) : talk(!!m.on);
      case 'vol': { lib.master = clamp(+m.db || 0, -60, 6); mv.value = lib.master; mv.oninput(); return null; }
      case 'list': { if (listById(m.id)) { lib.sel = m.id; save(); renderAll(); sendState(); } return null; }
      case 'play-list': { const l = listById(m.id); if (l) { lib.sel = l.id; const k = nextAfter(l, null); if (k) playNow(l.id, k); } return null; }
      case 'play-item': { const l = listById(m.listId) || selList(); if (itemIn(l, m.k)) playNow(l.id, m.k); return null; }
      case 'stop-after': pb.stopAfter = !!m.on; $('#stopAfter').checked = pb.stopAfter; renderAll(); sendState(); return null;
      case 'duck': lib.duck.on = !!m.on; $('#duckOn').checked = lib.duck.on; save(); setMic(); sendState(); return null;
      case 'hello': sendState(); sendTick(); return null;
      default: return null;
    }
  }
  sc.on('remote:cmd', remoteCmd);
  sc.on('osc', (addr, args = [], from = '') => {
    const a = String(addr).toLowerCase();
    if (a === '/selene/duck') { // Selene Voice: int 1|0, float depth dB, string source; the 1 repeats every second
      const src = String(args[2] || 'voice');
      remoteDuck(`${src}@${from}`, Number(args[0]) === 1, Number(args[1]) || 14, src === 'voice' ? 'Selene Voice' : src);
      return;
    }
    const m = a.match(/^\/playlist\/(\d+)$/);
    if (m) { const l = lib.lists[+m[1] - 1]; if (l) remoteCmd({ cmd: 'play-list', id: l.id }); return; }
    if (a === '/volume/up' || a === '/volume/down') { remoteCmd({ cmd: 'vol', db: lib.master + (a.endsWith('up') ? 2 : -2) }); return; }
    if (a === '/duck') { duck.osc = true; return; } if (a === '/unduck') { duck.osc = false; return; }
    const c = a.replace(/^\//, '');
    if (['play', 'pause', 'toggle', 'next', 'fade', 'stop'].includes(c)) remoteCmd({ cmd: c });
  });
  sc.on('remote:clients', (n) => { $('#remoteClients').textContent = n ? `${n} connected` : ''; });

  async function refreshRemote() {
    if (!sc.remoteInfo) { $('#remoteGroup').hidden = true; $('#oscGroup').hidden = true; return; }
    const info = await sc.remoteInfo();
    $('#remoteOn').checked = info.on; $('#remotePort').value = prefs.remotePort || 53410;
    $('#remoteErr').textContent = info.error || '';
    $('#remoteBox').hidden = !info.on;
    if (info.on && info.urls.length) {
      $('#remoteUrl').textContent = info.urls[0].replace(/\?k=\d+$/, '');
      $('#remoteOther').textContent = info.urls.slice(1).map((u) => u.replace(/\?k=\d+$/, '')).join('  ·  ');
      $('#remotePin').textContent = info.pin;
      $('#remoteQr').src = await sc.remoteQr(info.urls[0]);
      $('#remoteClients').textContent = info.clients ? `${info.clients} connected` : '';
    }
    $('#oscOn').checked = prefs.oscOn !== false; $('#oscPort').value = prefs.oscPort || 53400;
  }
  async function startRemote() {
    if (!sc.remoteStart) return;
    if (prefs.remoteOn) { const i = await sc.remoteStart({ port: prefs.remotePort || 53410, pin: prefs.remotePin }); if (i.pin) { prefs.remotePin = i.pin; savePrefs(); } sendState(); } else await sc.remoteStop();
    refreshRemote();
  }
  $('#remoteOn').onchange = (e) => { prefs.remoteOn = e.target.checked; savePrefs(); startRemote(); };
  $('#remotePort').onchange = (e) => { prefs.remotePort = clamp(+e.target.value || 53410, 1024, 65535); savePrefs(); if (prefs.remoteOn) startRemote(); };
  $('#remoteNewPin').onclick = () => { prefs.remotePin = String(1000 + Math.floor(Math.random() * 9000)); savePrefs(); startRemote(); };
  async function startOsc() { if (!sc.oscListen) return; const r = await sc.oscListen({ on: prefs.oscOn !== false, port: prefs.oscPort || 53400 }); $('#oscState').textContent = r.listening ? `Listening on ${r.port}` : r.error || ''; $('#oscState').classList.toggle('bad', !!r.error); }
  $('#bigMeterOn').onchange = (e) => { prefs.bigMeter = e.target.checked; savePrefs(); applyBigMeter(); };
  $('#oscOn').onchange = (e) => { prefs.oscOn = e.target.checked; savePrefs(); startOsc(); };
  $('#oscPort').onchange = (e) => { prefs.oscPort = clamp(+e.target.value || 53400, 1024, 65535); savePrefs(); startOsc(); };

  // ---------- start ----------
  (async function init() {
    const info = await sc.info();
    document.body.classList.toggle('mac', info.platform === 'darwin');
    document.body.classList.toggle('web', !!sc.web);
    $('#aboutVer').textContent = `Selene Play ${info.version || ''}`.trim();
    prefs = (await sc.getPrefs()) || {};
    applyBigMeter();
    const saved = await sc.loadLibrary().catch(() => null);
    if (saved && saved.app === 'selene-play') {
      const d = DEF();
      lib = { ...d, ...saved, mix: { ...d.mix, ...(saved.mix || {}) }, duck: { ...d.duck, ...(saved.duck || {}) }, sched: { ...d.sched, ...(saved.sched || {}) } };
      if (!lib.lists.length) lib.lists = d.lists;
    }
    if (!listById(lib.sel)) lib.sel = lib.lists[0].id;
    bindMix(); renderAll();
    if (prefs.output) P.setOutput(prefs.output);
    listDevices();
    if (lib.duck.on) setMic();
    Object.values(lib.tracks).forEach((t) => { if (!t.checked) queueAnalyse(t.id); });
    // files that went missing since last time
    for (const t of Object.values(lib.tracks)) { if (t.checked) sc.exists(t.path).then((ok) => { if (!ok !== !!t.missing) { t.missing = !ok; renderTracksSoon(); } }); }
    startRemote(); startOsc();
    clockTick(new Date());
    window.requestAnimationFrame(liveTick);
    window.addEventListener('resize', () => drawWave(true));
    // ask before quitting while music plays
    window.addEventListener('beforeunload', (e) => { if (pb.state === 'playing' && sc.web) { e.preventDefault(); e.returnValue = ''; } });
    window.__sp = { lib: () => lib, pb, P, play, pause, next, fadeOut, stop, addPaths, talk, latch }; // for tests
  })();
})();
