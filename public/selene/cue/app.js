// Selene Cue: cue list, sound pads, inspector, MIDI, OSC.
/* global SCEngine, window, document, navigator */
(() => {
  const { Engine, dbToGain } = window.SCEngine;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const uid = () => Math.random().toString(36).slice(2, 10);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const baseName = (p) => (p || '').split(/[\\/]/).pop();
  const stripExt = (n) => n.replace(/\.[^.]+$/, '');
  const fmt = (s, tenths = true) => {
    if (s === Infinity) return '∞';
    if (!isFinite(s) || s < 0) s = 0;
    const m = Math.floor(s / 60), sec = s - m * 60;
    const ss = tenths ? sec.toFixed(1).padStart(4, '0') : String(Math.floor(sec)).padStart(2, '0');
    return `${m}:${ss}`;
  };
  const fmtDb = (db) => (db <= -60 ? '−∞' : `${db > 0 ? '+' : ''}${(+db).toFixed(1)}`) + ' dB';
  const COLORS = { '': null, amber: '#c9a34a', blue: '#5677b8', violet: '#7d6bb5', rose: '#b5607e', teal: '#3f9c94', green: '#3f9e73', red: '#b9524f', grey: '#7a7f89' };
  const TYPE_LABEL = { audio: 'Audio', fade: 'Fade', stop: 'Stop', wait: 'Wait', note: 'Note', group: 'Group', playlist: 'Playlist', control: 'Control' };
  const PAD_KEYS = ['1', '2', '3', '4', 'Q', 'W', 'E', 'R', 'A', 'S', 'D', 'F', 'Z', 'X', 'C', 'V'];

  const engine = new Engine();
  let info = { version: '', platform: '' };
  let lastVoiceDuck = 0;
  let prefs = { outputId: '', midi: {}, osc: { on: false, port: 53100 } };

  // ---------- show model ----------
  function newPad(i) { return { id: uid(), name: '', file: null, color: '', mode: 'oneshot', loop: false, volume: 0, pan: 0, fadeIn: 0, fadeOut: 0.3, inPoint: 0, outPoint: 0, key: PAD_KEYS[i] || '', midi: null, choke: '', duck: 0 }; }
  function newBank(n) { return { id: uid(), name: `Bank ${n}`, cols: 4, pads: Array.from({ length: 16 }, (_, i) => newPad(i)) }; }
  // Built-in sound libraries (renderer/library): made for Selene Cue, free to use in any show
  let LIB = {};
  function libBank(key) {
    const lib = LIB[key]; if (!lib) return null;
    const pads = Array.from({ length: Math.max(16, lib.pads.length) }, (_, i) => newPad(i));
    lib.pads.forEach((lp, i) => Object.assign(pads[i], { name: lp.name, file: { path: 'lib:' + lp.file, name: lp.name }, mode: lp.mode, loop: lp.loop, color: lp.color, volume: lp.volume || 0, fadeOut: lp.loop ? 1 : 0.3 }));
    return { id: uid(), name: lib.title, cols: lib.cols || 4, pads };
  }
  function newShow() {
    const banks = Object.keys(LIB).map(libBank).filter(Boolean);
    const cues = [];
    return {
      app: 'selene-cue', version: 1, name: 'Untitled show',
      settings: { stopAllFade: 0.5, fadeAllTime: 3, goGuard: 0.3, defaultFade: 3, padVolume: 0, master: 0, triggersArmed: false },
      cues, lists: [{ id: uid(), name: 'Main', cues }], curList: 0, banks: banks.length ? banks : [newBank(1)],
    };
  }
  function newCue(type, extra = {}) {
    const c = { id: uid(), number: '', name: '', type, color: '', notes: '', preWait: 0, cont: 'none' };
    if (type === 'audio') Object.assign(c, { file: null, volume: 0, pan: 0, inPoint: 0, outPoint: 0, loop: false, fadeIn: 0, fadeOut: 0, curve: 'smooth', xfade: 0, duck: 0 });
    if (type === 'fade') Object.assign(c, { target: '', level: -60, duration: show.settings.defaultFade, curve: 'smooth', stopWhenDone: true });
    if (type === 'stop') Object.assign(c, { target: '', fade: 0 });
    if (type === 'wait') Object.assign(c, { duration: 5 });
    if (type === 'group') Object.assign(c, { members: [] });
    if (type === 'control') Object.assign(c, { preset: 'companion', host: '127.0.0.1', port: 8000, page: 1, row: 0, col: 0, eosList: 1, eosCue: '1', address: '/go', args: '', url: 'http://', method: 'GET', body: '', midiOut: '', midiType: 'note', midiCh: 1, midiNum: 60, midiVal: 127 });
    if (type === 'playlist') Object.assign(c, { files: [], shuffle: false, loop: false, volume: 0, gap: 0, xfade: 0, duck: 0 });
    return Object.assign(c, extra);
  }

  let show = newShow();
  // several cue lists per show: show.lists holds them all, show.cues is the one on screen
  const listHeads = new Map(); // list id -> its standby cue, so each list keeps its place
  function normalizeLists() {
    if (!Array.isArray(show.lists) || !show.lists.length) show.lists = [{ id: uid(), name: 'Main', cues: show.cues || [] }];
    show.curList = Math.max(0, Math.min(show.lists.length - 1, show.curList | 0));
    show.cues = show.lists[show.curList].cues;
  }
  normalizeLists();
  let showPath = null;
  let dirty = false;
  let selCue = null;    // cue id
  let playhead = null;  // cue id
  let selPad = null;    // pad id
  let view = 'cues';
  let bankIdx = 0;
  let locked = false;
  const durations = new Map(); // file path -> seconds
  const missing = new Set();   // file paths that can't be found
  const undo = [], redo = [];

  let autoT = 0;
  function markDirty(snapshot = true) {
    dirty = true; $('#dirty').classList.add('on');
    // iPhone / iPad: save on its own a moment after each change (there's no Save habit on a phone)
    if (window.sc.web) { clearTimeout(autoT); autoT = setTimeout(async () => { const p = await window.sc.saveShow({ path: showPath, show, auto: true }); if (p) { showPath = p; dirty = false; $('#dirty').classList.remove('on'); } }, 1200); }
    if (snapshot) { /* snapshot taken before change by edit() */ }
  }
  function edit(fn, { render = true } = {}) {
    if (locked) { toast('Show mode is on: unlock to edit (Cmd/Ctrl+L)'); return; }
    undo.push(JSON.stringify(show)); if (undo.length > 200) undo.shift(); redo.length = 0;
    fn();
    markDirty();
    if (render) renderAll();
  }
  // coalesce rapid edits (sliders/typing) into one undo step
  let lastSnapAt = 0, lastSnapKey = '';
  function liveEdit(key, fn) {
    if (locked) return;
    const now = Date.now();
    if (key !== lastSnapKey || now - lastSnapAt > 1200) { undo.push(JSON.stringify(show)); if (undo.length > 200) undo.shift(); redo.length = 0; }
    lastSnapAt = now; lastSnapKey = key;
    fn(); markDirty();
  }
  function doUndo() { if (!undo.length || locked) return; redo.push(JSON.stringify(show)); show = JSON.parse(undo.pop()); afterModelSwap(); markDirty(); }
  function doRedo() { if (!redo.length || locked) return; undo.push(JSON.stringify(show)); show = JSON.parse(redo.pop()); afterModelSwap(); markDirty(); }
  function afterModelSwap() {
    normalizeLists();
    if (!show.cues.find((c) => c.id === selCue)) selCue = null;
    if (!show.cues.find((c) => c.id === playhead)) playhead = show.cues[0]?.id || null;
    bankIdx = Math.min(bankIdx, show.banks.length - 1);
    renderAll();
  }

  const allCues = () => show.lists.flatMap((l) => l.cues);
  const cueById = (id) => (id ? allCues().find((c) => c.id === id) : undefined);
  const listOf = (id) => (show.lists.find((l) => l.cues.some((c) => c.id === id)) || { cues: show.cues }).cues;
  const cueIndex = (id) => show.cues.findIndex((c) => c.id === id);
  const allPads = () => show.banks.flatMap((b) => b.pads);
  const padById = (id) => allPads().find((p) => p.id === id);
  const cueLabel = (c) => (c ? `${c.number ? c.number + ' · ' : ''}${c.name || defaultName(c)}` : '');
  function defaultName(c) {
    if (c.type === 'audio') return c.file ? stripExt(c.file.name) : 'Audio (no file)';
    if (c.type === 'fade') { const t = c.target === '*' ? 'everything' : cueById(c.target); return `Fade ${t === 'everything' ? 'everything' : t ? (t.number || t.name || defaultName(t)) : '…'} to ${c.level <= -60 ? 'silence' : fmtDb(c.level)}`; }
    if (c.type === 'stop') { const t = c.target === '*' ? 'everything' : cueById(c.target); return `Stop ${t === 'everything' ? 'everything' : t ? (t.number || t.name || defaultName(t)) : '…'}`; }
    if (c.type === 'wait') return `Wait ${c.duration}s`;
    if (c.type === 'control') {
      if (c.preset === 'companion') return `Companion button ${c.page}/${c.row}/${c.col}`;
      if (c.preset === 'eos') return `Lights: Eos cue ${c.eosList}/${c.eosCue}`;
      if (c.preset === 'osc') return `OSC ${c.address}`;
      if (c.preset === 'http') return `${c.method} request`;
      if (c.preset === 'midi') return `MIDI ${c.midiType === 'cc' ? 'CC' : c.midiType === 'pc' ? 'program' : 'note'} ${c.midiNum}`;
    }
    if (c.type === 'group') return `Group of ${(c.members || []).length} cue${(c.members || []).length === 1 ? '' : 's'}`;
    if (c.type === 'playlist') return `Playlist · ${(c.files || []).length} song${(c.files || []).length === 1 ? '' : 's'}`;
    return 'Note';
  }
  function nextNumber() {
    let max = 0;
    for (const c of show.cues) { const n = parseFloat(c.number); if (isFinite(n) && n > max) max = n; }
    return String(Math.floor(max) + 1);
  }
  // a number for a cue put in at index i: the next whole number at the end, or one between its neighbours
  function numberAt(i) {
    const nums = show.cues.map((c) => parseFloat(c.number));
    let prev = -Infinity, next = Infinity;
    for (let j = i - 1; j >= 0; j--) if (isFinite(nums[j])) { prev = nums[j]; break; }
    for (let j = i; j < nums.length; j++) if (isFinite(nums[j])) { next = nums[j]; break; }
    if (next === Infinity) return nextNumber();
    const taken = new Set(show.cues.map((c) => c.number));
    const base = prev === -Infinity ? 0 : prev;
    for (const step of [1, 0.5, 0.1, 0.01]) {
      const cand = +(Math.floor(base / step) * step + step).toFixed(2);
      if (cand > base && cand < next && !taken.has(String(cand))) return String(cand);
    }
    return '';
  }
  function cueLength(c) {
    if (c.type === 'audio') {
      const d = c.file && durations.get(c.file.path);
      if (!d) return null;
      const out = c.outPoint > 0 ? Math.min(c.outPoint, d) : d;
      return c.loop ? Infinity : Math.max(0, out - (c.inPoint || 0));
    }
    if (c.type === 'fade') return c.duration;
    if (c.type === 'wait') return c.duration;
    if (c.type === 'stop') return c.fade || 0;
    if (c.type === 'playlist') {
      if (c.loop) return Infinity;
      let t = 0; for (const f of c.files || []) { const d = durations.get(f.path); if (!d) return null; t += d + (c.gap || 0); }
      return t;
    }
    if (c.type === 'group') {
      let t = 0; for (const id of c.members || []) { const m = cueById(id); if (!m || m.type === 'group') continue; const l = cueLength(m); if (l === null) return null; t = Math.max(t, (m.preWait || 0) + l); }
      return t;
    }
    return 0;
  }
  function showFileRefs() {
    const out = [];
    for (const c of allCues()) { if (c.file) out.push(c.file); for (const f of c.files || []) out.push(f); }
    for (const p of allPads()) if (p.file) out.push(p.file);
    return out;
  }

  // ---------- loading audio ----------
  async function loadFile(f) {
    if (!f || !f.path) return null;
    try {
      const buf = await engine.load(f.path);
      durations.set(f.path, buf.duration);
      if (missing.delete(f.path)) scheduleRender();
      return buf;
    } catch (e) {
      missing.add(f.path);
      scheduleRender();
      return null;
    }
  }
  async function resolveShowFiles() {
    // find every file (absolute, or next to the show), then decode them all so GO is instant
    const files = showFileRefs();
    for (const f of files) {
      const found = await window.sc.resolve({ showPath, file: f });
      if (found && found !== f.path) f.path = found;
      if (!found) missing.add(f.path);
    }
    renderAll();
    for (const f of files) if (!missing.has(f.path)) await loadFile(f);
    renderAll();
  }
  let renderQueued = false;
  function scheduleRender() { if (renderQueued) return; renderQueued = true; requestAnimationFrame(() => { renderQueued = false; renderAll(); }); }

  // ---------- playback: cues ----------
  // runs: cueId -> { cue, status: 'waiting'|'running'|'paused', voices:Set, endsAt, startedAt, total, timers:[] }
  const runs = new Map();
  // ctx-time scheduler (keeps working when paused: tasks shift)
  let tasks = []; // { at, fn, cueId, tag }
  let pausedAll = false; let pausedAt = 0;
  function schedule(delay, fn, cueId, tag) { const t = { at: engine.now() + delay, fn, cueId, tag }; tasks.push(t); return t; }
  function cancelTasks(cueId) { tasks = tasks.filter((t) => t.cueId !== cueId); }
  setInterval(() => {
    if (pausedAll || !tasks.length) return;
    const now = engine.now();
    const due = tasks.filter((t) => t.at <= now + 0.002);
    if (!due.length) return;
    tasks = tasks.filter((t) => t.at > now + 0.002);
    for (const t of due) { try { t.fn(); } catch (e) { console.error(e); } }
  }, 4);

  function nextCueAfter(c) { if (!c) return null; const l = listOf(c.id); const i = l.findIndex((x) => x.id === c.id); return i >= 0 ? l[i + 1] || null : null; }

  let lastGo = 0;
  function go() {
    engine.resume();
    const now = performance.now();
    if (now - lastGo < (show.settings.goGuard || 0) * 1000) return;
    lastGo = now;
    if (pausedAll) { resumeAll(); }
    const c = cueById(playhead);
    flashGo();
    if (!c) return;
    // the playhead moves past the whole chain of auto-continue / auto-follow cues
    let last = c;
    while (last.cont !== 'none' && nextCueAfter(last)) last = nextCueAfter(last);
    const after = nextCueAfter(last);
    playhead = after ? after.id : null;
    selCue = playhead || selCue;
    fireCue(c);
    renderCues(); renderStandby(); renderInspector();
    scrollToCue(playhead);
  }

  function fireCue(c, { preview = false } = {}) {
    if (!c) return;
    if (c.type === 'note') { if (!preview && c.cont !== 'none') fireCue(nextCueAfter(c)); return; }
    // firing a cue that is already running restarts it (stops the old one fast)
    if (runs.has(c.id)) stopCue(c.id, 0.05);
    const run = { cue: c, status: 'waiting', voices: new Set(), startedAt: engine.now(), total: c.preWait || 0, preview };
    runs.set(c.id, run);
    run.preEnd = engine.now() + (c.preWait || 0);
    const action = () => {
      if (runs.get(c.id) !== run) return;
      run.status = 'running';
      run.startedAt = engine.now();
      startAction(c, run);
      if (!preview && c.cont === 'continue') fireCue(nextCueAfter(c));
    };
    if (c.preWait > 0) schedule(c.preWait, action, c.id, 'prewait'); else action();
    scheduleRender();
  }

  function finishCue(c, run) {
    if (runs.get(c.id) !== run) return;
    runs.delete(c.id);
    cancelTasks(c.id);
    if (!run.preview && !run.stopped && c.cont === 'follow') fireCue(nextCueAfter(c));
    scheduleRender();
  }

  function targetsOf(c) {
    if (c.target === '*') return [...runs.values()].filter((r) => r.cue.id !== c.id && (r.cue.type === 'audio' || r.cue.type === 'playlist'));
    const r = runs.get(c.target);
    return r ? [r] : [];
  }

  async function startAction(c, run) {
    if (c.type === 'audio') {
      if (!c.file) { finishCue(c, run); return; }
      const buf = await loadFile(c.file);
      if (!buf) { toast(`Can't find ${c.file.name}`, true); finishCue(c, run); return; }
      if (runs.get(c.id) !== run || run.stopped) return;
      if (c.xfade > 0 && !run.preview) crossfadeOthers(c, c.xfade);
      const v = (run.preview ? previewEngine() : engine).play(buf, { inPoint: c.inPoint, outPoint: c.outPoint, loop: c.loop, volume: c.volume, pan: c.pan, fadeIn: Math.max(c.fadeIn || 0, c.xfade || 0), fadeOut: c.fadeOut, curve: c.curve, bus: c.duck < 0 ? 'fg' : 'cues', out: run.preview ? 0 : c.out | 0 }, { id: c.id, kind: 'cue' });
      run.voices.add(v);
      run.total = v.loop ? Infinity : v.length;
      v.onEnd = () => { run.voices.delete(v); if (!run.voices.size) finishCue(c, run); };
      if (pausedAll) v.pause();
    } else if (c.type === 'fade') {
      const targets = targetsOf(c);
      const g = dbToGain(c.level);
      run.total = c.duration;
      run.fade = { targets, gain: g, endsAt: engine.now() + c.duration };
      for (const r of targets) for (const v of r.voices) v.fadeTo(g, c.duration, c.curve);
      schedule(c.duration, () => {
        if (c.stopWhenDone && g === 0) for (const r of targets) stopCue(r.cue.id, 0);
        finishCue(c, run);
      }, c.id, 'fade');
    } else if (c.type === 'stop') {
      const ids = c.target === '*' ? [...runs.keys()].filter((id) => id !== c.id) : [c.target];
      for (const id of ids) stopCue(id, c.fade || 0);
      run.total = c.fade || 0;
      schedule(c.fade || 0, () => finishCue(c, run), c.id, 'stop');
    } else if (c.type === 'wait') {
      run.total = c.duration;
      schedule(c.duration, () => finishCue(c, run), c.id, 'wait');
    } else if (c.type === 'control') {
      run.total = 0;
      sendControl(c).then((err) => { if (err) toast(`${cueLabel(c)}: ${err}`, true); });
      finishCue(c, run);
    } else if (c.type === 'group') {
      // a group starts all of its cues at the same moment
      for (const id of c.members || []) { const m = cueById(id); if (m && m.id !== c.id && m.type !== 'group') fireCue(m, { preview: run.preview }); }
      run.total = 0;
      finishCue(c, run);
    } else if (c.type === 'playlist') {
      const files = (c.files || []).filter(Boolean);
      if (!files.length) { finishCue(c, run); return; }
      if (c.xfade > 0 && !run.preview) crossfadeOthers(c, c.xfade);
      const order = () => { const o = files.map((_, i) => i); if (c.shuffle) for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; } return o; };
      run.order = order(); run.idx = -1;
      run.next = async (first) => {
        if (runs.get(c.id) !== run || run.stopped) return;
        run.idx++;
        if (run.idx >= run.order.length) { if (!c.loop) { if (!run.voices.size) finishCue(c, run); return; } run.order = order(); run.idx = 0; }
        const f = files[run.order[run.idx]];
        const buf = await loadFile(f);
        if (runs.get(c.id) !== run || run.stopped) return;
        if (!buf) { toast(`Can't find ${f.name}`, true); run.next(); return; }
        const v = (run.preview ? previewEngine() : engine).play(buf, { volume: c.volume || 0, fadeIn: first ? Math.max(0, c.xfade || 0) : 0, bus: c.duck < 0 ? 'fg' : 'cues', out: run.preview ? 0 : c.out | 0 }, { id: c.id, kind: 'cue' });
        run.voices.add(v); run.track = stripExt(f.name); run.total = v.length;
        v.onEnd = () => {
          run.voices.delete(v);
          if (runs.get(c.id) !== run || run.stopped || run.skipping) { if (!run.voices.size && !run.skipping) finishCue(c, run); return; }
          if (c.gap > 0) schedule(c.gap, () => run.next(), c.id, 'gap'); else run.next();
        };
        if (pausedAll) v.pause();
        scheduleRender();
      };
      run.next(true);
    }
  }
  // ---------- control cues: Companion, lighting desks, anything that speaks OSC, HTTP or MIDI ----------
  const oscArgs = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).map((x) => (/^-?\d+$/.test(x) ? { t: 'i', v: +x } : /^-?\d*\.\d+$/.test(x) ? { t: 'f', v: +x } : { t: 's', v: x.replace(/^"|"$/g, '') }));
  async function sendControl(c) {
    try {
      if (c.preset === 'companion') return await httpSend({ url: `http://${c.host}:${c.port || 8000}/api/location/${c.page | 0}/${c.row | 0}/${c.col | 0}/press`, method: 'POST' });
      if (c.preset === 'http') return await httpSend({ url: c.url, method: c.method || 'GET', body: c.body || '' });
      if (c.preset === 'eos') return await oscSend({ host: c.host, port: c.port || 8000, address: `/eos/cue/${c.eosList | 0 || 1}/${String(c.eosCue).trim()}/fire`, args: [] });
      if (c.preset === 'osc') return await oscSend({ host: c.host, port: c.port, address: c.address, args: oscArgs(c.args) });
      if (c.preset === 'midi') {
        if (!midiAccess) return 'MIDI is not available';
        const outs = [...midiAccess.outputs.values()];
        const o = outs.find((x) => x.name === c.midiOut) || (!c.midiOut && outs[0]);
        if (!o) return c.midiOut ? `${c.midiOut} is not plugged in` : 'No MIDI output found';
        const ch = Math.max(0, Math.min(15, (c.midiCh | 0) - 1)), n = c.midiNum & 127, v = c.midiVal & 127;
        if (c.midiType === 'cc') o.send([0xb0 | ch, n, v]);
        else if (c.midiType === 'pc') o.send([0xc0 | ch, n]);
        else { o.send([0x90 | ch, n, v || 127]); setTimeout(() => o.send([0x80 | ch, n, 0]), 120); }
        return '';
      }
    } catch (e) { return e.message || String(e); }
    return '';
  }
  async function oscSend(m) { if (!window.sc.oscSend) return 'OSC needs the Mac or Windows app'; const r = await window.sc.oscSend(m); return r && r.error ? r.error : ''; }
  async function httpSend(m) { const r = await window.sc.httpSend(m); return r && r.error ? r.error : ''; }

  // ---------- triggers: time of day, incoming MIDI timecode ----------
  let mtc = { q: new Array(8).fill(0), secs: -1, at: 0, rate: 30 };
  const tcSecs = (s, fps = 30) => { const m = String(s || '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:[:;.](\d{1,2}))?$/); if (!m) return null; return (+m[1]) * 3600 + (+m[2]) * 60 + (+(m[3] || 0)) + (m[4] ? (+m[4]) / fps : 0); };
  const fmtTc = (t, fps) => { const f = Math.floor((t % 1) * fps + 1e-6); t = Math.floor(t); return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60, f].map((x) => String(x).padStart(2, '0')).join(':'); };
  function onMtcTime(t) {
    const prev = mtc.secs; mtc.secs = t; mtc.at = performance.now();
    if (!show.settings.triggersArmed || prev < 0 || t <= prev || t - prev > 1) return;
    for (const c of allCues()) if (c.trig === 'mtc') { const at = tcSecs(c.trigAt, mtc.rate); if (at !== null && prev < at && at <= t) fireCue(c); }
  }
  function onMtcQuarter(d) {
    const piece = d >> 4; mtc.q[piece] = d & 0x0f;
    if (piece !== 7) return;
    const q = mtc.q; const rateCode = (q[7] >> 1) & 3; mtc.rate = [24, 25, 29.97, 30][rateCode];
    const fr = q[0] | (q[1] << 4), s = q[2] | (q[3] << 4), m = q[4] | (q[5] << 4), h = q[6] | ((q[7] & 1) << 4);
    onMtcTime(h * 3600 + m * 60 + s + (fr + 2) / Math.round(mtc.rate)); // quarter frames describe the time two frames ago
  }
  let lastClock = -1;
  setInterval(() => {
    const d = new Date(); const now = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000;
    const prev = lastClock; lastClock = now;
    if (!show.settings.triggersArmed || prev < 0 || now <= prev || now - prev > 2) return;
    for (const c of allCues()) if (c.trig === 'clock') { const at = tcSecs(c.trigAt); if (at !== null && prev < at && at <= now) fireCue(c); }
    const tc = $('#tcIn'); if (tc) tc.textContent = mtc.secs >= 0 && performance.now() - mtc.at < 1500 ? `${fmtTc(mtc.secs, Math.round(mtc.rate))} (${mtc.rate} fps)` : 'None coming in';
  }, 50);
  function setArmed(on) { show.settings.triggersArmed = !!on; markDirty(); renderArm(); }
  function renderArm() { const on = !!show.settings.triggersArmed; $('#trigPill').hidden = !on || !allCues().some((c) => c.trig); $('#trigArm').checked = on; }

  function crossfadeOthers(c, t) {
    for (const [id, r] of runs) if (id !== c.id && !r.preview && (r.cue.type === 'audio' || r.cue.type === 'playlist') && r.status !== 'waiting') stopCue(id, t);
  }
  function skipSong(id) {
    const run = runs.get(id); if (!run || !run.next) return;
    run.skipping = true;
    for (const v of [...run.voices]) v.stop(0.4);
    setTimeout(() => { run.skipping = false; run.next(); }, 450);
  }

  function stopCue(id, fade = 0) {
    const run = runs.get(id);
    if (!run) return;
    run.stopped = true;
    cancelTasks(id);
    if (run.voices.size) { for (const v of [...run.voices]) v.stop(fade); }
    else { runs.delete(id); }
    // make sure it leaves the list even if a voice never reports back
    setTimeout(() => { if (runs.get(id) === run) { runs.delete(id); scheduleRender(); } }, fade * 1000 + 400);
    scheduleRender();
  }

  function stopAll(fade = show.settings.stopAllFade) {
    tasks = [];
    for (const id of [...runs.keys()]) stopCue(id, fade);
    stopAllPads(fade);
    if (pausedAll) { pausedAll = false; $('#pauseBtn').classList.remove('on'); }
    scheduleRender();
  }
  function fadeAll() {
    const t = show.settings.fadeAllTime || 3;
    tasks = tasks.filter((x) => x.tag !== 'prewait'); // nothing new starts
    for (const [id, r] of runs) { if (r.status === 'waiting') { runs.delete(id); continue; } stopCue(id, t); }
    stopAllPads(t);
    toast(`Fading out everything over ${t}s`);
  }
  function pauseAll() {
    if (pausedAll) return resumeAll();
    pausedAll = true; pausedAt = engine.now();
    for (const v of engine.voices) v.pause();
    for (const r of runs.values()) if (r.status === 'running') r.status = 'paused';
    $('#pauseBtn').classList.add('on');
    scheduleRender();
  }
  function resumeAll() {
    if (!pausedAll) return;
    const shift = engine.now() - pausedAt;
    for (const t of tasks) t.at += shift;
    pausedAll = false;
    for (const v of engine.voices) v.resumePlay();
    for (const r of runs.values()) {
      if (r.status === 'paused') r.status = 'running';
      r.startedAt += shift; if (r.preEnd) r.preEnd += shift;
      if (r.fade) { // finish the rest of a fade that was cut by the pause
        r.fade.endsAt += shift;
        const left = r.fade.endsAt - engine.now();
        if (left > 0) for (const t of r.fade.targets) for (const v of t.voices) v.fadeTo(r.fade.gain, left, r.cue.curve);
      }
    }
    $('#pauseBtn').classList.remove('on');
    scheduleRender();
  }

  // ---------- playback: pads ----------
  const padVoices = new Map(); // padId -> Set<Voice>
  async function padDown(pad) {
    if (!pad || !pad.file) return;
    engine.resume();
    hitPad(pad.id);
    const playing = padVoices.get(pad.id);
    const isPlaying = playing && [...playing].some((v) => v.state !== 'done');
    if (pad.mode === 'toggle' && isPlaying) { stopPad(pad, pad.fadeOut); return; }
    if (pad.mode === 'oneshot' && isPlaying) stopPad(pad, 0.02); // restart
    if (pad.choke) for (const p of allPads()) if (p.id !== pad.id && p.choke === pad.choke) stopPad(p, Math.min(0.3, p.fadeOut || 0.05));
    const buf = await loadFile(pad.file);
    if (!buf) { toast(`Can't find ${pad.file.name}`, true); return; }
    if (pad.mode === 'hold' && !heldPads.has(pad.id)) return; // let go before it loaded
    const v = engine.play(buf, { inPoint: pad.inPoint, outPoint: pad.outPoint, loop: pad.loop, volume: pad.volume, pan: pad.pan, fadeIn: pad.fadeIn, fadeOut: pad.mode === 'hold' ? 0 : 0, bus: 'pads', out: pad.out | 0 }, { id: pad.id, kind: 'pad' });
    if (!padVoices.has(pad.id)) padVoices.set(pad.id, new Set());
    padVoices.get(pad.id).add(v);
    v.onEnd = () => { const s = padVoices.get(pad.id); if (s) { s.delete(v); if (!s.size) padVoices.delete(pad.id); } scheduleRender(); };
    scheduleRender();
  }
  const heldPads = new Set();
  function padUp(pad) {
    if (!pad) return;
    heldPads.delete(pad.id);
    if (pad.mode === 'hold') stopPad(pad, pad.fadeOut);
  }
  function stopPad(pad, fade = 0) {
    const s = padVoices.get(pad.id);
    if (!s) return;
    for (const v of [...s]) v.stop(fade);
  }
  function stopAllPads(fade = 0) { for (const id of [...padVoices.keys()]) { const p = padById(id); if (p) stopPad(p, fade); else for (const v of padVoices.get(id)) v.stop(fade); } }
  function hitPad(id) { const el = $(`.pad[data-id="${id}"]`); if (el) { el.classList.add('hit'); setTimeout(() => el.classList.remove('hit'), 90); } }
  function triggerPadDown(pad) { heldPads.add(pad.id); padDown(pad); }

  // ---------- rendering ----------
  function renderAll() {
    renderLists(); renderArm();
    $('#showName').value = show.name;
    document.title = `${show.name}${dirty ? ' •' : ''} · Selene Cue`;
    renderCues(); renderStandby(); renderPads(); renderBanks(); renderInspector();
  }

  function contLabel(c) {
    if (c.trig && c.trigAt) return `<b>${c.trig === 'clock' ? '⏱' : 'TC'} ${esc(c.trigAt)}</b>`;
    if (c.cont === 'continue') return '<b>↳ with next</b>';
    if (c.cont === 'follow') return '<b>↳ then next</b>';
    return '';
  }
  function targetText(c) {
    if (c.type === 'audio') return c.file ? esc(c.file.name) : '<span style="color:var(--dim)">No file</span>';
    if (c.type === 'control') return esc(c.preset === 'http' ? c.url : c.preset === 'midi' ? (c.midiOut || 'MIDI out') : `${c.host}:${c.port}`);
    if (c.type === 'group') { const ms = (c.members || []).map(cueById).filter(Boolean); return ms.length ? esc(ms.map((m) => m.number || m.name || defaultName(m)).join(', ')) : '<span style="color:var(--dim)">Pick cues</span>'; }
    if (c.type === 'playlist') { const fs = c.files || []; return fs.length ? esc(fs.slice(0, 3).map((f) => stripExt(f.name)).join(', ') + (fs.length > 3 ? ` +${fs.length - 3}` : '')) + (c.shuffle ? ' · shuffle' : '') + (c.loop ? ' · loop' : '') : '<span style="color:var(--dim)">Add songs</span>'; }
    if (c.type === 'fade' || c.type === 'stop') {
      if (c.target === '*') return 'Everything playing';
      const t = cueById(c.target); return t ? esc(cueLabel(t)) : '<span style="color:var(--dim)">Pick a cue</span>';
    }
    return '';
  }
  function renderCues() {
    const list = $('#cueList');
    $('#cueEmpty').hidden = show.cues.length > 0;
    if (!playhead && show.cues.length && !runs.size) { /* leave at end after the last GO */ }
    list.innerHTML = show.cues.map((c) => {
      const len = cueLength(c);
      const miss = c.type === 'audio' && c.file && missing.has(c.file.path);
      const r = runs.get(c.id);
      const cls = ['cue', c.type === 'note' ? 'note' : '', c.id === selCue ? 'sel' : '', c.id === playhead ? 'ph' : '', r ? r.status : ''].join(' ');
      return `<div class="${cls}" data-id="${c.id}" draggable="${!locked}">
        ${COLORS[c.color] ? `<span class="colorbar" style="background:${COLORS[c.color]}"></span>` : ''}
        <span class="c-ph"></span>
        <span class="c-num">${esc(c.number)}</span>
        <span class="c-type"><i class="ty ty-${c.type}" title="${TYPE_LABEL[c.type]}"></i></span>
        <span class="c-name">${esc(c.name || defaultName(c))}${c.notes ? `<small>${esc(c.notes)}</small>` : ''}</span>
        <span class="c-target${miss ? ' missing' : ''}">${miss ? '⚠ Missing: ' : ''}${targetText(c)}</span>
        <span class="c-pre">${c.preWait ? fmt(c.preWait) : ''}</span>
        <span class="c-dur">${c.type === 'note' ? '' : len === null ? '…' : fmt(len)}</span>
        <span class="c-cont">${contLabel(c)}</span>
        <i class="prog"></i>
      </div>`;
    }).join('');
  }
  function renderStandby() {
    const c = cueById(playhead);
    $('#sbNum').textContent = c ? (c.number || '•') : '—';
    $('#sbName').textContent = c ? (c.name || defaultName(c)) : (show.cues.length ? 'End of cue list' : 'Add cues to start');
    $('#sbNotes').textContent = c ? c.notes || '' : '';
    $('#goBtn').disabled = !c;
  }
  function scrollToCue(id) { const el = id && $(`.cue[data-id="${id}"]`); if (el) el.scrollIntoView({ block: 'nearest' }); }

  function renderBanks() {
    $('#bankTabs').innerHTML = show.banks.map((b, i) => `<button class="${i === bankIdx ? 'on' : ''}" data-bank="${i}" title="${esc(b.name)}">${esc(b.name)}</button>`).join('');
    $('#mnav').innerHTML = (show.lists.length > 1 ? show.lists.map((l, i) => `<button data-mv="cues" data-list="${i}" class="${view === 'cues' && i === show.curList ? 'on' : ''}">${esc(l.name)}</button>`).join('') : `<button data-mv="cues" class="${view === 'cues' ? 'on' : ''}">Cues</button>`) +
      show.banks.map((b, i) => `<button data-bank="${i}" class="${view === 'pads' && i === bankIdx ? 'on' : ''}">${esc(b.name)}</button>`).join('');
    renderQuickPads();
  }
  // small waveform for pads, cached per file
  const waveCache = new Map();
  const padPreload = new Set();
  function padWave(path) {
    if (!path) return '';
    if (waveCache.has(path)) return waveCache.get(path);
    const peaks = engine.peaks.get(path);
    if (!peaks) return '';
    const n = peaks.length / 2, bars = 44, per = Math.max(1, Math.floor(n / bars));
    const vals = [];
    for (let b = 0; b < bars; b++) { let m = 0; for (let i = b * per; i < Math.min(n, (b + 1) * per); i++) m = Math.max(m, Math.abs(peaks[i * 2]), Math.abs(peaks[i * 2 + 1])); vals.push(m); }
    const top = Math.max(...vals, 1e-4);
    const svg = `<svg viewBox="0 0 ${bars * 3} 20" preserveAspectRatio="none">${vals.map((v, i) => { const h = Math.max(1.5, (v / top) * 20); return `<rect x="${i * 3}" y="${((20 - h) / 2).toFixed(2)}" width="2" height="${h.toFixed(2)}" rx=".6"/>`; }).join('')}</svg>`;
    waveCache.set(path, svg);
    return svg;
  }
  function padLen(p) {
    const dur = p.file && engine.durations.get(p.file.path);
    if (!dur) return null;
    const end = p.outPoint > 0 ? Math.min(p.outPoint, dur) : dur;
    return Math.max(0, end - (p.inPoint || 0));
  }
  const MODE_TXT = { oneshot: '1-shot', toggle: 'Toggle', hold: 'Hold', overlap: 'Overlap' };
  function fmtShort(t) { if (t === Infinity) return '∞'; t = Math.max(0, t); const m = Math.floor(t / 60), s = Math.floor(t % 60); return `${m}:${String(s).padStart(2, '0')}`; }
  function padHtml(p, i, bi, cls = 'pad') {
    const letter = String.fromCharCode(65 + (bi % 26));
    if (!p.file && !p.name) return `<button class="${cls} empty-pad${p.id === selPad ? ' sel' : ''}" data-id="${p.id}" data-i="${i}"><span class="ptop"><span class="pid">${letter}${i + 1}</span>${p.key ? `<span class="pkey">${esc(p.key)}</span>` : ''}</span><span class="pempty">+ Add a sound</span></button>`;
    const col = COLORS[p.color] || '#6b6e77';
    const miss = p.file && missing.has(p.file.path);
    const playing = padVoices.has(p.id);
    const len = padLen(p);
    const modeTxt = p.loop ? 'Loop' : MODE_TXT[p.mode];
    return `<button class="${cls}${p.id === selPad ? ' sel' : ''}${playing ? ' playing' : ''}${p.loop ? ' looping' : ''}${miss ? ' missing' : ''}" data-id="${p.id}" data-i="${i}" style="--pc:${col}">
        <span class="pedge"></span><span class="pfill"></span>
        <span class="ptop"><span class="pid">${letter}${i + 1}</span>${p.key ? `<span class="pkey">${esc(p.key)}</span>` : ''}<span class="led"></span></span>
        <span class="pname">${miss ? '⚠ ' : ''}${esc(p.name || (p.file ? stripExt(p.file.name) : ''))}</span>
        <span class="pwave">${padWave(p.file && p.file.path)}</span>
        <span class="pmeta"><span class="pmode">${playing ? (p.loop ? 'Loop' : 'Play') : modeTxt}</span><span class="ptime">${p.loop ? '∞' : len === null ? '' : fmtShort(len)}</span></span>
      </button>`;
  }
  function renderPads() {
    const bank = show.banks[bankIdx];
    if (!bank) return;
    const grid = $('#padGrid');
    grid.style.setProperty('--cols', bank.cols || 4);
    grid.innerHTML = bank.pads.map((p, i) => padHtml(p, i, bankIdx)).join('');
    renderQuickPads();
    // load this bank's sounds so waveforms and lengths show (and pads fire instantly)
    for (const p of bank.pads) if (p.file && !padPreload.has(p.file.path) && !missing.has(p.file.path)) { padPreload.add(p.file.path); loadFile(p.file).then(scheduleRender, () => {}); }
  }
  // quick pads under the cue list (phone): first sounds of the effects bank
  function quickBank() {
    let bi = show.banks.findIndex((b) => /effect/i.test(b.name));
    if (bi < 0) bi = show.banks.findIndex((b) => b.pads.some((p) => p.file));
    return bi;
  }
  function renderQuickPads() {
    const box = $('#quickPads'); if (!box) return;
    const bi = quickBank();
    const bank = show.banks[bi];
    const pads = bank ? bank.pads.map((p, i) => [p, i]).filter(([p]) => p.file).slice(0, 4) : [];
    box.hidden = !pads.length;
    box.innerHTML = pads.length ? `<div class="qh">Quick pads · ${esc(bank.name)}</div><div class="qgrid">${pads.map(([p, i]) => padHtml(p, i, bi, 'pad qpad')).join('')}</div>` : '';
    const hot = $('#hotPads'); if (!hot) return;
    const hp = bank ? bank.pads.map((p, i) => [p, i]).filter(([p]) => p.file).slice(0, 8) : [];
    hot.hidden = !hp.length;
    hot.innerHTML = hp.length ? `<div class="qh">Hot pads · ${esc(bank.name)}</div><div class="qgrid">${hp.map(([p, i]) => padHtml(p, i, bi, 'pad qpad')).join('')}</div>` : '';
  }

  // live progress (60 fps): active list, cue progress bars, pad fills, meters, clock
  // big horizontal meters with peak hold (2 s) and a dB readout
  const bmHold = [{ v: -120, t: 0 }, { v: -120, t: 0 }];
  let bmWidth = 0;
  function bigMeterFrame(l, r) {
    const bar = $('#bmL')?.parentElement; if (!bar) return;
    const w = bar.clientWidth; if (w && w !== bmWidth) { bmWidth = w; $('#bigMeter').style.setProperty('--bmw', w + 'px'); }
    const t = performance.now();
    [[l, 'L'], [r, 'R']].forEach(([g, k], i) => {
      const db = 20 * Math.log10(g || 1e-6);
      const pct = Math.max(0, Math.min(100, (db + 60) / 60 * 100));
      $('#bm' + k).style.width = pct + '%';
      const h = bmHold[i];
      if (db >= h.v || t - h.t > 2000) { h.v = db; h.t = t; }
      const pk = $('#bmP' + k); pk.style.left = `calc(${Math.max(0, Math.min(100, (h.v + 60) / 60 * 100))}% - 2px)`;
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
  function frame() {
    const now = engine.now();
    // meters
    const [l, r] = engine.meterLevels();
    const toPct = (g) => Math.max(0, Math.min(100, ((20 * Math.log10(g || 1e-6)) + 60) / 60 * 100));
    $('#mL').style.height = toPct(l) + '%'; $('#mR').style.height = toPct(r) + '%';
    if (prefs.bigMeter !== false) bigMeterFrame(l, r);
    // clock
    const d = new Date(); const clk = d.toTimeString().slice(0, 8); $('#clock').textContent = clk;
    const sub = `${clk} · ${show.cues.length} cue${show.cues.length === 1 ? '' : 's'}`; const ms = $('#mSub'); if (ms.textContent !== sub) ms.textContent = sub;
    // active list
    const items = [];
    for (const [id, run] of runs) {
      const c = run.cue;
      let el = 0, total = run.total, rem;
      if (run.status === 'waiting') { total = c.preWait; el = Math.max(0, (pausedAll ? pausedAt : now) - (run.preEnd - c.preWait)); rem = total - el; }
      else if (c.type === 'audio' || c.type === 'playlist') { const v = [...run.voices][0]; if (v) { el = v.position(); total = v.loop ? Infinity : v.length; rem = v.remaining(); } else { rem = 0; } }
      else { el = Math.max(0, (pausedAll ? pausedAt : now) - run.startedAt); rem = Math.max(0, total - el); }
      items.push({ id, kind: 'cue', num: c.number || '•', name: (c.name || defaultName(c)) + (run.track ? ' · ' + run.track : ''), el, total, rem, status: run.status });
    }
    for (const [id, set] of padVoices) {
      const p = padById(id); const v = [...set][0];
      if (!p || !v) continue;
      items.push({ id, kind: 'pad', num: p.key || 'Pad', name: p.name || (p.file ? stripExt(p.file.name) : 'Pad'), el: v.position(), total: v.loop ? Infinity : v.length, rem: v.remaining(), status: v.state === 'paused' ? 'paused' : 'running' });
    }
    renderActive(items);
    // ducking: the deepest dip asked for by anything playing
    let duck = 0;
    for (const r of runs.values()) if (r.status === 'running' && r.cue.duck < 0 && !r.preview) duck = Math.min(duck, r.cue.duck);
    for (const [id, set] of padVoices) { const p = padById(id); if (p && p.duck < 0 && set.size) duck = Math.min(duck, p.duck); }
    if (micOn) {
      const lv = engine.micLevel(); const t = engine.now();
      if (lv > (prefs.mic?.threshold ?? -40)) micHold = t + 0.8;
      const talking = t < micHold;
      if (talking && prefs.mic?.duck < 0) duck = Math.min(duck, prefs.mic.duck);
      $('#micBtn').classList.toggle('talk', talking);
      const mm = $('#micMeter'); if (mm && !$('#settings').hidden) mm.style.width = Math.max(0, Math.min(100, (lv + 60) / 60 * 100)) + '%';
    }
    if (duck !== lastDuck) { lastDuck = duck; engine.setDuck(duck); }
    // Selene Voice: duck everything while any source is on; let go by itself after 3 s without a heartbeat
    let vd = 0; const tnow = performance.now();
    for (const [k, v] of voiceDucks) { if (tnow - v.at > 3000) voiceDucks.delete(k); else vd = Math.min(vd, -v.depth); }
    if (vd !== lastVoiceDuck) { lastVoiceDuck = vd; engine.setVoiceDuck(vd); }
    document.body.classList.toggle('has-active', items.length > 0);
    nativeState(items.length > 0);
    $('#mPause').classList.toggle('on', $('#pauseBtn').classList.contains('on'));
    lastItems = items;
    // cue rows
    for (const it of items) {
      if (it.kind === 'cue') {
        const row = $(`.cue[data-id="${it.id}"] .prog`);
        if (row) row.style.width = (it.total === Infinity ? 100 : it.total > 0 ? Math.min(100, it.el / it.total * 100) : 0) + '%';
      } else {
        for (const pe of $$(`.pad[data-id="${it.id}"]`)) {
          const pf = pe.querySelector('.pfill');
          if (pf) pf.style.width = (it.total === Infinity ? 100 : Math.min(100, it.el / it.total * 100)) + '%';
          const pt = pe.querySelector('.ptime');
          if (pt) pt.textContent = it.rem === Infinity ? '∞' : '−' + fmtShort(it.rem);
        }
      }
    }
    // inspector waveform playhead
    drawWavePlayhead();
    requestAnimationFrame(frame);
  }

  // iPhone/iPad app: tell the native side what is playing (lock screen, Spotify ducking)
  let lastNative = '';
  function nativeState(playing) {
    const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.selene;
    if (!h) return;
    const c = cueById(playhead);
    const st = { type: 'state', playing, standby: c ? `${c.number || ''} ${c.name || defaultName(c)}`.trim() : '', show: show.name };
    const k = JSON.stringify(st);
    if (k !== lastNative) { lastNative = k; try { h.postMessage(st); } catch (e) { /* ignore */ } }
  }
  let lastItems = [];
  let lastDuck = 0;
  let micOn = false, micHold = 0;
  async function setMic(on) {
    if (on) {
      try { await engine.resume(); await engine.startMic(prefs.mic?.deviceId || '', { volume: prefs.mic?.volume || 0, out: prefs.mic?.out | 0 }); micOn = true; toast('Live mic on'); }
      catch (e) { micOn = false; toast(`Could not open the microphone: ${e.message || e.name}`, true); }
    } else { engine.stopMic(); micOn = false; micHold = 0; }
    $('#micBtn').classList.toggle('on', micOn); $('#micBtn').classList.remove('talk');
    $('#micOn').checked = micOn;
  }
  let lastActiveKey = '';
  function renderActive(items) {
    const box = $('#activeList');
    const key = items.map((i) => i.kind + i.id + i.status).join('|');
    if (key !== lastActiveKey) {
      lastActiveKey = key;
      $('.active-h').textContent = items.length ? `Active · ${items.length}` : 'Playing';
      if (!items.length) { box.innerHTML = '<div class="active-none">Nothing playing</div>'; return; }
      box.innerHTML = items.map((i) => `<div class="ac ac-${i.kind} ${i.status}" data-kind="${i.kind}" data-id="${i.id}">
        <span class="num">${esc(i.num)}</span><span class="nm">${esc(i.name)}</span>
        <span class="bar"><i></i></span><span class="t el"></span><span class="t rem"></span>
        <button data-act="pause" title="Pause / resume this one"><svg viewBox="0 0 24 24"><path d="M7 5h3v14H7zM14 5h3v14h-3z"/></svg></button>
        <button data-act="stop" title="Stop this one"><svg viewBox="0 0 24 24"><path d="M6 6h12v12H6z"/></svg></button>
      </div>`).join('');
    }
    for (const i of items) {
      const row = box.querySelector(`.ac[data-kind="${i.kind}"][data-id="${i.id}"]`);
      if (!row) continue;
      row.querySelector('.bar i').style.width = (i.total === Infinity ? 100 : i.total > 0 ? Math.min(100, i.el / i.total * 100) : 0) + '%';
      row.querySelector('.el').textContent = fmt(i.el);
      const rem = row.querySelector('.rem');
      rem.textContent = i.rem === Infinity ? 'loop' : '−' + fmt(i.rem);
      rem.classList.toggle('warn', i.rem !== Infinity && i.rem < 10 && i.rem >= 5);
      rem.classList.toggle('end', i.rem !== Infinity && i.rem < 5);
    }
  }

  // ---------- inspector ----------
  function seg(name, value, opts) {
    return `<div class="seg" data-seg="${name}">${opts.map(([v, l]) => `<button data-v="${v}" class="${String(v) === String(value) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  }
  function swatches(value) {
    return `<div class="swatches" data-seg="color">${Object.entries(COLORS).map(([k, v]) => `<button data-v="${k}" class="${k === (value || '') ? 'on' : ''}${k ? '' : ' none'}" style="${v ? `background:${v}` : ''}" title="${k || 'None'}"></button>`).join('')}</div>`;
  }
  const num = (name, v, step = 0.1, min = 0, max = 3600, unit = 's') => `<div class="pair"><input type="number" data-k="${name}" value="${+(+v).toFixed(3)}" step="${step}" min="${min}" max="${max}"><span class="unit">${unit}</span></div>`;
  const vol = (name, v, min = -60, max = 10) => `<div class="pair"><input type="range" data-k="${name}" data-num="1" min="${min}" max="${max}" step="0.5" value="${v}"><output>${fmtDb(v)}</output></div>`;
  const panCtl = (v) => `<div class="pair"><input type="range" data-k="pan" data-num="1" min="-1" max="1" step="0.05" value="${v}"><output>${v == 0 ? 'C' : v < 0 ? 'L' + Math.round(-v * 100) : 'R' + Math.round(v * 100)}</output></div>`;
  const outSel = (v) => { const n = Math.floor((engine.channels || 2) / 2); if (n < 2) return ''; return `<div class="field"><label>Output</label><select data-k="out" data-num="1">${Array.from({ length: n }, (_, k) => `<option value="${k}" ${(v | 0) === k ? 'selected' : ''}>${2 * k + 1}-${2 * k + 2}${k === 0 ? ' (main)' : ''}</option>`).join('')}</select></div>`; };
  const duckSel = (v) => `<select data-k="duck" data-num="1">${[[0, 'No'], [-6, 'Dip −6 dB'], [-12, 'Dip −12 dB'], [-18, 'Dip −18 dB'], [-30, 'Dip −30 dB']].map(([d, l]) => `<option value="${d}" ${(+v || 0) === d ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  function fileBox(f) {
    const miss = f && missing.has(f.path);
    return `<div class="filebox${miss ? ' missing' : ''}"><span title="${esc(f ? f.path : '')}">${f ? (miss ? '⚠ Missing: ' : '') + esc(f.name) : 'No file'}</span>
      <button data-act="pick-file" class="edit-only">${f ? (miss ? 'Find…' : 'Replace…') : 'Choose…'}</button>${f && !miss ? '<button data-act="reveal">Show</button>' : ''}</div>`;
  }
  function waveBlock(item) {
    if (!item.file) return '';
    const d = durations.get(item.file.path);
    return `<div class="wave" id="wave"><canvas></canvas><div class="h in" data-h="in"></div><div class="h out" data-h="out"></div><div class="ph" hidden></div></div>
      <div class="wave-times"><span>In ${fmt(item.inPoint || 0)}</span><span>${d ? 'File ' + fmt(d) : 'Loading…'}</span><span>Out ${fmt(item.outPoint > 0 ? item.outPoint : d || 0)}</span></div>`;
  }

  let inspTarget = null; // {kind:'cue'|'pad', id}
  function renderInspector() {
    const body = $('#inspBody');
    let item = null, kind = null;
    if (view === 'cues' && selCue) { item = cueById(selCue); kind = 'cue'; }
    if (view === 'pads' && selPad) { item = padById(selPad); kind = 'pad'; }
    $('#inspEmpty').hidden = !!item; body.hidden = !item;
    inspTarget = item ? { kind, id: item.id } : null;
    if (!item) { body.innerHTML = ''; return; }
    // keep focus while typing: only rebuild if the target changed or no field is focused
    if (body.contains(document.activeElement) && body.dataset.for === item.id && document.activeElement.matches('input[type=text],input[type=number],textarea')) { updateWaveTimes(item); return; }
    body.dataset.for = item.id;
    let h = '';
    if (kind === 'cue') {
      const c = item;
      h += `<div class="insp-h"><i class="ty ty-${c.type}"></i>${TYPE_LABEL[c.type]} cue</div>`;
      h += `<div class="field"><label>Number</label><input type="text" data-k="number" value="${esc(c.number)}"></div>`;
      h += `<div class="field"><label>Name</label><input type="text" data-k="name" value="${esc(c.name)}" placeholder="${esc(defaultName(c))}"></div>`;
      h += `<div class="field wide"><textarea data-k="notes" placeholder="Notes for the operator (shown when standing by)">${esc(c.notes)}</textarea></div>`;
      h += `<div class="field"><label>Colour</label>${swatches(c.color)}</div>`;
      if (c.type === 'audio') {
        h += `<div class="field wide">${fileBox(c.file)}</div>`;
        h += waveBlock(c);
        h += `<div class="field"><label>Volume</label>${vol('volume', c.volume)}</div>`;
        h += `<div class="field"><label>Pan</label>${panCtl(c.pan)}</div>`;
        h += `<div class="field"><label>Fade in</label>${num('fadeIn', c.fadeIn)}</div>`;
        h += `<div class="field"><label>Fade out at end</label>${num('fadeOut', c.fadeOut)}</div>`;
        h += `<div class="field"><label>Fade shape</label>${seg('curve', c.curve, [['smooth', 'Smooth'], ['linear', 'Linear']])}</div>`;
        h += `<div class="field"><label></label><label class="check"><input type="checkbox" data-k="loop" ${c.loop ? 'checked' : ''}>Loop until stopped or faded</label></div>`;
        h += `<div class="field"><label>Crossfade</label>${num('xfade', c.xfade || 0)}</div><p class="hint">Above 0, starting this cue fades out the music already playing over that time while this fades in.</p>`;
        h += `<div class="field"><label>Dip other music</label>${duckSel(c.duck)}</div>`;
        h += outSel(c.out);
      }
      if (c.type === 'playlist') {
        h += `<div class="field wide"><div class="pl-list">${(c.files || []).map((f, i) => `<div class="pl-row${missing.has(f.path) ? ' missing' : ''}"><span class="pl-n">${i + 1}</span><span class="pl-name">${esc(stripExt(f.name))}</span><span class="pl-d">${durations.get(f.path) ? fmt(durations.get(f.path)) : ''}</span><button class="edit-only" data-act="pl-up" data-i="${i}" title="Move up">↑</button><button class="edit-only" data-act="pl-del" data-i="${i}" title="Remove">×</button></div>`).join('') || '<div class="pl-empty">No songs yet</div>'}</div></div>`;
        h += `<div class="btnrow"><button class="ghost edit-only" data-act="pl-add">Add songs…</button>${runs.has(c.id) ? '<button class="ghost" data-act="pl-skip">Next song</button>' : ''}</div>`;
        h += `<div class="field"><label></label><label class="check"><input type="checkbox" data-k="shuffle" ${c.shuffle ? 'checked' : ''}>Shuffle</label></div>`;
        h += `<div class="field"><label></label><label class="check"><input type="checkbox" data-k="loop" ${c.loop ? 'checked' : ''}>Start over after the last song</label></div>`;
        h += `<div class="field"><label>Volume</label>${vol('volume', c.volume || 0)}</div>`;
        h += `<div class="field"><label>Gap between</label>${num('gap', c.gap || 0)}</div>`;
        h += `<div class="field"><label>Crossfade in</label>${num('xfade', c.xfade || 0)}</div>`;
        h += `<div class="field"><label>Dip other music</label>${duckSel(c.duck)}</div>`;
        h += outSel(c.out);
      }
      if (c.type === 'control') {
        h += `<div class="field"><label>Send to</label>${seg('preset', c.preset, [['companion', 'Companion'], ['eos', 'Lights (Eos)'], ['osc', 'OSC'], ['http', 'HTTP'], ['midi', 'MIDI']])}</div>`;
        const tx = (k, ph, w) => `<input type="text" data-k="${k}" value="${esc(c[k] ?? '')}" placeholder="${ph || ''}"${w ? ` style="width:${w}px"` : ''}>`;
        const nm = (k, min, max) => `<input type="number" data-k="${k}" data-int="1" value="${c[k] | 0}" min="${min}" max="${max}" step="1" style="width:76px">`;
        if (c.preset !== 'midi' && c.preset !== 'http') h += `<div class="field"><label>Computer</label><div class="pair">${tx('host', 'IP address, e.g. 192.168.1.50')}<span class="unit">port</span>${nm('port', 1, 65535)}</div></div>`;
        if (c.preset === 'companion') h += `<div class="field"><label>Button</label><div class="pair"><span class="unit">page</span>${nm('page', 1, 99)}<span class="unit">row</span>${nm('row', 0, 99)}<span class="unit">col</span>${nm('col', 0, 99)}</div></div><p class="hint">Presses that button in Bitfocus Companion (Settings › HTTP API must be on; port 8000 by default). Use it to fire Showcaller apps, Stream Decks, lights or anything Companion controls.</p>`;
        if (c.preset === 'eos') h += `<div class="field"><label>Cue</label><div class="pair"><span class="unit">list</span>${nm('eosList', 1, 999)}<span class="unit">cue</span>${tx('eosCue', '1', 80)}</div></div><p class="hint">Fires a cue on an ETC Eos family desk over OSC (turn on OSC UDP receive in the desk's Shell settings; port 8000 by default).</p>`;
        if (c.preset === 'osc') h += `<div class="field"><label>Address</label>${tx('address', '/go')}</div><div class="field"><label>Values</label>${tx('args', 'e.g. 1 0.5 "text" (optional)')}</div>`;
        if (c.preset === 'http') h += `<div class="field"><label>URL</label>${tx('url', 'http://192.168.1.50:8000/…')}</div><div class="field"><label>Method</label>${seg('method', c.method, [['GET', 'GET'], ['POST', 'POST'], ['PUT', 'PUT']])}</div>${c.method !== 'GET' ? `<div class="field wide"><textarea data-k="body" placeholder="Body (optional)">${esc(c.body || '')}</textarea></div>` : ''}`;
        if (c.preset === 'midi') {
          const outs = midiAccess ? [...midiAccess.outputs.values()].map((o) => o.name) : [];
          if (c.midiOut && !outs.includes(c.midiOut)) outs.push(c.midiOut);
          h += `<div class="field"><label>MIDI output</label><select data-k="midiOut"><option value="">First one found</option>${outs.map((n) => `<option ${n === c.midiOut ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>`;
          h += `<div class="field"><label>Message</label>${seg('midiType', c.midiType, [['note', 'Note'], ['cc', 'Control change'], ['pc', 'Program']])}</div>`;
          h += `<div class="field"><label>Channel</label><div class="pair">${nm('midiCh', 1, 16)}<span class="unit">${c.midiType === 'pc' ? 'program' : c.midiType === 'cc' ? 'controller' : 'note'}</span>${nm('midiNum', 0, 127)}${c.midiType !== 'pc' ? `<span class="unit">${c.midiType === 'cc' ? 'value' : 'velocity'}</span>${nm('midiVal', 0, 127)}` : ''}</div></div>`;
        }
        h += `<div class="btnrow"><button class="ghost" data-act="send-now">Send now (test)</button></div>`;
      }
      if (c.type === 'group') {
        const pool = show.cues.filter((x) => x.id !== c.id && x.type !== 'note' && x.type !== 'group');
        h += `<div class="field wide"><label style="margin-bottom:4px">Starts these cues together</label><div class="pl-list">${pool.map((x) => `<label class="check pl-row"><input type="checkbox" data-member="${x.id}" ${(c.members || []).includes(x.id) ? 'checked' : ''}>${esc(cueLabel(x))}</label>`).join('') || '<div class="pl-empty">Add other cues first</div>'}</div></div>`;
      }
      if (c.type === 'fade' || c.type === 'stop') {
        const opts = show.lists.map((l) => { const o = l.cues.filter((x) => x.type === 'audio' || x.type === 'playlist').map((x) => `<option value="${x.id}" ${x.id === c.target ? 'selected' : ''}>${esc(cueLabel(x))}</option>`).join(''); return show.lists.length > 1 ? `<optgroup label="${esc(l.name)}">${o}</optgroup>` : o; }).join('');
        h += `<div class="field"><label>${c.type === 'fade' ? 'Fade' : 'Stop'}</label><select data-k="target"><option value="">Pick a cue…</option><option value="*" ${c.target === '*' ? 'selected' : ''}>Everything playing</option>${opts}</select></div>`;
      }
      if (c.type === 'fade') {
        h += `<div class="field"><label>To volume</label>${vol('level', c.level)}</div>`;
        h += `<div class="field"><label>Over</label>${num('duration', c.duration)}</div>`;
        h += `<div class="field"><label>Fade shape</label>${seg('curve', c.curve, [['smooth', 'Smooth'], ['linear', 'Linear']])}</div>`;
        h += `<div class="field"><label></label><label class="check"><input type="checkbox" data-k="stopWhenDone" ${c.stopWhenDone ? 'checked' : ''}>Stop the cue when it reaches silence</label></div>`;
        h += `<div class="btnrow edit-only"><button class="ghost" data-act="fade-out">Fade out</button><button class="ghost" data-act="fade-dip">Dip −12 dB</button><button class="ghost" data-act="fade-up">Back to 0 dB</button></div>`;
      }
      if (c.type === 'stop') h += `<div class="field"><label>Fade out over</label>${num('fade', c.fade)}</div>`;
      if (c.type === 'wait') h += `<div class="field"><label>Wait for</label>${num('duration', c.duration)}</div>`;
      if (c.type !== 'note') h += `<div class="field"><label>Pre-wait</label>${num('preWait', c.preWait)}</div>`;
      if (c.type !== 'note') {
        h += `<div class="field"><label>Also starts</label>${seg('trig', c.trig || '', [['', 'Only on GO'], ['clock', 'At a time of day'], ['mtc', 'At timecode']])}</div>`;
        if (c.trig) h += `<div class="field"><label>${c.trig === 'clock' ? 'Time (24 h)' : 'Timecode'}</label><input type="text" data-k="trigAt" value="${esc(c.trigAt || '')}" placeholder="${c.trig === 'clock' ? '19:30:00' : '01:00:00:00'}"></div><p class="hint">Only while triggers are armed (Settings › Triggers, or the switch next to the clock).</p>`;
      }
      h += `<div class="field"><label>Then</label>${seg('cont', c.cont, [['none', 'Wait for GO'], ['continue', 'Start next too'], ['follow', 'Next when done']])}</div>`;
      h += `<div class="btnrow">${c.type !== 'note' ? '<button class="ghost" data-act="preview">Preview</button>' : ''}<button class="ghost" data-act="playhead">Stand by here</button><span style="flex:1"></span><button class="ghost edit-only" data-act="dup">Duplicate</button><button class="ghost danger edit-only" data-act="delete">Delete</button></div>`;
    } else {
      const p = item; const bank = show.banks[bankIdx];
      h += `<div class="insp-h">Sound pad</div>`;
      h += `<div class="field"><label>Name</label><input type="text" data-k="name" value="${esc(p.name)}" placeholder="${esc(p.file ? stripExt(p.file.name) : '')}"></div>`;
      h += `<div class="field wide">${fileBox(p.file)}</div>`;
      h += waveBlock(p);
      h += `<div class="field"><label>Colour</label>${swatches(p.color)}</div>`;
      h += `<div class="field"><label>Press does</label>${seg('mode', p.mode, [['oneshot', 'Restart'], ['toggle', 'Toggle'], ['hold', 'Hold'], ['overlap', 'Overlap']])}</div>`;
      h += `<div class="field"><label></label><label class="check"><input type="checkbox" data-k="loop" ${p.loop ? 'checked' : ''}>Loop</label></div>`;
      h += `<div class="field"><label>Volume</label>${vol('volume', p.volume)}</div>`;
      h += `<div class="field"><label>Pan</label>${panCtl(p.pan)}</div>`;
      h += `<div class="field"><label>Fade in</label>${num('fadeIn', p.fadeIn)}</div>`;
      h += `<div class="field"><label>Fade out on stop</label>${num('fadeOut', p.fadeOut)}</div>`;
      h += `<div class="field"><label>Key</label><input type="text" data-k="key" maxlength="1" value="${esc(p.key)}" style="width:60px;text-transform:uppercase"></div>`;
      h += `<div class="field"><label>Dip other music</label>${duckSel(p.duck)}</div>`;
      h += outSel(p.out);
      h += `<div class="field"><label>Choke group</label><input type="text" data-k="choke" value="${esc(p.choke)}" placeholder="e.g. music (pads in a group stop each other)"></div>`;
      h += `<div class="field"><label>MIDI</label><div class="learnbox"><span class="val">${p.midi ? midiText(p.midi) : '—'}</span><button class="learn" data-act="pad-learn">Learn</button>${p.midi ? '<button class="clear" data-act="pad-unlearn">Clear</button>' : ''}</div></div>`;
      h += `<div class="insp-h" style="margin-top:6px">Bank</div>`;
      h += `<div class="field"><label>Bank name</label><input type="text" data-bank-k="name" value="${esc(bank.name)}"></div>`;
      h += `<div class="field"><label>Pads across</label>${seg('bank-cols', bank.cols || 4, [[3, '3'], [4, '4'], [5, '5'], [6, '6'], [8, '8']])}</div>`;
      h += `<div class="btnrow"><button class="ghost" data-act="pad-play">Play</button><button class="ghost" data-act="pad-stop">Stop</button><span style="flex:1"></span><button class="ghost edit-only" data-act="pad-clear">Clear pad</button>${show.banks.length > 1 ? '<button class="ghost danger edit-only" data-act="bank-delete">Delete bank</button>' : ''}</div>`;
    }
    body.innerHTML = h;
    setupWave(item);
  }

  function inspItem() { if (!inspTarget) return null; return inspTarget.kind === 'cue' ? cueById(inspTarget.id) : padById(inspTarget.id); }

  // field edits
  $('#inspBody').addEventListener('input', (e) => {
    const el = e.target; const item = inspItem(); if (!item) return;
    if (el.dataset.member) { edit(() => { const s = new Set(item.members || []); if (el.checked) s.add(el.dataset.member); else s.delete(el.dataset.member); item.members = show.cues.map((x) => x.id).filter((id) => s.has(id)); }); return; }
    if (el.dataset.bankK) { liveEdit('bank-' + el.dataset.bankK, () => { show.banks[bankIdx][el.dataset.bankK] = el.value; }); renderBanks(); return; }
    const k = el.dataset.k; if (!k) return;
    let v;
    if (el.type === 'checkbox') v = el.checked;
    else if (el.type === 'number' || el.dataset.num) v = parseFloat(el.value) || 0;
    else v = el.value;
    if (k === 'key') v = String(v).toUpperCase().slice(0, 1);
    if (el.type === 'number') v = Math.max(+el.min || 0, v);
    if (el.dataset.int) v = Math.round(v);
    liveEdit(item.id + k, () => { item[k] = v; });
    // live updates for things you can hear
    if (k === 'volume' || k === 'pan') applyLive(item, k, v);
    if (el.type === 'range') { const out = el.parentElement.querySelector('output'); if (out) out.textContent = k === 'pan' ? (v == 0 ? 'C' : v < 0 ? 'L' + Math.round(-v * 100) : 'R' + Math.round(v * 100)) : fmtDb(v); }
    if (el.tagName === 'SELECT' || el.type === 'checkbox') { renderCues(); renderPads(); renderInspector(); }
    else { renderCuesSoon(); }
  });
  let rcT = 0; function renderCuesSoon() { clearTimeout(rcT); rcT = setTimeout(() => { renderCues(); renderStandby(); renderPads(); }, 120); }
  function applyLive(item, k, v) {
    const voices = inspTarget.kind === 'cue' ? (runs.get(item.id)?.voices || []) : (padVoices.get(item.id) || []);
    for (const voice of voices) {
      if (k === 'volume') voice.fadeTo(dbToGain(v), 0.05, 'linear');
      if (k === 'pan' && voice.pan) voice.pan.pan.setTargetAtTime(v, engine.now(), 0.02);
    }
  }
  $('#inspBody').addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const item = inspItem(); if (!item) return;
    const segEl = b.closest('[data-seg]');
    if (segEl) {
      const name = segEl.dataset.seg; let v = b.dataset.v;
      if (name === 'bank-cols') { edit(() => { show.banks[bankIdx].cols = +v; }); return; }
      edit(() => { item[name] = v; });
      return;
    }
    const act = b.dataset.act;
    if (act === 'pick-file') {
      if (locked) return;
      const isMissing = item.file && missing.has(item.file.path);
      const p = isMissing ? await window.sc.locate(item.file.name) : (await window.sc.pickAudio())[0];
      if (!p) return;
      edit(() => { const old = item.file; item.file = { path: p, name: baseName(p) }; if (inspTarget.kind === 'cue') { item.inPoint = 0; item.outPoint = 0; } if (isMissing && old) relinkSameFolder(old.path, p); });
      loadFile(item.file).then(renderAll);
    }
    if (act === 'reveal' && item.file) window.sc.reveal(item.file.path);
    if (act === 'preview') { engine.resume(); fireCue(item, { preview: true }); }
    if (act === 'playhead') { playhead = item.id; renderCues(); renderStandby(); }
    if (act === 'dup') duplicateCue();
    if (act === 'pl-add' && !locked) { const ps = await window.sc.pickAudio(); if (ps.length) { edit(() => { item.files = [...(item.files || []), ...ps.map((p) => ({ path: p, name: baseName(p) }))]; }); for (const p of ps) loadFile({ path: p }).then(renderAll); } }
    if (act === 'pl-del') edit(() => { item.files.splice(+b.dataset.i, 1); });
    if (act === 'pl-up') { const i = +b.dataset.i; if (i > 0) edit(() => { const f = item.files.splice(i, 1)[0]; item.files.splice(i - 1, 0, f); }); }
    if (act === 'pl-skip') skipSong(item.id);
    if (act === 'send-now') { const err = await sendControl(item); toast(err ? `Not sent: ${err}` : 'Sent', !!err); }
    if (act === 'delete') deleteCue(item.id);
    if (act === 'fade-out') edit(() => { item.level = -60; item.stopWhenDone = true; });
    if (act === 'fade-dip') edit(() => { item.level = -12; item.stopWhenDone = false; });
    if (act === 'fade-up') edit(() => { item.level = 0; item.stopWhenDone = false; });
    if (act === 'pad-play') triggerPadDown(item);
    if (act === 'pad-stop') stopPad(item, item.fadeOut);
    if (act === 'pad-clear') edit(() => { const key = item.key; Object.assign(item, newPad(0), { id: item.id, key }); });
    if (act === 'bank-delete') edit(() => { show.banks.splice(bankIdx, 1); bankIdx = Math.max(0, bankIdx - 1); selPad = null; });
    if (act === 'pad-learn') { b.classList.add('on'); midiLearn = { kind: 'pad', id: item.id, btn: b }; }
    if (act === 'pad-unlearn') edit(() => { item.midi = null; });
  });

  // When one missing file is found, look for the other missing files in the same new folder
  async function relinkSameFolder(oldPath, newPath) {
    const oldDir = oldPath.replace(/[\\/][^\\/]*$/, ''), newDir = newPath.replace(/[\\/][^\\/]*$/, '');
    const sep = newPath.includes('\\') ? '\\' : '/';
    missing.delete(oldPath);
    let n = 0;
    for (const f of [...show.cues.map((c) => c.file), ...allPads().map((p) => p.file)].filter(Boolean)) {
      if (!missing.has(f.path) || !f.path.startsWith(oldDir)) continue;
      const cand = newDir + sep + baseName(f.path);
      if (await window.sc.exists(cand)) { missing.delete(f.path); f.path = cand; n++; loadFile(f); }
    }
    if (n) toast(`Found ${n} more missing file${n > 1 ? 's' : ''} in the same folder`);
    renderAll();
  }

  // ---------- waveform ----------
  let wave = null; // {item, canvas, d}
  function setupWave(item) {
    const box = $('#wave');
    wave = null;
    if (!box || !item.file) return;
    const canvas = box.querySelector('canvas');
    wave = { item, box, canvas };
    drawWave();
    if (!durations.get(item.file.path)) loadFile(item.file).then(() => { if (wave && wave.item === item) { drawWave(); updateWaveTimes(item); } });
    // handles
    box.querySelectorAll('.h').forEach((h) => {
      h.addEventListener('pointerdown', (e) => {
        if (locked) return;
        e.preventDefault(); e.stopPropagation(); h.setPointerCapture(e.pointerId);
        const which = h.dataset.h;
        const move = (ev) => {
          const d = durations.get(item.file.path); if (!d) return;
          const rect = box.getBoundingClientRect();
          let t = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)) * d;
          liveEdit(item.id + which, () => {
            if (which === 'in') item.inPoint = Math.min(t, (item.outPoint > 0 ? item.outPoint : d) - 0.05);
            else item.outPoint = Math.max(t, (item.inPoint || 0) + 0.05) >= d - 0.005 ? 0 : Math.max(t, (item.inPoint || 0) + 0.05);
          });
          placeHandles(); updateWaveTimes(item);
        };
        const up = () => { h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); renderCues(); };
        h.addEventListener('pointermove', move); h.addEventListener('pointerup', up);
      });
    });
  }
  function placeHandles() {
    if (!wave) return; const { item, box } = wave; const d = durations.get(item.file.path); if (!d) return;
    box.querySelector('.h.in').style.left = ((item.inPoint || 0) / d * 100) + '%';
    box.querySelector('.h.out').style.left = ((item.outPoint > 0 ? item.outPoint : d) / d * 100) + '%';
    drawWave();
  }
  function drawWave() {
    if (!wave) return;
    const { item, canvas } = wave; const peaks = engine.peaks.get(item.file.path);
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth * dpr, h = canvas.clientHeight * dpr;
    if (!w) return;
    canvas.width = w; canvas.height = h;
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, w, h);
    if (!peaks) { g.fillStyle = '#6b6e77'; g.font = `${11 * dpr}px sans-serif`; g.fillText(missing.has(item.file.path) ? 'File missing' : 'Loading…', 8 * dpr, 18 * dpr); return; }
    const d = durations.get(item.file.path) || 1;
    const inX = (item.inPoint || 0) / d * w, outX = (item.outPoint > 0 ? item.outPoint : d) / d * w;
    const n = peaks.length / 2, mid = h / 2;
    for (let x = 0; x < w; x++) {
      const i = Math.floor(x / w * n);
      const mn = peaks[i * 2], mx = peaks[i * 2 + 1];
      g.fillStyle = x < inX || x > outX ? '#2e3138' : '#c8ceda';
      g.fillRect(x, mid - mx * mid * 0.95, 1, Math.max(1, (mx - mn) * mid * 0.95));
    }
    const box = wave.box;
    box.querySelector('.h.in').style.left = (inX / w * 100) + '%';
    box.querySelector('.h.out').style.left = (outX / w * 100) + '%';
  }
  function updateWaveTimes(item) {
    const t = $('.wave-times'); if (!t || !item.file) return;
    const d = durations.get(item.file.path);
    t.innerHTML = `<span>In ${fmt(item.inPoint || 0)}</span><span>${d ? 'File ' + fmt(d) : 'Loading…'}</span><span>Out ${fmt(item.outPoint > 0 ? item.outPoint : d || 0)}</span>`;
  }
  function drawWavePlayhead() {
    if (!wave) return;
    const ph = wave.box.querySelector('.ph'); if (!ph) return;
    const voices = inspTarget?.kind === 'cue' ? [...(runs.get(wave.item.id)?.voices || [])] : [...(padVoices.get(wave.item.id) || [])];
    const v = voices[0]; const d = durations.get(wave.item.file.path);
    if (!v || !d) { ph.hidden = true; return; }
    ph.hidden = false; ph.style.left = ((v.inPoint + v.position()) / d * 100) + '%';
  }
  window.addEventListener('resize', () => drawWave());

  // ---------- cue list interactions ----------
  $('#cueList').addEventListener('mousedown', (e) => {
    const row = e.target.closest('.cue'); if (!row) return;
    selCue = row.dataset.id; playhead = selCue;
    renderCues(); renderStandby(); renderInspector();
  });
  $('#cueList').addEventListener('dblclick', (e) => {
    const row = e.target.closest('.cue'); if (!row) return;
    const f = $('#inspBody input[data-k="name"]'); if (f && !locked) { f.focus(); f.select(); }
  });
  // drag to reorder
  let dragId = null;
  $('#cueList').addEventListener('dragstart', (e) => {
    const row = e.target.closest('.cue'); if (!row || locked) return;
    dragId = row.dataset.id; row.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/x-cue', dragId);
  });
  $('#cueList').addEventListener('dragend', () => { dragId = null; $$('.cue').forEach((r) => r.classList.remove('dragging', 'drop-before', 'drop-after')); });
  $('#cuesView').addEventListener('dragover', (e) => {
    const files = e.dataTransfer.types.includes('Files');
    if (!files && !dragId) return;
    e.preventDefault();
    $$('.cue').forEach((r) => r.classList.remove('drop-before', 'drop-after'));
    const row = e.target.closest('.cue');
    if (row) { const r = row.getBoundingClientRect(); row.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after'); }
    if (files) $('#cueList').classList.add('drop-files');
  });
  $('#cuesView').addEventListener('dragleave', (e) => { if (!e.currentTarget.contains(e.relatedTarget)) { $('#cueList').classList.remove('drop-files'); $$('.cue').forEach((r) => r.classList.remove('drop-before', 'drop-after')); } });
  $('#cuesView').addEventListener('drop', (e) => {
    e.preventDefault();
    $('#cueList').classList.remove('drop-files');
    const row = e.target.closest('.cue');
    let at = show.cues.length;
    if (row) { const r = row.getBoundingClientRect(); at = cueIndex(row.dataset.id) + (e.clientY < r.top + r.height / 2 ? 0 : 1); }
    $$('.cue').forEach((r) => r.classList.remove('drop-before', 'drop-after'));
    if (dragId) {
      const from = cueIndex(dragId);
      edit(() => { const [c] = show.cues.splice(from, 1); show.cues.splice(from < at ? at - 1 : at, 0, c); });
      return;
    }
    const paths = [...e.dataTransfer.files].map((f) => window.sc.pathForFile(f)).filter(isAudio);
    if (paths.length) addAudioCues(paths, at);
  });
  const isAudio = (p) => /\.(wav|aiff?|mp3|m4a|aac|flac|ogg|opus|caf|webm)$/i.test(p || '');

  function insertIndex() { const i = cueIndex(selCue); return i >= 0 ? i + 1 : show.cues.length; }
  function addAudioCues(paths, at = insertIndex()) {
    if (locked) { toast('Show mode is on: unlock to edit'); return; }
    let last = null;
    edit(() => {
      paths.forEach((p, k) => {
        const c = newCue('audio', { number: numberAt(at + k), file: { path: p, name: baseName(p) } });
        show.cues.splice(at + k, 0, c); last = c;
      });
      if (last) { selCue = last.id; if (!playhead) playhead = show.cues[0].id; }
    });
    for (const p of paths) loadFile({ path: p }).then(scheduleRender);
  }
  function addCue(type) {
    if (type === 'playlist') { window.sc.pickAudio().then((ps) => { edit(() => { const c = newCue('playlist', { number: numberAt(insertIndex()), files: ps.map((p) => ({ path: p, name: baseName(p) })) }); show.cues.splice(insertIndex(), 0, c); selCue = c.id; if (!playhead) playhead = c.id; }); for (const p of ps) loadFile({ path: p }).then(scheduleRender); }); return; }
    if (type === 'audio') { window.sc.pickAudio().then((ps) => { if (ps.length) addAudioCues(ps); else edit(() => { const c = newCue('audio', { number: nextNumber() }); show.cues.splice(insertIndex(), 0, c); selCue = c.id; if (!playhead) playhead = c.id; }); }); return; }
    edit(() => {
      const prev = cueById(selCue);
      const extra = { number: type === 'note' ? '' : numberAt(insertIndex()) };
      // fades and stops point at the cue above by default
      if ((type === 'fade' || type === 'stop') && prev) { const t = prev.type === 'audio' ? prev : [...show.cues].slice(0, cueIndex(prev.id) + 1).reverse().find((x) => x.type === 'audio'); if (t) extra.target = t.id; }
      const c = newCue(type, extra);
      show.cues.splice(insertIndex(), 0, c);
      selCue = c.id; if (!playhead) playhead = c.id;
    });
  }
  function deleteCue(id) {
    const i = cueIndex(id); if (i < 0) return;
    edit(() => {
      stopCue(id, 0);
      show.cues.splice(i, 1);
      for (const c of allCues()) { if (c.target === id) c.target = ''; if (c.members) c.members = c.members.filter((m) => m !== id); }
      const n = show.cues[i] || show.cues[i - 1];
      selCue = n ? n.id : null;
      if (playhead === id) playhead = n ? n.id : null;
    });
  }
  function duplicateCue() {
    const c = cueById(selCue); if (!c) return;
    edit(() => { const d = clone(c); d.id = uid(); d.number = numberAt(cueIndex(c.id) + 1); show.cues.splice(cueIndex(c.id) + 1, 0, d); selCue = d.id; });
  }
  function renumber() { edit(() => { let n = 1; for (const c of show.cues) if (c.type !== 'note') c.number = String(n++); }); }
  $$('[data-new]').forEach((b) => b.addEventListener('click', () => addCue(b.dataset.new)));
  $('#emptyAdd').addEventListener('click', () => addCue('audio'));

  // ---------- pads interactions ----------
  $('#padGrid').addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.pad'); if (!el) return;
    const pad = padById(el.dataset.id);
    selPad = pad.id;
    if (!pad.file) { $$('.pad.sel').forEach((p) => p.classList.remove('sel')); el.classList.add('sel'); renderInspector(); if (!locked && e.detail >= 2) pickPadFile(pad); return; }
    if (e.altKey || e.button === 2) { $$('.pad.sel').forEach((p) => p.classList.remove('sel')); el.classList.add('sel'); renderInspector(); return; }
    triggerPadDown(pad);
    const up = () => { padUp(pad); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointerup', up);
    $$('.pad.sel').forEach((p) => p.classList.remove('sel')); el.classList.add('sel');
    renderInspector();
  });
  $('#padGrid').addEventListener('contextmenu', (e) => e.preventDefault());
  async function pickPadFile(pad) { const p = (await window.sc.pickAudio())[0]; if (!p) return; edit(() => { pad.file = { path: p, name: baseName(p) }; }); loadFile(pad.file).then(renderAll); }
  $('#padGrid').addEventListener('dragover', (e) => { if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); $$('.pad.drop').forEach((p) => p.classList.remove('drop')); const el = e.target.closest('.pad'); if (el) el.classList.add('drop'); });
  $('#padGrid').addEventListener('dragleave', (e) => { const el = e.target.closest('.pad'); if (el) el.classList.remove('drop'); });
  $('#padGrid').addEventListener('drop', (e) => {
    e.preventDefault(); $$('.pad.drop').forEach((p) => p.classList.remove('drop'));
    if (locked) { toast('Show mode is on: unlock to edit'); return; }
    const paths = [...e.dataTransfer.files].map((f) => window.sc.pathForFile(f)).filter(isAudio);
    if (!paths.length) return;
    const bank = show.banks[bankIdx];
    const el = e.target.closest('.pad');
    let start = el ? +el.dataset.i : bank.pads.findIndex((p) => !p.file);
    if (start < 0) start = 0;
    edit(() => {
      let i = start;
      for (const p of paths) {
        // from the dropped pad onward, fill this pad then the next empty ones
        while (i < bank.pads.length && i !== start && bank.pads[i].file) i++;
        if (i >= bank.pads.length) break;
        Object.assign(bank.pads[i], { file: { path: p, name: baseName(p) }, name: '', inPoint: 0, outPoint: 0 });
        i++;
      }
      selPad = bank.pads[start].id;
    });
    for (const p of paths) loadFile({ path: p }).then(scheduleRender);
  });
  $('#bankTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-bank]'); if (!b) return; bankIdx = +b.dataset.bank; selPad = null; renderPads(); renderBanks(); renderInspector(); });
  $('#mnav').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.mv === 'cues') { if (b.dataset.list) setList(+b.dataset.list); setView('cues'); return; }
    bankIdx = +b.dataset.bank; selPad = null; setView('pads'); renderPads(); renderBanks();
  });
  for (const qp of ['#quickPads', '#hotPads']) {
    $(qp).addEventListener('pointerdown', (e) => {
      const el = e.target.closest('.pad'); if (!el) return;
      const pad = padById(el.dataset.id); if (!pad || !pad.file) return;
      engine.resume(); triggerPadDown(pad);
      const up = () => { padUp(pad); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointerup', up);
    });
    $(qp).addEventListener('contextmenu', (e) => e.preventDefault());
  }
  function stepHead(dir) {
    if (!show.cues.length) return;
    let i = cueIndex(playhead); if (i < 0) i = dir > 0 ? -1 : show.cues.length;
    i = Math.max(0, Math.min(show.cues.length - 1, i + dir));
    playhead = selCue = show.cues[i].id; renderCues(); renderStandby(); renderInspector(); scrollToCue(playhead);
  }
  $('#prevBtn').addEventListener('click', () => stepHead(-1));
  $('#nextBtn').addEventListener('click', () => stepHead(1));
  $$('[data-proxy]').forEach((b) => b.addEventListener('click', () => $('#' + b.dataset.proxy).click()));
  $('#pbVol').addEventListener('input', (e) => { const m = $('#masterVol'); m.value = e.target.value; m.dispatchEvent(new Event('input')); });
  $('#mVol').addEventListener('input', (e) => { const m = $('#masterVol'); m.value = e.target.value; m.dispatchEvent(new Event('input')); });
  $('#addBank').addEventListener('click', () => edit(() => { show.banks.push(newBank(show.banks.length + 1)); bankIdx = show.banks.length - 1; selPad = null; }));

  // ---------- active list buttons ----------
  $('#activeList').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const row = b.closest('.ac'); const { kind, id } = row.dataset;
    const voices = kind === 'cue' ? [...(runs.get(id)?.voices || [])] : [...(padVoices.get(id) || [])];
    if (b.dataset.act === 'stop') { if (kind === 'cue') stopCue(id, 0); else { const p = padById(id); if (p) stopPad(p, 0); } }
    if (b.dataset.act === 'pause') {
      const anyPlaying = voices.some((v) => v.state === 'playing');
      for (const v of voices) anyPlaying ? v.pause() : v.resumePlay();
      if (kind === 'cue') { const r = runs.get(id); if (r) r.status = anyPlaying ? 'paused' : 'running'; }
      lastActiveKey = ''; renderCues();
    }
  });

  // ---------- library sheet ----------
  function openSheet(title, html, wire) {
    let m = $('#appSheet');
    if (!m) { m = document.createElement('div'); m.id = 'appSheet'; m.className = 'modal'; document.body.appendChild(m); }
    m.classList.remove('libmodal');
    m.innerHTML = `<div class="sheet"><div class="sheet-h"><h2>${esc(title)}</h2><button class="icon-btn" data-x title="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" stroke-width="2" fill="none"/></svg></button></div><div class="sheet-b">${html}</div></div>`;
    m.hidden = false;
    const close = () => { m.hidden = true; stopPreview(); };
    m.onclick = (e) => { if (e.target === m || e.target.closest('[data-x]')) close(); };
    wire(m, close);
  }
  let previewVoice = null;
  // previews (V key, Preview buttons, library) can go to headphones instead of the show output
  let prevEng = null;
  function previewEngine() {
    if (!prefs.previewId || typeof AudioContext.prototype.setSinkId !== 'function') return engine;
    if (!prevEng) { prevEng = new Engine(); prevEng.setOutput(prefs.previewId); }
    prevEng.resume();
    return prevEng;
  }
  function stopPreview() { if (previewVoice) { previewVoice.stop(0.1); previewVoice = null; } }
  async function previewLib(path) {
    stopPreview(); engine.resume();
    try { const buf = await engine.load(path); previewVoice = previewEngine().play(buf, { volume: 0, bus: 'pads' }, null); } catch { toast('Could not play that sound', true); }
  }
  // ---------- sound library browser (Matt 2026-12-13: "needs to be better") ----------
  // full-height sheet: category chips + search, round play buttons with waveforms, tick sounds, sticky add bar
  function openLibrary(forPads) {
    if (!Object.keys(LIB).length) { toast('The sound library is not in this copy of the app', true); return; }
    const items = [];
    for (const [key, lib] of Object.entries(LIB)) lib.pads.forEach((p, i) => items.push({ key, cat: lib.title, i, name: p.name, path: 'lib:' + p.file, secs: p.secs, loop: !!p.loop, color: p.color || '', volume: p.volume || 0, mode: p.mode }));
    const picked = new Set();
    let cat = '', q = '', playing = null;
    let m = $('#appSheet');
    if (!m) { m = document.createElement('div'); m.id = 'appSheet'; m.className = 'modal'; document.body.appendChild(m); }
    const close = () => { m.hidden = true; stopPreview(); playing = null; m.classList.remove('libmodal'); };
    const cats = Object.entries(LIB).map(([k, l]) => [k, l.title, l.pads.length]);
    m.classList.add('libmodal');
    m.innerHTML = `<div class="sheet libsheet">
      <div class="lib-top">
        <div class="lib-title"><h2>Sound library</h2><span>${forPads ? 'Pick sounds for your pads' : 'Pick sounds to add as cues'}</span></div>
        <button class="lib-x" data-x title="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" stroke-width="2.2" fill="none" stroke-linecap="round"/></svg></button>
      </div>
      <div class="lib-search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5" fill="none" stroke-width="2"/><path d="M16 16l4.5 4.5" stroke-width="2" stroke-linecap="round"/></svg><input type="search" placeholder="Search sounds" autocomplete="off"></div>
      <div class="lib-cats"><button data-cat="" class="on">All <b>${items.length}</b></button>${cats.map(([k, t, n]) => `<button data-cat="${esc(k)}">${esc(t)} <b>${n}</b></button>`).join('')}</div>
      <div class="lib-list"></div>
      <div class="lib-bar"><span class="lib-count">Tap sounds to pick them</span><div class="lib-actions"></div></div>
    </div>`;
    m.hidden = false;
    const list = m.querySelector('.lib-list');
    const vis = () => items.filter((it) => (!cat || it.key === cat) && (!q || (it.name + ' ' + it.cat).toLowerCase().includes(q)));
    const rowHtml = (it, idx) => `<div class="lrow${picked.has(idx) ? ' picked' : ''}${playing === idx ? ' playing' : ''}" data-idx="${idx}" style="--pc:${COLORS[it.color] || '#7a7f89'}">
        <button class="lplay" title="Listen">${playing === idx ? '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="1.5"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M8.5 6.5v11l9-5.5z"/></svg>'}</button>
        <div class="lmid"><div class="lname">${esc(it.name)}</div><div class="lmeta"><span class="lcat">${esc(it.cat)}</span>${it.loop ? '<span class="ltag">LOOP</span>' : ''}<span class="lwave">${padWave(it.path)}</span></div></div>
        <span class="lsecs">${it.loop ? '∞' : fmt(it.secs, false)}</span>
        <span class="lcheck"><svg viewBox="0 0 24 24"><path d="M6 12.5l4 4 8-9" fill="none" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
      </div>`;
    const render = () => {
      const v = vis();
      list.innerHTML = v.length ? (cat || q ? v.map((it) => rowHtml(it, items.indexOf(it))).join('')
        : cats.map(([k, t]) => `<div class="lsec">${esc(t)}</div>` + v.filter((it) => it.key === k).map((it) => rowHtml(it, items.indexOf(it))).join('')).join(''))
        : '<div class="lempty">No sounds match</div>';
      renderBar();
    };
    const renderBar = () => {
      const n = picked.size;
      m.querySelector('.lib-count').textContent = n ? `${n} sound${n === 1 ? '' : 's'} picked` : 'Tap sounds to pick them';
      const bank = show.banks[bankIdx];
      const free = bank ? bank.pads.filter((p) => !p.file).length : 0;
      const catName = cat ? LIB[cat].title : '';
      let h = '';
      if (forPads) {
        if (n) h = `${bank && free ? `<button class="lbtn" data-act="tobank">Add to ${esc(bank.name)}</button>` : ''}<button class="lbtn primary" data-act="newbank">New bank with ${n}</button>`;
        else if (cat) h = `<button class="lbtn primary" data-act="catbank">Add ${esc(catName)} as a bank</button>`;
      } else if (n) h = `<button class="lbtn primary" data-act="cues">Add ${n} cue${n === 1 ? '' : 's'}</button>`;
      m.querySelector('.lib-actions').innerHTML = h;
      m.querySelector('.lib-bar').classList.toggle('on', !!h);
    };
    // waveforms: decode the library a few at a time, then fill them in
    (async () => {
      for (const it of items) {
        if (m.hidden || !m.classList.contains('libmodal')) return;
        if (waveCache.has(it.path)) continue;
        try { await engine.load(it.path); } catch { continue; }
        const svg = padWave(it.path);
        const el = list.querySelector(`.lrow[data-idx="${items.indexOf(it)}"] .lwave`); if (el) el.innerHTML = svg;
      }
    })();
    const addPads = (bank, its) => { let j = 0; for (const it of its) { while (j < bank.pads.length && bank.pads[j].file) j++; if (j >= bank.pads.length) bank.pads.push(newPad(bank.pads.length)); Object.assign(bank.pads[j], { name: it.name, file: { path: it.path, name: it.name }, mode: it.mode || 'oneshot', loop: it.loop, color: it.color, volume: it.volume, fadeOut: it.loop ? 1 : 0.3 }); j++; } };
    m.onclick = (e) => {
      if (e.target === m || e.target.closest('[data-x]')) return close();
      const c = e.target.closest('[data-cat]'); if (c) { cat = c.dataset.cat; m.querySelectorAll('[data-cat]').forEach((x) => x.classList.toggle('on', x === c)); list.scrollTop = 0; return render(); }
      const act = e.target.closest('[data-act]');
      if (act) {
        if (locked) return toast('Show mode is on: unlock to edit');
        const its = [...picked].sort((x, y) => x - y).map((i) => items[i]);
        const a = act.dataset.act;
        if (a === 'catbank') { edit(() => { show.banks.push(libBank(cat)); bankIdx = show.banks.length - 1; selPad = null; }); toast(`Added the ${LIB[cat].title} bank`); }
        else if (a === 'newbank') { edit(() => { const pads = Array.from({ length: Math.max(16, its.length) }, (_, i) => newPad(i)); const b = { id: uid(), name: cat ? LIB[cat].title : 'New bank', cols: 4, pads }; addPads(b, its); show.banks.push(b); bankIdx = show.banks.length - 1; selPad = null; }); toast(`New bank with ${its.length} sound${its.length === 1 ? '' : 's'}`); }
        else if (a === 'tobank') { edit(() => addPads(show.banks[bankIdx], its)); toast(`Added to ${show.banks[bankIdx].name}`); }
        else if (a === 'cues') {
          edit(() => { let at = insertIndex(); for (const it of its) { const cue = newCue('audio', { number: numberAt(at), name: it.name, file: { path: it.path, name: it.name }, volume: it.volume, loop: it.loop }); show.cues.splice(at, 0, cue); at++; selCue = cue.id; if (!playhead) playhead = cue.id; } });
          its.forEach((it) => loadFile({ path: it.path }).then(scheduleRender));
          toast(`Added ${its.length} cue${its.length === 1 ? '' : 's'}`);
        }
        if (forPads) setView('pads');
        return close();
      }
      const row = e.target.closest('.lrow'); if (!row) return;
      const idx = +row.dataset.idx;
      if (e.target.closest('.lplay')) {
        if (playing === idx) { stopPreview(); playing = null; render(); return; }
        playing = idx; render();
        previewLib(items[idx].path);
        return;
      }
      if (picked.has(idx)) picked.delete(idx); else picked.add(idx);
      row.classList.toggle('picked', picked.has(idx)); renderBar();
    };
    m.querySelector('.lib-search input').addEventListener('input', (e) => { q = e.target.value.trim().toLowerCase(); render(); });
    render();
  }
  $('#libCues').addEventListener('click', () => openLibrary(false));
  $('#pagebar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-page]'); if (!b) return;
    const pg = b.dataset.page;
    if (pg === 'cues' || pg === 'pads') setView(pg);
    else if (pg === 'lib') openLibrary(view === 'pads');
    else if (pg === 'settings') openSettings();
  });
  $('#libPads').addEventListener('click', () => openLibrary(true));

  // ---------- web menu + small screens ----------
  $('#webMenuBtn').addEventListener('click', (e) => { e.stopPropagation(); $('#webMenu').hidden = !$('#webMenu').hidden; });
  document.addEventListener('click', (e) => { if (!e.target.closest('#webMenu')) $('#webMenu').hidden = true; });
  $('#webMenu').addEventListener('click', (e) => {
    const b = e.target.closest('[data-m]'); if (!b) return;
    $('#webMenu').hidden = true;
    if (b.dataset.m === 'connect-mac') {
      const last = localStorage.getItem('selenecue-mac') || '';
      const a = window.prompt('The address shown in Selene Cue on the computer (Settings, Phone & iPad remote). For example 192.168.1.20:53110', last);
      if (!a) return;
      localStorage.setItem('selenecue-mac', a.trim());
      const url = /^https?:/.test(a.trim()) ? a.trim() : `http://${a.trim().includes(':') ? a.trim() : a.trim() + ':53110'}/`;
      location.href = url;
      return;
    }
    window.sc.menu(b.dataset.m);
  });
  $('#editBtn').addEventListener('click', () => { document.body.classList.toggle('insp-open'); renderInspector(); });
  $('#inspClose').addEventListener('click', () => document.body.classList.remove('insp-open'));

  // ---------- view / tabs ----------
  // ---------- cue lists ----------
  function renderLists() {
    const n = show.lists.length;
    $('#listTabs').innerHTML = show.lists.map((l, i) => `<button class="${i === show.curList ? 'on' : ''}" data-list="${i}" title="Double-click to rename">${esc(l.name)}${i === show.curList && n > 1 && !locked ? '<span class="x" data-del-list title="Delete this list">×</span>' : ''}</button>`).join('') +
      (locked ? '' : '<button data-add-list title="Add another cue list (for a second act, a preshow, a different room…)">+ List</button>');
  }
  function setList(i) {
    if (i === show.curList || !show.lists[i]) return;
    listHeads.set(show.lists[show.curList].id, playhead);
    show.curList = i; show.cues = show.lists[i].cues;
    const h = listHeads.get(show.lists[i].id);
    playhead = h !== undefined ? h : show.cues[0]?.id || null;
    selCue = null;
    renderAll(); renderStandby();
  }
  $('#listTabs').addEventListener('click', (e) => {
    if (e.target.closest('[data-del-list]')) {
      const i = show.curList; const l = show.lists[i];
      for (const c of l.cues) stopCue(c.id, 0.3);
      edit(() => { show.lists.splice(i, 1); show.curList = Math.max(0, i - 1); normalizeLists(); playhead = show.cues[0]?.id || null; selCue = null; });
      toast(`Deleted ${l.name} (Undo brings it back)`); return;
    }
    if (e.target.closest('[data-add-list]')) { edit(() => { show.lists.push({ id: uid(), name: `List ${show.lists.length + 1}`, cues: [] }); }); setList(show.lists.length - 1); return; }
    const b = e.target.closest('[data-list]'); if (b) setList(+b.dataset.list);
  });
  $('#listTabs').addEventListener('dblclick', (e) => {
    const b = e.target.closest('[data-list]'); if (!b || locked) return;
    const l = show.lists[+b.dataset.list]; b.textContent = l.name; b.contentEditable = 'true'; b.focus();
    document.getSelection().selectAllChildren(b);
    const done = () => { b.contentEditable = 'false'; const v = b.textContent.trim(); if (v && v !== l.name) edit(() => { l.name = v.slice(0, 40); }); else renderLists(); };
    b.addEventListener('blur', done, { once: true });
    b.addEventListener('keydown', (k) => { if (k.key === 'Enter' || k.key === 'Escape') { k.preventDefault(); b.blur(); } });
  });

  // ---------- copy / paste cues (also between shows) ----------
  let clip = '';
  function copyCue(cut) {
    const c = cueById(selCue); if (!c) return '';
    clip = JSON.stringify({ seleneCues: [c] });
    try { localStorage.setItem('selene-clip', clip); } catch (e) { /* ignore */ }
    toast(`${cut ? 'Cut' : 'Copied'} ${cueLabel(c)}`);
    if (cut) deleteCue(c.id);
    return clip;
  }
  function pasteCues(txt) {
    let data; try { data = JSON.parse(txt || clip || localStorage.getItem('selene-clip') || ''); } catch (e) { return false; }
    if (!data || !Array.isArray(data.seleneCues) || !data.seleneCues.length || locked) return false;
    let at = insertIndex(), last = null;
    edit(() => {
      for (const src of data.seleneCues) {
        const c = clone(src); c.id = uid(); c.number = c.type === 'note' ? '' : numberAt(at);
        show.cues.splice(at++, 0, c); last = c;
      }
      if (last) { selCue = last.id; if (!playhead) playhead = last.id; }
    });
    for (const c of data.seleneCues) { if (c.file) loadFile(c.file).then(scheduleRender); for (const f of c.files || []) loadFile(f).then(scheduleRender); }
    return true;
  }
  document.addEventListener('copy', (e) => { if (typing() || view !== 'cues' || !selCue) return; const t = copyCue(false); if (t) { e.clipboardData.setData('text/plain', t); e.preventDefault(); } });
  document.addEventListener('cut', (e) => { if (typing() || view !== 'cues' || !selCue || locked) return; const t = copyCue(true); if (t) { e.clipboardData.setData('text/plain', t); e.preventDefault(); } });
  document.addEventListener('paste', (e) => { if (typing() || view !== 'cues') return; if (pasteCues(e.clipboardData.getData('text/plain'))) e.preventDefault(); });

  function setView(v) {
    view = v;
    $$('.tab').forEach((t) => t.classList.toggle('on', t.dataset.view === v));
    $$('#pagebar [data-page]').forEach((t) => t.classList.toggle('on', t.dataset.page === v));
    $('#cuesView').hidden = v !== 'cues'; $('#padsView').hidden = v !== 'pads';
    $('#cueTools').hidden = v !== 'cues'; $('#padTools').hidden = v !== 'pads'; $('#listTabs').hidden = v !== 'cues';
    document.body.classList.toggle('view-cues', v === 'cues'); document.body.classList.toggle('view-pads', v === 'pads');
    renderBanks();
    renderInspector();
  }
  $$('.tab').forEach((t) => t.addEventListener('click', () => setView(t.dataset.view)));

  function setLocked(on) {
    locked = on; document.body.classList.toggle('locked', on); $('#lockBtn').classList.toggle('on', on);
    $('#showName').readOnly = on;
    toast(on ? 'Show mode on: editing is locked' : 'Show mode off: you can edit');
    renderAll();
  }

  // ---------- transport buttons ----------
  function flashGo() { const b = $('#goBtn'); b.classList.add('hit'); setTimeout(() => b.classList.remove('hit'), 120); }
  $('#goBtn').addEventListener('click', go);
  $('#pauseBtn').addEventListener('click', pauseAll);
  $('#fadeAllBtn').addEventListener('click', fadeAll);
  $('#stopAllBtn').addEventListener('click', () => stopAll());
  $('#lockBtn').addEventListener('click', () => setLocked(!locked));
  $('#masterVol').addEventListener('input', (e) => { const v = +e.target.value; engine.setMaster(v); $('#masterOut').textContent = fmtDb(v); $('#mVol').value = v; $('#mVolOut').textContent = fmtDb(v); $('#pbVol').value = v; $('#pbVolOut').textContent = fmtDb(v); show.settings.master = v; markDirty(); });
  $('#showName').addEventListener('input', (e) => { if (locked) return; liveEdit('name', () => { show.name = e.target.value || 'Untitled show'; }); document.title = `${show.name} • · Selene Cue`; });
  $('#showName').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Escape') e.target.blur(); });

  const isWeb = () => document.body.classList.contains('web');
  // ---------- keyboard ----------
  const typing = () => { const a = document.activeElement; return a && (a.matches('input[type=text],input[type=number],textarea,select') || a.isContentEditable); };
  document.addEventListener('keydown', (e) => {
    if (midiLearn && e.key === 'Escape') { cancelLearn(); return; }
    if (!$('#settings').hidden) { if (e.key === 'Escape') closeSettings(); return; }
    { const sh = $('#appSheet'); if (sh && !sh.hidden) { if (e.key === 'Escape') { e.preventDefault(); sh.hidden = true; stopPreview(); } return; } }
    const mod = e.metaKey || e.ctrlKey;
    if (typing()) {
      if (e.key === 'Escape' || (e.key === 'Enter' && !e.target.matches('textarea'))) e.target.blur();
      return;
    }
    if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) go(); return; }
    if (e.key === 'Escape') { e.preventDefault(); stopAll(); return; }
    if (mod) return; // menu shortcuts
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (view !== 'cues' || !show.cues.length) return;
      e.preventDefault();
      let i = cueIndex(playhead); if (i < 0) i = e.key === 'ArrowDown' ? -1 : show.cues.length;
      i = Math.max(0, Math.min(show.cues.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
      playhead = selCue = show.cues[i].id; renderCues(); renderStandby(); renderInspector(); scrollToCue(playhead); return;
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && view === 'cues' && selCue && !locked) { e.preventDefault(); deleteCue(selCue); return; }
    if (e.repeat) return;
    // pad keys work from either view
    const k = e.key.length === 1 ? e.key.toUpperCase() : '';
    if (k) {
      const bank = show.banks[bankIdx];
      const pad = bank.pads.find((p) => p.key && p.key === k && p.file);
      if (pad) { e.preventDefault(); triggerPadDown(pad); return; }
    }
    if (e.key === 'p' || e.key === 'P') { pauseAll(); return; }
    if ((e.key === 'm' || e.key === 'M') && !isWeb()) { setMic(!micOn); return; }
    if (e.key === 'f' || e.key === 'F') { fadeAll(); return; }
    if ((e.key === 'v' || e.key === 'V') && selCue && view === 'cues') { fireCue(cueById(selCue), { preview: true }); }
  });
  document.addEventListener('keyup', (e) => {
    if (typing()) return;
    const k = e.key.length === 1 ? e.key.toUpperCase() : '';
    if (!k) return;
    const pad = show.banks[bankIdx].pads.find((p) => p.key === k && p.file);
    if (pad) padUp(pad);
  });

  // ---------- MIDI ----------
  let midiAccess = null; let midiLearn = null;
  const midiText = (m) => m ? `${m.type === 'cc' ? 'CC' : 'Note'} ${m.num} · ch ${m.ch + 1}` : '—';
  const midiSame = (a, b) => a && b && a.type === b.type && a.num === b.num && a.ch === b.ch;
  async function setupMidi() {
    if (!navigator.requestMIDIAccess) { $('#midiDevs').textContent = 'Not available'; return; }
    try {
      try { midiAccess = await navigator.requestMIDIAccess({ sysex: true }); } catch (e) { midiAccess = await navigator.requestMIDIAccess(); }
      const hook = () => {
        const ins = [...midiAccess.inputs.values()];
        ins.forEach((i) => { i.onmidimessage = onMidi; });
        $('#midiDevs').textContent = ins.length ? ins.map((i) => i.name).join(', ') : 'None plugged in';
      };
      midiAccess.onstatechange = hook; hook();
    } catch { $('#midiDevs').textContent = 'Not allowed'; }
  }
  function onMidi(ev) {
    const [st, d1, d2] = ev.data;
    if (st === 0xf1) { onMtcQuarter(d1); return; }
    if (st === 0xf0) { const x = ev.data; if (x[1] === 0x7f && x[3] === 0x01 && x[4] === 0x01 && x.length >= 10) { mtc.rate = [24, 25, 29.97, 30][(x[5] >> 5) & 3]; onMtcTime((x[5] & 0x1f) * 3600 + x[6] * 60 + x[7] + x[8] / Math.round(mtc.rate)); mtc.secs = -1; onMtcTime((x[5] & 0x1f) * 3600 + x[6] * 60 + x[7] + x[8] / Math.round(mtc.rate)); } return; }
    if (st >= 0xf8) return;
    const t = st & 0xf0, ch = st & 0x0f;
    let m = null, down = false;
    if (t === 0x90 && d2 > 0) { m = { type: 'note', num: d1, ch }; down = true; }
    else if (t === 0x80 || (t === 0x90 && d2 === 0)) { m = { type: 'note', num: d1, ch }; down = false; }
    else if (t === 0xb0) { m = { type: 'cc', num: d1, ch }; down = d2 >= 64; }
    if (!m) return;
    if (midiLearn) { if (!down) return; finishLearn(m); return; }
    const map = prefs.midi || {};
    if (down) {
      if (midiSame(map.go, m)) return go();
      if (midiSame(map.stop, m)) return stopAll();
      if (midiSame(map.fade, m)) return fadeAll();
      if (midiSame(map.pause, m)) return pauseAll();
    }
    for (const p of allPads()) if (midiSame(p.midi, m) && p.file) { if (down) triggerPadDown(p); else padUp(p); }
  }
  function finishLearn(m) {
    const L = midiLearn; midiLearn = null;
    if (L.kind === 'pad') { const p = padById(L.id); if (p) edit(() => { p.midi = m; }); }
    else { prefs.midi = prefs.midi || {}; prefs.midi[L.kind] = m; savePrefs(); renderMidiPrefs(); }
    $$('.learn.on').forEach((b) => b.classList.remove('on'));
    toast(`Learned ${midiText(m)}`);
  }
  function cancelLearn() { midiLearn = null; $$('.learn.on').forEach((b) => b.classList.remove('on')); }
  function renderMidiPrefs() {
    const m = prefs.midi || {};
    $('#midiGo').textContent = midiText(m.go); $('#midiStop').textContent = midiText(m.stop);
    $('#midiFade').textContent = midiText(m.fade); $('#midiPause').textContent = midiText(m.pause);
  }

  // ---------- OSC (from the main process) ----------
  const voiceDucks = new Map(); // source -> { depth, at }
  window.sc.on('osc', (addr, args) => onOsc(addr, args));
  function onOsc(addr, args) {
    if (String(addr).toLowerCase() === '/selene/duck') {
      if (!prefs.voiceDuck) return;
      const a = args || []; const src = String(a[2] || 'voice');
      if (+a[0]) voiceDucks.set(src, { depth: Math.abs(+a[1] || 14), at: performance.now() }); else voiceDucks.delete(src);
      return;
    }
    const parts = String(addr).split('/').filter(Boolean).map((s) => s.toLowerCase());
    if (parts[0] === 'go') return go();
    if (parts[0] === 'stop') return stopAll();
    if (parts[0] === 'fade') return fadeAll();
    if (parts[0] === 'pause') return pausedAll ? null : pauseAll();
    if (parts[0] === 'resume') return resumeAll();
    if (parts[0] === 'cue' && parts[1]) { const c = show.cues.find((x) => x.number.toLowerCase() === parts[1]); if (c) { engine.resume(); if (parts[2] === 'stop') stopCue(c.id, 0); else fireCue(c); } return; }
    if (parts[0] === 'standby' && parts[1]) { const c = show.cues.find((x) => x.number.toLowerCase() === parts[1]); if (c) { playhead = selCue = c.id; renderCues(); renderStandby(); renderInspector(); } return; }
    if (parts[0] === 'pad' && parts[1] && parts[2]) {
      const bank = show.banks[+parts[1] - 1]; const pad = bank && bank.pads[+parts[2] - 1];
      if (pad && pad.file) { if (parts[3] === 'stop') stopPad(pad, pad.fadeOut); else padDown(pad); }
    }
  }

  // ---------- phone / iPad remote (the Mac side) ----------
  let remoteClients = 0, lastStateKey = '';
  function remoteFullState() {
    const c = cueById(playhead);
    return {
      name: show.name, ph: playhead, paused: pausedAll, locked,
      standby: c ? { num: c.number || '', name: c.name || defaultName(c), notes: c.notes || '' } : null,
      cues: show.cues.map((x) => ({ id: x.id, n: x.number, name: x.name || defaultName(x), type: x.type, color: COLORS[x.color] || '', cont: x.cont, len: cueLength(x) })),
      banks: show.banks.map((b) => ({ name: b.name, cols: b.cols || 4, pads: b.pads.map((p) => ({ id: p.id, name: p.name || (p.file ? stripExt(p.file.name) : ''), color: COLORS[p.color] || '', key: p.key, has: !!p.file, mode: p.mode, loop: p.loop })) })),
    };
  }
  function remoteTickState() {
    const running = {}; for (const [id, r] of runs) running[id] = r.status;
    return { active: lastItems.map((i) => ({ kind: i.kind, id: i.id, num: i.num, name: i.name, el: i.el, total: i.total === Infinity ? -1 : i.total, rem: i.rem === Infinity ? -1 : i.rem, status: i.status })), running, pads: [...padVoices.keys()], paused: pausedAll, clock: Date.now() };
  }
  if (window.sc.remoteState) {
    setInterval(() => {
      const st = remoteFullState(); const key = JSON.stringify(st);
      if (key !== lastStateKey) { lastStateKey = key; window.sc.remoteState(st); }
    }, 250);
    setInterval(() => { if (remoteClients) window.sc.remoteTick(remoteTickState()); }, 100);
  }
  window.sc.on('remote:clients', (n) => { remoteClients = n; const el = $('#remoteClients'); if (el) el.textContent = n ? `${n} connected` : 'No one connected'; });
  window.sc.on('remote:cmd', (m) => {
    engine.resume();
    const c = m.id && cueById(m.id), p = m.id && padById(m.id);
    switch (m.cmd) {
      case 'go': go(); break;
      case 'stop': stopAll(); break;
      case 'fade': fadeAll(); break;
      case 'pause': pauseAll(); break;
      case 'standby': if (c) { playhead = selCue = c.id; renderCues(); renderStandby(); renderInspector(); scrollToCue(c.id); } break;
      case 'prev': case 'next': {
        if (!show.cues.length) break;
        let i = cueIndex(playhead); if (i < 0) i = m.cmd === 'next' ? -1 : show.cues.length;
        i = Math.max(0, Math.min(show.cues.length - 1, i + (m.cmd === 'next' ? 1 : -1)));
        playhead = selCue = show.cues[i].id; renderCues(); renderStandby(); renderInspector(); scrollToCue(playhead); break;
      }
      case 'fire': if (c) fireCue(c); break;
      case 'stopcue': if (m.kind === 'pad') { if (p) stopPad(p, 0); } else if (m.id) stopCue(m.id, 0); break;
      case 'pad-down': if (p && p.file) triggerPadDown(p); break;
      case 'pad-up': if (p) padUp(p); break;
    }
  });
  async function remoteApply() {
    prefs.remote = { on: $('#remoteOn').checked, port: +$('#remotePort').value || 53110, pin: prefs.remote?.pin || '' };
    const r = prefs.remote.on ? await window.sc.remoteStart(prefs.remote) : await window.sc.remoteStop();
    if (r.pin) prefs.remote.pin = r.pin;
    savePrefs();
    showRemoteInfo(r);
  }
  async function showRemoteInfo(r) {
    r = r || await window.sc.remoteInfo();
    $('#remoteOn').checked = r.on || !!prefs.remote?.on && !r.error;
    $('#remoteBox').hidden = !r.on;
    $('#remoteErr').textContent = r.error || '';
    if (!r.on) return;
    const url = r.urls[0];
    $('#remoteUrl').textContent = url ? url.replace(/\?k=.*/, '') : '';
    $('#remotePin').textContent = r.pin;
    $('#remoteClients').textContent = r.clients ? `${r.clients} connected` : 'No one connected';
    $('#remoteQr').src = url ? await window.sc.remoteQr(url) : '';
    $('#remoteOther').innerHTML = r.urls.slice(1).map((u) => `<div>${esc(u.replace(/\?k=.*/, ''))}</div>`).join('');
  }
  if (window.sc.remoteStart) {
    $('#remoteOn').addEventListener('change', remoteApply);
    $('#remotePort').addEventListener('change', remoteApply);
    $('#remoteNewPin').addEventListener('click', () => { if (prefs.remote) prefs.remote.pin = ''; remoteApply(); });
  }

  // ---------- settings ----------
  async function openSettings() {
    $('#settings').hidden = false;
    const s = show.settings;
    $('#stopFade').value = s.stopAllFade; $('#fadeAllTime').value = s.fadeAllTime; $('#goGuard').value = s.goGuard; $('#defFade').value = s.defaultFade;
    $('#padVol').value = s.padVolume; $('#padVolOut').textContent = fmtDb(s.padVolume);
    $('#oscOn').checked = !!prefs.osc?.on; $('#voiceDuck').checked = !!prefs.voiceDuck; $('#oscPort').value = prefs.osc?.port || 53100;
    renderMidiPrefs();
    if (window.sc.remoteStart) { $('#remotePort').value = prefs.remote?.port || 53110; showRemoteInfo(); } else $('#remoteGroup').hidden = true;
    $('#aboutVer').textContent = `Selene Cue ${info.version}`;
    try {
      // device names need one mic permission; skip it in the iPhone/iPad app (it would switch the audio session to record and stop Spotify)
      if (!window.__seleneNative) await navigator.mediaDevices.getUserMedia({ audio: true }).then((st) => st.getTracks().forEach((t) => t.stop())).catch(() => {});
      const all = await navigator.mediaDevices.enumerateDevices();
      const devs = all.filter((d) => d.kind === 'audiooutput');
      const opt = (d, cur) => { const v = d.deviceId === 'default' ? '' : d.deviceId; return `<option value="${esc(v)}" ${v === (cur || '') ? 'selected' : ''}>${esc(d.label || 'Output')}</option>`; };
      $('#outDev').innerHTML = devs.map((d) => opt(d, prefs.outputId)).join('');
      $('#prevDev').innerHTML = '<option value="">Same as the show</option>' + devs.filter((d) => d.deviceId !== 'default').map((d) => opt(d, prefs.previewId)).join('');
      const ins = all.filter((d) => d.kind === 'audioinput');
      $('#micDev').innerHTML = ins.map((d) => { const v = d.deviceId === 'default' ? '' : d.deviceId; return `<option value="${esc(v)}" ${v === (prefs.mic?.deviceId || '') ? 'selected' : ''}>${esc(d.label || 'Microphone')}</option>`; }).join('') || '<option value="">No microphone found</option>';
    } catch { $('#outDev').innerHTML = '<option value="">System output</option>'; }
    $('#outChans').textContent = `${engine.channels || 2} channels${(engine.channels || 2) > 2 ? ': cues and pads can each pick an output pair' : ''}`;
    $('#prevRow').hidden = typeof AudioContext.prototype.setSinkId !== 'function';
    const mp = prefs.mic || {};
    $('#micOn').checked = micOn; $('#micVol').value = mp.volume || 0; $('#micVolOut').textContent = fmtDb(mp.volume || 0);
    $('#micDuck').value = String(mp.duck ?? -12); $('#micThr').value = mp.threshold ?? -40; $('#micThrOut').textContent = `${mp.threshold ?? -40} dB`;
    const n = Math.floor((engine.channels || 2) / 2);
    $('#micOut').innerHTML = Array.from({ length: n }, (_, k) => `<option value="${k}" ${(mp.out | 0) === k ? 'selected' : ''}>${2 * k + 1}-${2 * k + 2}</option>`).join(''); $('#micOutRow').hidden = n < 2;
  }
  function closeSettings() { $('#settings').hidden = true; cancelLearn(); }
  $('#settings').addEventListener('click', (e) => { if (e.target.id === 'settings' || e.target.closest('[data-close]')) closeSettings(); });
  $('#outDev').addEventListener('change', async (e) => { prefs.outputId = e.target.value; savePrefs(); const ok = await engine.setOutput(prefs.outputId); toast(ok ? 'Output changed' : 'Could not switch output', !ok); });
  $('#prevDev').addEventListener('change', (e) => { prefs.previewId = e.target.value; savePrefs(); if (prevEng) prevEng.setOutput(prefs.previewId); toast(prefs.previewId ? 'Previews now play in the headphones output' : 'Previews play through the show output'); });
  const micPref = (k, v) => { prefs.mic = Object.assign({ duck: -12, threshold: -40, volume: 0 }, prefs.mic || {}, { [k]: v }); savePrefs(); };
  $('#micOn').addEventListener('change', (e) => setMic(e.target.checked));
  $('#micDev').addEventListener('change', (e) => { micPref('deviceId', e.target.value); if (micOn) setMic(true); });
  $('#micVol').addEventListener('input', (e) => { const v = +e.target.value; micPref('volume', v); engine.setMicVolume(v); $('#micVolOut').textContent = fmtDb(v); });
  $('#micDuck').addEventListener('change', (e) => micPref('duck', +e.target.value));
  $('#micThr').addEventListener('input', (e) => { micPref('threshold', +e.target.value); $('#micThrOut').textContent = `${e.target.value} dB`; });
  $('#micOut').addEventListener('change', (e) => { micPref('out', +e.target.value); if (micOn) setMic(true); });
  $('#micBtn').addEventListener('click', () => setMic(!micOn));
  $('#trigArm').addEventListener('change', (e) => setArmed(e.target.checked));
  $('#trigPill').addEventListener('click', () => { setArmed(false); toast('Triggers disarmed'); });
  { const mo = $('#mixOthers'); if (mo) { mo.checked = localStorage.getItem('selene-mix') !== '0'; mo.addEventListener('change', (e) => { localStorage.setItem('selene-mix', e.target.checked ? '1' : '0'); if (window.__applyAudioSession) window.__applyAudioSession(); toast(e.target.checked ? 'Plays over Spotify. Keep the Silent switch off.' : 'Plays with Silent on and in the background. Stops Spotify.'); }); } }
  $('#bigMeterOn').addEventListener('change', (e) => { prefs.bigMeter = e.target.checked; prefs.bigMeterV = 1; savePrefs(); applyBigMeter(); });
  $('#padVol').addEventListener('input', (e) => { const v = +e.target.value; show.settings.padVolume = v; engine.setPadBus(v); $('#padVolOut').textContent = fmtDb(v); markDirty(); });
  for (const [id, k] of [['stopFade', 'stopAllFade'], ['fadeAllTime', 'fadeAllTime'], ['goGuard', 'goGuard'], ['defFade', 'defaultFade']]) {
    $('#' + id).addEventListener('change', (e) => { show.settings[k] = Math.max(0, parseFloat(e.target.value) || 0); markDirty(); });
  }
  $('#settings').addEventListener('click', (e) => {
    const l = e.target.closest('[data-learn]'); if (l) { cancelLearn(); l.classList.add('on'); midiLearn = { kind: l.dataset.learn, btn: l }; }
    const c = e.target.closest('[data-clear]'); if (c) { if (prefs.midi) delete prefs.midi[c.dataset.clear]; savePrefs(); renderMidiPrefs(); }
  });
  $('#voiceDuck').addEventListener('change', (e) => { prefs.voiceDuck = e.target.checked; if (prefs.voiceDuck && !$('#oscOn').checked) { $('#oscOn').checked = true; oscApply(); } savePrefs(); });
  const oscApply = async () => { prefs.osc = { on: $('#oscOn').checked, port: +$('#oscPort').value || 53100 }; savePrefs(); const r = await window.sc.oscListen(prefs.osc); $('#oscState').textContent = r.listening ? `Listening on ${r.port}` : r.error || 'Off'; };
  $('#oscOn').addEventListener('change', oscApply); $('#oscPort').addEventListener('change', oscApply);
  $('#settingsBtn').addEventListener('click', openSettings);
  function savePrefs() { window.sc.setPrefs(prefs); }

  // ---------- files: new / open / save ----------
  async function confirmDiscard() {
    if (!dirty) return true;
    const r = await window.sc.askUnsaved();
    if (r === 'cancel') return false;
    if (r === 'save') return !!(await save());
    return true;
  }
  function loadShow(s, p) {
    stopAll(0);
    show = Object.assign(newShow(), s);
    if (!Array.isArray(s.lists) || !s.lists.length) { show.lists = null; show.curList = 0; } // older shows: one list from show.cues
    show.settings = Object.assign(newShow().settings, s.settings || {});
    if (!show.banks || !show.banks.length) show.banks = [newBank(1)];
    normalizeLists(); listHeads.clear();
    showPath = p; dirty = false; $('#dirty').classList.remove('on');
    undo.length = 0; redo.length = 0; missing.clear();
    selCue = null; selPad = null; bankIdx = 0;
    playhead = show.cues[0]?.id || null;
    engine.setMaster(show.settings.master || 0); $('#masterVol').value = show.settings.master || 0; $('#masterOut').textContent = fmtDb(show.settings.master || 0); $('#mVol').value = show.settings.master || 0; $('#mVolOut').textContent = fmtDb(show.settings.master || 0); $('#pbVol').value = show.settings.master || 0; $('#pbVolOut').textContent = fmtDb(show.settings.master || 0);
    engine.setPadBus(show.settings.padVolume || 0);
    renderAll();
    resolveShowFiles();
  }
  async function save(saveAs = false) {
    const p = await window.sc.saveShow({ path: showPath, show, saveAs });
    if (!p) return null;
    showPath = p; dirty = false; $('#dirty').classList.remove('on');
    renderAll();
    toast('Saved');
    return p;
  }
  window.sc.on('show:opened', ({ path: p, show: s }) => {
    if (!s || s.app !== 'selene-cue') { toast('That file is not a Selene Cue show', true); return; }
    loadShow(s, p);
    toast(`Opened ${show.name}`);
  });
  window.sc.on('app:close-request', async () => { if (await confirmDiscard()) window.sc.confirmClose(); });
  window.sc.on('menu', async (cmd, arg) => {
    switch (cmd) {
      case 'new': if (await confirmDiscard()) loadShow(newShow(), null); break;
      case 'open': if (await confirmDiscard()) window.sc.openShowDialog(); break;
      case 'open-path': if (await confirmDiscard()) window.sc.openShowPath(arg); break;
      case 'save': save(); break;
      case 'save-as': save(true); break;
      case 'export': if (window.sc.exportShow) { toast('Packing the show and its sounds…'); const ok = await window.sc.exportShow(JSON.parse(JSON.stringify(show))); if (ok === false) toast('Could not export the show', true); } break;
      case 'import': if (window.sc.importShow && await confirmDiscard()) window.sc.importShow(); break;
      case 'collect': {
        const r = await window.sc.collect({ show });
        if (r) { loadShow(r.show, r.path); toast(`Copied the show and ${r.count} sound${r.count === 1 ? '' : 's'} into one folder`); }
        break;
      }
      case 'add-files': { const ps = await window.sc.pickAudio(); if (!ps.length) break; if (view === 'pads') { const bank = show.banks[bankIdx]; edit(() => { let i = 0; for (const p of ps) { while (i < bank.pads.length && bank.pads[i].file) i++; if (i >= bank.pads.length) break; Object.assign(bank.pads[i], { file: { path: p, name: baseName(p) } }); } }); ps.forEach((p) => loadFile({ path: p }).then(scheduleRender)); } else addAudioCues(ps); break; }
      case 'undo': if (!typing()) doUndo(); else document.execCommand('undo'); break;
      case 'redo': if (!typing()) doRedo(); else document.execCommand('redo'); break;
      case 'duplicate': duplicateCue(); break;
      case 'renumber': renumber(); break;
      case 'new-audio': setView('cues'); addCue('audio'); break;
      case 'new-fade': setView('cues'); addCue('fade'); break;
      case 'new-stop': setView('cues'); addCue('stop'); break;
      case 'new-wait': setView('cues'); addCue('wait'); break;
      case 'new-note': setView('cues'); addCue('note'); break;
      case 'new-group': setView('cues'); addCue('group'); break;
      case 'new-control': setView('cues'); addCue('control'); break;
      case 'arm-triggers': setArmed(!show.settings.triggersArmed); toast(show.settings.triggersArmed ? 'Triggers armed' : 'Triggers disarmed'); break;
      case 'new-playlist': setView('cues'); addCue('playlist'); break;
      case 'new-list': $('[data-add-list]')?.click(); break;
      case 'copy-cue': setView('cues'); copyCue(false); break;
      case 'paste-cue': setView('cues'); if (!pasteCues('')) toast('Nothing to paste'); break;
      case 'preview': if (selCue) fireCue(cueById(selCue), { preview: true }); break;
      case 'go': go(); break;
      case 'pause-all': pauseAll(); break;
      case 'fade-all': fadeAll(); break;
      case 'stop-all': stopAll(); break;
      case 'toggle-lock': setLocked(!locked); break;
      case 'view-cues': setView('cues'); break;
      case 'view-pads': setView('pads'); break;
      case 'settings': openSettings(); break;
    }
  });

  // ---------- toast ----------
  let toastT = 0;
  function toast(msg, err = false) { const t = $('#toast'); t.textContent = msg; t.classList.toggle('err', err); t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 2600); }

  // ---------- start ----------
  (async () => {
    info = await window.sc.info();
    try { LIB = (await window.sc.libraryIndex()) || {}; } catch { LIB = {}; }
    if (!dirty && !showPath && !show.cues.length) { show = newShow(); }
    if (info.platform === 'darwin') document.body.classList.add('mac');
    prefs = Object.assign(prefs, await window.sc.getPrefs());
    if (prefs.outputId) engine.setOutput(prefs.outputId);
    // the small meter used to hide the big one by accident: turn it back on once
    if (!prefs.bigMeterV) { prefs.bigMeter = true; prefs.bigMeterV = 1; savePrefs(); }
    applyBigMeter();
    if (prefs.osc?.on) window.sc.oscListen(prefs.osc).then((r) => { if (!r.listening) toast(`OSC: ${r.error}`, true); });
    setupMidi();
    if (prefs.remote?.on && window.sc.remoteStart) window.sc.remoteStart(prefs.remote).then((r) => { if (r.pin && r.pin !== prefs.remote.pin) { prefs.remote.pin = r.pin; savePrefs(); } if (r.error) toast(`Phone remote: ${r.error}`, true); });
    if (info.platform === 'web') { document.body.classList.add('web'); $('#oscGroup').hidden = true; }
    renderAll();
    requestAnimationFrame(frame);
    // audio starts on the first click or key (browsers keep it asleep until then)
    const wake = () => engine.resume();
    window.addEventListener('pointerdown', wake, { once: true }); window.addEventListener('keydown', wake, { once: true });
    window.__sc = { onOsc, get lastVoiceDuck() { return lastVoiceDuck; }, onMtcTime, sendControl, setArmed, get show() { return show; }, get prefs() { return prefs; }, setMic, get micOn() { return micOn; }, renderInspector, engine, setList, pasteCues, copyCue, skipSong, get lastDuck() { return lastDuck; }, select(id) { selCue = id; renderAll(); }, go, stopAll, fadeAll, pauseAll, addAudioCues, runs, padVoices, triggerPadDown, padUp, setView, loadShow, get playhead() { return playhead; } }; // for tests
  })();
})();
