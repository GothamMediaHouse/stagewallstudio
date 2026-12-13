// Selene Voice: God mic, announcements (recorded, imported or text to speech), timed show calls, as-run log.
/* global window, document, navigator, localStorage, speechSynthesis, SpeechSynthesisUtterance */
(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Math.random().toString(36).slice(2, 10);
  const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
  const pad2 = (n) => String(n).padStart(2, '0');
  const fmt = (s) => { if (!isFinite(s)) return '–'; s = Math.max(0, s); const m = Math.floor(s / 60); return `${m}:${pad2(Math.floor(s % 60))}`; };
  const fmtT = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  const todayKey = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  // show a stored "HH:MM" the way this device shows times (1:30 PM or 13:30)
  const fmtClock = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); const d = new Date(); d.setHours(h, m, 0, 0); return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
  const dbTxt = (v) => (v <= -40 ? '−∞' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)} dB`);

  const sc = window.sc;
  const Engine = window.SeleneVoiceEngine;
  const engine = new Engine();
  const CHIMES = Engine.CHIMES;
  const COLORS = ['', '#e8a33a', '#5b8def', '#9b7bff', '#f06292', '#2ec4b6', '#3ecf8e', '#ef4f4a', '#8a909c'];
  const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'Q', 'W', 'E', 'R', 'Y', 'U', 'I', 'O'];
  const isWeb = !!sc.web;

  // ---------- state ----------
  let show = newShow();
  let showPath = null;
  let dirty = false;
  let locked = false;
  let selId = null;
  let view = 'ann';
  let undo = []; let redo = [];
  let prefs = {
    micId: '', outputId: '', micGain: 0, hpf: true, presence: true, comp: true, talkChime: 'none', duckDb: 14,
    master: 0, annLevel: 0, chimeLevel: -6, talkMode: 'hold', interrupt: 'cut', sayVoice: '', sayChime: 'two', chimeFile: '',
    osc: { on: true, port: 53300 }, oscOut: [], duckPlay: true, duckPlayHost: '127.0.0.1', bigMeter: true, remote: { on: false, port: 53310, pin: '' },
  };
  let voices = []; // [{id, name, lang}]
  const durations = new Map(); // ann.id -> seconds
  const peaks = new Map(); // ann.id -> [..]
  const missing = new Set();
  let log = loadLog();

  function newShow() { return { app: 'selene-voice', version: 1, name: 'Untitled show', announcements: [], schedule: [], scheduleOn: true }; }
  function newAnn(o = {}) {
    const n = show.announcements.reduce((m, a) => Math.max(m, parseFloat(a.num) || 0), 0) + 1;
    const used = new Set(show.announcements.map((a) => a.key));
    return { id: uid(), num: String(n), name: '', kind: 'tts', text: '', voice: prefs.sayVoice || '', rate: 1, file: null, chime: 'two', endChime: 'none', gain: 0, repeat: 1, gap: 2, color: '', key: KEYS.find((k) => !used.has(k)) || '', group: '', ...o };
  }
  const byId = (id) => show.announcements.find((a) => a.id === id);
  const annLabel = (a) => a.name || (a.kind === 'tts' ? a.text.slice(0, 48) : a.file?.name) || 'Untitled';

  // ---------- edits, undo, dirty, autosave ----------
  function commit(fn, { render = true } = {}) {
    undo.push(JSON.stringify(show)); if (undo.length > 100) undo.shift(); redo = [];
    fn();
    setDirty(true);
    if (render) renderAll();
  }
  function setDirty(d) {
    dirty = d; $('#dirty').classList.toggle('on', d);
    if (d) { clearTimeout(setDirty.t); setDirty.t = setTimeout(autosave, 1200); }
  }
  async function autosave() {
    // the browser/iPad version always keeps the show; the desktop app keeps it once it has been saved to a file
    if (!dirty) return;
    if (isWeb || showPath) await save(false, true);
  }
  function doUndo() { if (!undo.length) return; redo.push(JSON.stringify(show)); show = JSON.parse(undo.pop()); setDirty(true); renderAll(); }
  function doRedo() { if (!redo.length) return; undo.push(JSON.stringify(show)); show = JSON.parse(redo.pop()); setDirty(true); renderAll(); }

  async function save(saveAs = false, auto = false) {
    show.name = $('#showName').value.trim() || 'Untitled show';
    const p = await sc.saveShow({ path: showPath, show, saveAs, auto });
    if (!p) return false;
    showPath = p; setDirty(false); clearTimeout(setDirty.t);
    prefs.lastShow = p; savePrefs();
    if (!auto) toast('Saved');
    return true;
  }
  async function confirmLoseChanges() {
    if (!dirty || (isWeb && showPath)) return true;
    const r = await sc.askUnsaved();
    if (r === 'cancel') return false;
    if (r === 'save') return save();
    return true;
  }
  function loadShow(s, p) {
    stopAll(true);
    show = Object.assign(newShow(), s || {});
    show.announcements = (show.announcements || []).map((a) => Object.assign(newAnn(), a));
    show.schedule = show.schedule || [];
    showPath = p || null; undo = []; redo = []; selId = null;
    durations.clear(); peaks.clear(); missing.clear();
    $('#showName').value = show.name || 'Untitled show';
    setDirty(false); clearTimeout(setDirty.t);
    renderAll();
    preloadAll();
  }

  // ---------- audio for an announcement ----------
  const voiceFor = (a) => a.voice || prefs.sayVoice || '';
  const bufKey = (a) => (a.kind === 'file' ? `f:${a.file?.path}` : `t:${voiceFor(a)}|${a.rate}|${a.text}`);
  let renderBroken = false;
  const canRender = () => !isWeb && typeof sc.ttsRender === 'function';
  async function bufferFor(a) {
    if (a.kind === 'file') {
      if (!a.file?.path) throw new Error('No audio file');
      let p = a.file.path;
      if (!isWeb) { p = await sc.resolve({ showPath, file: a.file }); if (!p) { missing.add(a.id); throw new Error(`Can't find ${a.file.name}`); } if (p !== a.file.path) a.file.path = p; }
      missing.delete(a.id);
      return engine.decode(bufKey(a), () => sc.readFile(p));
    }
    if (!a.text.trim()) throw new Error('No text');
    if (!canRender() || renderBroken) return null; // speak live with the device's voices
    try { return await engine.decode(bufKey(a), () => sc.ttsRender({ text: a.text, voice: voiceFor(a), rate: a.rate })); } catch (e) {
      // the computer could not render speech to a file: speak live instead (plays on the default output, no ducking)
      console.warn('tts render', e); renderBroken = true;
      toast('Speech could not be rendered on this computer, so it is spoken live on the default output.', true);
      return null;
    }
  }
  async function preload(a) {
    try {
      const b = await bufferFor(a);
      if (b) { durations.set(a.id, b.duration); peaks.set(a.id, Engine.peaks(b, 48)); }
      else if (a.kind === 'tts') durations.set(a.id, estimateSpeech(a.text, a.rate));
    } catch (e) { if (a.kind === 'file') missing.add(a.id); }
    renderCard(a);
  }
  function preloadAll() { show.announcements.forEach((a) => preload(a)); }
  const estimateSpeech = (t, rate = 1) => Math.max(1, (String(t).trim().split(/\s+/).length / 2.6) / (rate || 1));

  // web: the device's own speech
  function webVoices() {
    try { return speechSynthesis.getVoices().map((v) => ({ id: v.voiceURI, name: v.name, lang: v.lang })); } catch { return []; }
  }
  function speakWeb(text, voiceId, rate, gainDb) {
    return new Promise((res) => {
      try {
        const u = new SpeechSynthesisUtterance(text);
        const v = speechSynthesis.getVoices().find((x) => x.voiceURI === voiceId || x.name === voiceId);
        if (v) { u.voice = v; u.lang = v.lang; }
        u.rate = rate || 1; u.volume = Math.min(1, Engine.dbToGain(gainDb + prefs.annLevel + prefs.master));
        u.onend = () => res(); u.onerror = () => res();
        speechSynthesis.speak(u);
      } catch { res(); }
    });
  }

  // ---------- playing announcements ----------
  let token = 0;
  let current = null; // { a, via, phase, h, t0, dur, rep }
  const queue = [];
  async function play(a, via = 'Button') {
    if (!a) return;
    await engine.resume();
    if (current && prefs.interrupt === 'queue') { queue.push({ a, via }); toast(`Queued: ${annLabel(a)}`); renderNow(); renderCards(); return; }
    stopAnnouncements(0.35);
    const my = ++token;
    current = { a, via, phase: 'load', h: null, t0: 0, dur: durations.get(a.id) || 0, rep: 0 };
    renderNow(); renderCard(a);
    let buf = null;
    try { buf = await bufferFor(a); } catch (e) { toast(e.message, true); if (token === my) { current = null; renderNow(); renderCard(a); } return; }
    if (token !== my) return;
    if (buf) { durations.set(a.id, buf.duration); if (!peaks.has(a.id)) peaks.set(a.id, Engine.peaks(buf, 48)); }
    addLog(a.kind === 'tts' ? 'SAY' : 'ANN', `${a.num} · ${annLabel(a)}`, via);
    oscOut('announce-start', a);
    const reps = Math.max(1, Math.min(10, a.repeat | 0 || 1));
    for (let r = 0; r < reps; r++) {
      current.rep = r;
      if (a.chime && a.chime !== 'none') {
        current.phase = 'chime'; renderNow();
        const len = engine.chime(a.chime);
        await sleep((len - (a.chime === 'custom' ? 0.1 : 0.55)) * 1000);
        if (token !== my) return;
      }
      current.phase = 'speech';
      if (buf) {
        const h = engine.play(buf, { gainDb: a.gain });
        Object.assign(current, { h, t0: h.start, dur: buf.duration });
        renderNow(); renderCard(a);
        await h.ended;
      } else {
        Object.assign(current, { h: null, t0: engine.now(), dur: estimateSpeech(a.text, a.rate) });
        renderNow(); renderCard(a);
        await speakWeb(a.text, voiceFor(a), a.rate, a.gain);
      }
      if (token !== my) return;
      if (r < reps - 1) { current.phase = 'gap'; renderNow(); await sleep((+a.gap || 0) * 1000); if (token !== my) return; }
    }
    if (a.endChime && a.endChime !== 'none') { current.phase = 'chime'; renderNow(); await sleep(engine.chime(a.endChime) * 1000); if (token !== my) return; }
    current = null;
    oscOut('announce-end', a);
    renderNow(); renderCard(a);
    const nxt = queue.shift(); if (nxt) play(nxt.a, nxt.via); else renderCards();
  }
  function stopAnnouncements(fade = 0.3) {
    token++;
    const was = current; current = null;
    engine.stopAll(fade);
    try { speechSynthesis.cancel(); } catch {}
    if (was) { oscOut('announce-end', was.a); renderCard(was.a); }
    renderNow();
  }
  function stopAll(quiet) {
    queue.length = 0;
    stopAnnouncements(0.25);
    if (talking) talkOff('Stop');
    latched = false; renderTalk();
    if (!quiet) addLog('STOP', 'Stop all', 'Button');
  }
  async function say(text, via = 'Button', chime = prefs.sayChime) {
    text = String(text || '').trim(); if (!text) return;
    const a = newAnn({ id: 'say-' + uid(), num: '›', name: text.length > 60 ? text.slice(0, 58) + '…' : text, text, voice: prefs.sayVoice, chime, key: '' });
    if (canRender()) $('#sayBtn').disabled = true;
    try { await play(a, via); } finally { $('#sayBtn').disabled = false; }
  }

  // ---------- God mic ----------
  let talking = false; let latched = false; let talkT0 = 0; let talkToken = 0; let chimingTalk = false;
  let micOpen = false;
  async function ensureMic() {
    if (engine.mic) return true;
    try {
      if (sc.micAccess) { const st = await sc.micAccess(); if (st === 'denied' || st === 'restricted') { micStatus('blocked', 'bad'); toast('The microphone is blocked. Allow Selene Voice in System Settings > Privacy > Microphone.', true); return false; } }
      await engine.resume();
      const r = await engine.openMic(prefs.micId);
      micOpen = true; micStatus(shortName(r.label) || 'on', 'ok');
      fillDevices();
      return true;
    } catch (e) {
      micOpen = false; micStatus('no mic', 'bad');
      toast(e && e.name === 'NotAllowedError' ? 'Microphone permission was refused.' : `Couldn't open the microphone: ${e.message || e.name}`, true);
      return false;
    }
  }
  const shortName = (s) => String(s || '').replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '').slice(0, 28);
  function micStatus(t, cls) { const el = $('#micState'); el.textContent = t; el.className = 'mic-state ' + (cls || ''); }
  async function talkOn(via = 'Button') {
    if (talking || chimingTalk) return;
    if (!(await ensureMic())) return;
    const my = ++talkToken;
    if (prefs.talkChime && prefs.talkChime !== 'none') {
      chimingTalk = true; engine.duck(true); renderTalk();
      const len = engine.chime(prefs.talkChime);
      await sleep((len - 0.5) * 1000);
      chimingTalk = false;
      if (my !== talkToken) { engine.duck(false); renderTalk(); return; }
    }
    talking = true; talkT0 = Date.now();
    engine.setTalk(true);
    oscOut('talk-on');
    renderTalk();
    talkOn.via = via;
  }
  function talkOff(via = 'Button') {
    talkToken++;
    if (chimingTalk) { chimingTalk = false; engine.duck(false); renderTalk(); return; }
    if (!talking) return;
    talking = false;
    engine.setTalk(false);
    oscOut('talk-off');
    const secs = (Date.now() - talkT0) / 1000;
    if (secs > 0.4) addLog('MIC', 'God mic', talkOn.via || via, secs);
    renderTalk();
  }
  function setLatch(on, via) { latched = on; if (on) talkOn(via); else talkOff(via); renderTalk(); }
  function renderTalk() {
    const b = $('#talkBtn');
    b.classList.toggle('live', talking); b.classList.toggle('armed', chimingTalk);
    $('#talkHint').textContent = talking ? (latched ? 'latched' : 'live') : chimingTalk ? 'chime…' : prefs.talkMode === 'toggle' ? 'click' : 'hold';
    $('#latchBtn').classList.toggle('on', latched);
    renderNow();
    sendRemote();
  }

  // ---------- OSC out ----------
  function oscOut(when, a) {
    if (isWeb) return;
    for (const o of prefs.oscOut || []) {
      if (o.when !== when || !o.host || !o.port || !o.address) continue;
      const args = o.arg === '' || o.arg == null ? [] : [isNaN(+o.arg) ? String(o.arg).replace('{num}', a?.num || '').replace('{name}', a ? annLabel(a) : '') : +o.arg];
      sc.oscSend({ host: o.host, port: +o.port, address: o.address.replace('{num}', a?.num || ''), args });
    }
  }

  // ---------- duck Selene Play and Selene Cue (and other music) automatically ----------
  // Mac/PC: OSC /selene/duck 1|0 to Selene Play (53400) and Selene Cue (53100), repeated every second while ducked, so Play
  // lets the music back up by itself if Voice ever stops. iPhone/iPad: the app asks iOS to duck other apps.
  let duckState = false;
  function wantDuck() { return !!(talking || chimingTalk || current); }
  function sendDuck(on) {
    if (!prefs.duckPlay) return;
    // every Selene music app listens on its own OSC port: Selene Play 53400, Selene Cue 53100
    if (!isWeb && sc.oscSend) for (const port of [53400, 53100]) sc.oscSend({ host: prefs.duckPlayHost || '127.0.0.1', port, address: '/selene/duck', args: [on ? 1 : 0, { f: prefs.duckDb || 14 }, 'voice'] });
    const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.selene;
    if (h) h.postMessage({ kind: 'duck', on });
  }
  function updateDuck() {
    const w = wantDuck();
    if (w === duckState) return;
    duckState = w; sendDuck(w);
  }
  setInterval(() => { updateDuck(); if (duckState && !isWeb) sendDuck(true); }, 1000);

  // ---------- commands from OSC, HTTP, the phone remote ----------
  function findAnn(x) {
    const s = String(x ?? '').trim(); if (!s) return null;
    return show.announcements.find((a) => a.num === s) || show.announcements.find((a) => annLabel(a).toLowerCase() === s.toLowerCase()) || show.announcements.find((a) => a.id === s);
  }
  function command(parts, args, via) {
    const [c, sub] = parts; const arg = args[0];
    const truthy = (v) => v === true || v === 1 || v === '1' || v === 'on' || v === 'true';
    switch (c) {
      case 'play': case 'go': { const a = findAnn(sub ?? arg); if (a) play(a, via); else toast(`${via}: no announcement "${sub ?? arg ?? ''}"`, true); break; }
      case 'stop': case 'stopall': case 'panic': stopAll(); break;
      case 'talk': case 'mic': {
        const mode = sub || (arg === undefined ? 'toggle' : truthy(arg) ? 'on' : 'off');
        if (mode === 'on') setLatch(true, via); else if (mode === 'off') setLatch(false, via); else setLatch(!(talking || latched), via);
        break;
      }
      case 'latch': setLatch(!(talking || latched), via); break;
      case 'say': say(args.join(' ') || sub, via); break;
      case 'chime': engine.resume().then(() => { engine.chime(sub && CHIMES[sub] ? sub : prefs.sayChime !== 'none' ? prefs.sayChime : 'two'); addLog('CHIME', 'Chime', via); }); break;
      case 'schedule': show.scheduleOn = sub ? sub === 'on' : truthy(arg); $('#schedOn').checked = show.scheduleOn; renderSched(); break;
      default: break;
    }
  }
  sc.on('osc', (m) => {
    const parts = m.address.split('/').filter(Boolean).map((p) => p.toLowerCase());
    if (parts[0] === 'voice' || parts[0] === 'selene') parts.shift();
    if (parts[0] === 'voice') parts.shift();
    command(parts, m.args || [], 'OSC');
  });
  sc.on('remote:cmd', (m) => {
    const args = m.args || [];
    const sub = ['talk', 'mic', 'schedule', 'chime'].includes(m.cmd) && args.length ? [String(args[0])] : [];
    command([String(m.cmd).toLowerCase(), ...sub], args, m.via || 'Remote');
  });

  // ---------- as-run log ----------
  function loadLog() { try { const l = JSON.parse(localStorage.getItem('selenevoice-log') || '[]'); const cut = Date.now() - 7 * 864e5; return l.filter((e) => e.t > cut); } catch { return []; } }
  function addLog(kind, what, via, dur) {
    log.push({ t: Date.now(), kind, what, via, dur: dur ? Math.round(dur * 10) / 10 : undefined });
    if (log.length > 2000) log = log.slice(-2000);
    try { localStorage.setItem('selenevoice-log', JSON.stringify(log)); } catch {}
    if (view === 'log') renderLog();
  }
  function renderLog() {
    const el = $('#logList');
    const rows = log.slice().reverse().slice(0, 400);
    if (!rows.length) { el.innerHTML = '<div class="s-empty">Nothing has gone out yet.</div>'; return; }
    let lastDay = '';
    el.innerHTML = rows.map((e) => {
      const d = new Date(e.t); const day = d.toDateString();
      const head = day !== lastDay ? `<div class="group-h" style="margin:14px 0 4px">${day === new Date().toDateString() ? 'Today' : esc(day)}</div>` : '';
      lastDay = day;
      const k = e.kind === 'MIC' ? 'mic' : e.kind === 'ANN' ? 'ann' : 'say';
      return `${head}<div class="lrow"><span class="t">${fmtT(d)}</span><span class="k ${k}">${esc(e.kind)}</span><span>${esc(e.what)}${e.dur ? ` <span class="muted">· ${fmt(e.dur)}</span>` : ''}</span><span class="v">${esc(e.via || '')}</span></div>`;
    }).join('');
  }
  async function exportLog() {
    const csv = 'Date,Time,Type,What,Triggered by,Duration (s)\n' + log.map((e) => { const d = new Date(e.t); return [todayKey(d), fmtT(d), e.kind, `"${String(e.what).replace(/"/g, '""')}"`, e.via || '', e.dur || ''].join(','); }).join('\n');
    const name = `${show.name || 'Show'} as-run ${todayKey()}`;
    if (sc.saveLog) { const p = await sc.saveLog({ name, csv }); if (p) toast('Log exported'); }
  }

  // ---------- rendering ----------
  function renderAll() { renderCards(); renderInspector(); renderSched(); renderNow(); sendRemote(); }

  function cardHtml(a) {
    const playing = current && current.a.id === a.id;
    const queued = queue.some((q) => q.a.id === a.id);
    const kind = a.kind === 'tts' ? 'SPEECH' : a.file?.rec ? 'REC' : 'FILE';
    const dur = durations.get(a.id);
    const pk = peaks.get(a.id);
    const body = a.kind === 'tts'
      ? `<div class="c-text">“${esc(a.text || 'No text yet')}”</div>`
      : `<div class="c-wave">${(pk || Array(48).fill(0.08)).map((p, i) => `<i data-i="${i}" style="height:${Math.max(2, Math.round(p * 26))}px"></i>`).join('')}</div>`;
    const ch = a.chime && a.chime !== 'none' ? `<span class="chimed" title="Chime first"><svg><use href="#i-bell"/></svg></span>` : '';
    const rep = a.repeat > 1 ? `<span class="chimed"><svg><use href="#i-repeat"/></svg>×${a.repeat}</span>` : '';
    return `<button class="card${playing ? ' playing' : ''}${queued ? ' queued' : ''}${selId === a.id ? ' sel' : ''}${missing.has(a.id) ? ' missing' : ''}" data-id="${a.id}" style="--c:${a.color || '#3a3e47'}">
      <div class="c-top"><span class="c-num">${esc(a.num)}</span>${a.key && a.key !== a.num ? `<span class="c-key" title="Key">${esc(a.key)}</span>` : ''}<span class="c-kind">${kind}</span><span class="c-led"></span><span class="c-edit" data-edit title="Edit"><svg><use href="#i-edit"/></svg></span></div>
      <div class="c-name">${esc(annLabel(a))}</div>
      ${body}
      <div class="c-meta">${ch}${rep}${missing.has(a.id) ? '<span style="color:#f08a84">file missing</span>' : ''}<span class="len">${playing && current.phase === 'chime' ? 'chime' : playing && current.phase === 'load' ? (a.kind === 'tts' ? 'rendering…' : 'loading…') : dur ? fmt(dur) : ''}</span></div>
      <div class="c-prog"></div>
    </button>`;
  }
  function renderCards() {
    const list = show.announcements;
    $('#annEmpty').hidden = list.length > 0;
    const groups = [];
    for (const a of list) { const g = a.group || ''; let G = groups.find((x) => x.g === g); if (!G) groups.push(G = { g, items: [] }); G.items.push(a); }
    $('#cards').innerHTML = !list.length ? '' : groups.map((G, gi) => `${G.g || groups.length > 1 ? `<div class="group-h">${esc(G.g || 'Other')}</div>` : ''}<div class="grid">${G.items.map(cardHtml).join('')}${gi === groups.length - 1 ? '<button class="add-card" data-act="new-tts"><svg><use href="#i-plus"/></svg>New announcement</button>' : ''}</div>`).join('');
  }
  function renderCard(a) {
    const el = $(`.card[data-id="${a.id}"]`);
    if (!el) return;
    el.outerHTML = cardHtml(a);
  }
  function renderNow() {
    updateDuck();
    const tally = $('#tally'); const now = $('#oaNow');
    if (talking) { tally.className = 'tally live'; tally.textContent = 'ON AIR'; }
    else if (chimingTalk || current?.phase === 'chime') { tally.className = 'tally chime'; tally.textContent = 'CHIME'; }
    else if (current) { tally.className = 'tally play'; tally.textContent = current.a.kind === 'tts' ? 'SPEAKING' : 'PLAYING'; }
    else { tally.className = 'tally'; tally.textContent = micOpen ? 'MIC READY' : 'MIC OFF'; }
    if (current) { now.textContent = `${current.a.num} · ${annLabel(current.a)}`; now.className = 'oa-now'; }
    else if (talking) { now.textContent = 'God mic'; now.className = 'oa-now'; }
    else { now.textContent = 'Ready'; now.className = 'oa-now idle'; }
    if (!current) { $('#oaBar').style.width = '0'; }
    if (!talking && !current) $('#oaTime').textContent = '';
    const nx = nextScheduled();
    $('#oaNext').innerHTML = nx ? `Next <b>${fmtClock(nx.time)}</b> ${esc(annLabel(nx.a))} <span class="muted">in ${fmtIn(nx.in)}</span>` : (show.schedule.length && !show.scheduleOn ? '<span class="muted">Schedule held</span>' : '');
  }
  const fmtIn = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${pad2(Math.floor((s % 3600) / 60))}m` : `${Math.floor(s / 60)}:${pad2(Math.floor(s % 60))}`);

  // animation: meters, progress, clocks
  let micPk = -90, outPk = -90, micHold = 0, outHold = 0;
  const pct = (db) => Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
  // big horizontal meters: mic + L/R output, 2 s peak hold, dB readout (red near the top)
  const bmHold = { M: { v: -120, t: 0 }, L: { v: -120, t: 0 }, R: { v: -120, t: 0 } };
  let bmWidth = 0;
  function bigMeterFrame(levels, t) {
    const bar = $('#bmL').parentElement; const w = bar.clientWidth;
    if (w && w !== bmWidth) { bmWidth = w; $('#bigMeter').style.setProperty('--bmw', w + 'px'); }
    for (const [k, db] of levels) {
      $('#bm' + k).style.width = pct(db) + '%';
      const h = bmHold[k];
      if (db >= h.v || t - h.t > 2000) { h.v = db; h.t = t; }
      const pk = $('#bmP' + k); pk.style.left = `calc(${pct(h.v)}% - 2px)`; pk.classList.toggle('clip', h.v > -0.5);
      const o = $('#bm' + k + 'v'); const txt = k === 'M' && !engine.mic ? 'off' : h.v < -59 ? '-inf' : h.v.toFixed(1);
      if (o.textContent !== txt) o.textContent = txt;
      o.classList.toggle('hot', h.v > -3);
    }
  }
  function applyBigMeter() {
    document.body.classList.toggle('no-bigmeter', prefs.bigMeter === false);
    $('#bigMeterOn').checked = prefs.bigMeter !== false;
  }
  function frame() {
    const ml = engine.micLevel(); const ol = engine.outLevel();
    if (prefs.bigMeter !== false) { const [l, r] = engine.outLevels(); bigMeterFrame([['M', ml], ['L', l], ['R', r]], performance.now()); }
    const t = performance.now();
    if (ml > micPk || t > micHold) { micPk = ml; micHold = t + 1200; }
    if (ol > outPk || t > outHold) { outPk = ol; outHold = t + 1200; }
    $('#micM').style.height = pct(ml) + '%'; $('#outM').style.height = pct(ol) + '%';
    $('#micPk').style.bottom = pct(micPk) + '%'; $('#outPk').style.bottom = pct(outPk) + '%';
    $('#micH').style.width = pct(ml) + '%';
    if (recState) { $('#recM').style.width = pct(ml) + '%'; $('#recTime').textContent = fmtRec((Date.now() - recState.started) / 1000); }
    if (talking) $('#oaTime').textContent = fmt((Date.now() - talkT0) / 1000);
    if (current && current.phase === 'speech' && current.dur) {
      const el = Math.max(0, engine.now() - current.t0); const f = Math.min(1, el / current.dur);
      $('#oaBar').style.width = (f * 100) + '%';
      $('#oaTime').textContent = `−${fmt(current.dur - el)}${current.a.repeat > 1 ? `  ${current.rep + 1}/${current.a.repeat}` : ''}`;
      const c = $(`.card[data-id="${current.a.id}"]`);
      if (c) { c.querySelector('.c-prog').style.width = (f * 100) + '%'; const len = c.querySelector('.len'); if (len) len.textContent = `−${fmt(current.dur - el)}`; const n = Math.floor(f * 48); c.querySelectorAll('.c-wave i').forEach((i, k) => i.classList.toggle('done', k < n)); }
    }
    requestAnimationFrame(frame);
  }
  const fmtRec = (s) => `${Math.floor(s / 60)}:${pad2(Math.floor(s % 60))}.${Math.floor((s * 10) % 10)}`;
  setInterval(() => {
    const d = new Date();
    $('#clock').textContent = fmtT(d);
    tickSchedule(d);
    renderNow();
    if (view === 'sched') updateSchedTimes();
  }, 500);

  // ---------- inspector ----------
  function select(id) { selId = id; if (id) document.body.classList.remove('micedit'); renderCards(); renderInspector(); document.body.classList.toggle('editing', !!id); }
  const chimeOpts = (v, withCustom = true) => Object.entries(CHIMES).map(([k, c]) => `<option value="${k}"${k === v ? ' selected' : ''}>${esc(c.name)}</option>`).join('') + (withCustom ? `<option value="custom"${v === 'custom' ? ' selected' : ''}${prefs.chimeFile ? '' : ' disabled'}>Custom chime file</option>` : '');
  const voiceOpts = (v) => `<option value="">${isWeb ? 'Device voice' : 'System voice'}</option>` + groupVoices().map(([lang, vs]) => `<optgroup label="${esc(lang)}">${vs.map((x) => `<option value="${esc(x.id)}"${x.id === v ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</optgroup>`).join('');
  function groupVoices() {
    const want = (navigator.language || 'en').slice(0, 2);
    const g = new Map();
    voices.slice().sort((a, b) => (a.lang.startsWith(want) ? 0 : 1) - (b.lang.startsWith(want) ? 0 : 1) || a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name))
      .forEach((v) => { const k = langName(v.lang); if (!g.has(k)) g.set(k, []); g.get(k).push(v); });
    return [...g];
  }
  function langName(l) { try { return new Intl.DisplayNames([navigator.language || 'en'], { type: 'language' }).of(l) || l; } catch { return l; } }

  function renderInspector() {
    const a = byId(selId);
    $('#inspEmpty').hidden = !!a; $('#inspBody').hidden = !a;
    if (!a) { document.body.classList.remove('editing'); return; }
    const groups = [...new Set(show.announcements.map((x) => x.group).filter(Boolean))];
    const pk = peaks.get(a.id);
    let h = `<div class="insp-h"><div class="ph"><svg><use href="#${a.kind === 'tts' ? 'i-text' : 'i-wave'}"/></svg>${a.kind === 'tts' ? 'Spoken announcement' : 'Audio announcement'}</div><button class="icon-btn" data-act="close" title="Close"><svg><use href="#i-x"/></svg></button></div>
      <div class="field"><label>Number</label><input data-f="num" value="${esc(a.num)}"></div>
      <div class="field"><label>Name</label><input data-f="name" value="${esc(a.name)}" placeholder="${esc(a.kind === 'tts' ? 'e.g. 5 minute call' : a.file?.name || '')}"></div>`;
    if (a.kind === 'tts') {
      h += `<div class="field top"><label>Words</label><textarea data-f="text" spellcheck="true" placeholder="Ladies and gentlemen, …">${esc(a.text)}</textarea></div>
        <div class="field"><label>Voice</label><select data-f="voice">${voiceOpts(a.voice)}</select></div>
        <div class="field"><label>Speed</label><div class="inline"><input type="range" data-f="rate" min="0.6" max="1.5" step="0.05" value="${a.rate}"><output>${Math.round(a.rate * 100)}%</output></div></div>`;
    } else {
      h += `<div class="field"><label>File</label><div class="filebox"><span title="${esc(a.file?.path || '')}">${esc(a.file?.name || 'None')}</span><button class="btn sm" data-act="replace">Replace…</button>${!isWeb && a.file ? '<button class="btn sm" data-act="reveal">Show</button>' : ''}</div></div>
        ${pk ? `<div class="ins-wave">${pk.map((p) => `<i style="height:${Math.max(1, Math.round(p * 44))}px"></i>`).join('')}</div>` : ''}`;
    }
    h += `<div class="field"><label>Chime before</label><select data-f="chime">${chimeOpts(a.chime)}</select></div>
      <div class="field"><label>Chime after</label><select data-f="endChime">${chimeOpts(a.endChime)}</select></div>
      <div class="field"><label>Level</label><div class="inline"><input type="range" data-f="gain" min="-24" max="12" step="0.5" value="${a.gain}"><output>${dbTxt(a.gain)}</output></div></div>
      <div class="field"><label>Play</label><div class="inline"><div class="seg" data-f="repeat">${[1, 2, 3].map((n) => `<button data-v="${n}" class="${(a.repeat || 1) === n ? 'on' : ''}">${n === 1 ? 'Once' : n + '×'}</button>`).join('')}</div>${a.repeat > 1 ? `<span class="hint">gap</span><input class="num" style="width:56px" type="number" min="0" max="60" step="0.5" data-f="gap" value="${a.gap}"><span class="hint">s</span>` : ''}</div></div>
      <div class="field"><label>Key</label><div class="inline"><select data-f="key" style="width:80px"><option value="">None</option>${KEYS.map((k) => `<option${k === a.key ? ' selected' : ''}>${k}</option>`).join('')}</select><span class="hint">OSC <code>/voice/play/${esc(a.num)}</code></span></div></div>
      <div class="field"><label>Group</label><input data-f="group" list="groupList" value="${esc(a.group)}" placeholder="e.g. Front of house"><datalist id="groupList">${groups.map((g) => `<option value="${esc(g)}">`).join('')}</datalist></div>
      <div class="field"><label>Colour</label><div class="colors">${COLORS.map((c) => `<button data-c="${c}" style="--c:${c || 'transparent'}" class="${(a.color || '') === c ? 'on' : ''}"></button>`).join('')}</div></div>
      <div class="ins-acts"><button class="btn primary" data-act="play"><svg><use href="#i-play"/></svg>Play</button><button class="btn" data-act="dup">Duplicate</button>${a.kind === 'tts' && canRender() ? '<button class="btn" data-act="export" title="Save the spoken words as a WAV file">Save as WAV</button>' : ''}<span class="spacer"></span><button class="btn danger" data-act="delete">Delete</button></div>`;
    $('#inspBody').innerHTML = h;
  }
  // inspector events
  $('#inspBody').addEventListener('input', (e) => {
    const a = byId(selId); const f = e.target.dataset.f; if (!a || !f) return;
    let v = e.target.value;
    if (['rate', 'gain', 'gap'].includes(f)) v = +v;
    if (f === 'rate') e.target.nextElementSibling.textContent = Math.round(v * 100) + '%';
    if (f === 'gain') e.target.nextElementSibling.textContent = dbTxt(v);
    const heavy = ['text', 'voice', 'rate'].includes(f);
    commit(() => { a[f] = v; }, { render: false });
    if (f === 'key') for (const o of show.announcements) if (o !== a && o.key === v && v) o.key = '';
    if (heavy || f === 'file') { durations.delete(a.id); clearTimeout(renderInspector.t); renderInspector.t = setTimeout(() => preload(a), 700); }
    renderCard(a);
    if (f === 'group' || f === 'key') renderCards();
    sendRemote();
  });
  $('#inspBody').addEventListener('change', (e) => { if (e.target.dataset.f === 'group') renderCards(); });
  $('#inspBody').addEventListener('click', async (e) => {
    const a = byId(selId); if (!a) return;
    const seg = e.target.closest('.seg button');
    if (seg) { commit(() => { a.repeat = +seg.dataset.v; }); return; }
    const col = e.target.closest('.colors button');
    if (col) { commit(() => { a.color = col.dataset.c; }); return; }
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act;
    if (act === 'close') select(null);
    if (act === 'play') play(a);
    if (act === 'dup') { const c = newAnn({ ...JSON.parse(JSON.stringify(a)), id: uid(), name: a.name ? a.name + ' copy' : '', key: '' }); c.num = newAnn().num; const i = show.announcements.indexOf(a); commit(() => show.announcements.splice(i + 1, 0, c)); select(c.id); preload(c); }
    if (act === 'delete') { if (!window.confirm(`Delete “${annLabel(a)}”?`)) return; commit(() => { show.announcements = show.announcements.filter((x) => x !== a); show.schedule = show.schedule.filter((s) => s.annId !== a.id); }); select(null); }
    if (act === 'replace') { const ps = await sc.pickAudio(false); if (ps && ps[0]) { const p = ps[0]; engine.forget(bufKey(a)); commit(() => { a.file = { path: p, name: baseName(p) }; }); preload(a); } }
    if (act === 'reveal' && a.file) sc.reveal(a.file.path);
    if (act === 'export') exportSpeech(a);
  });
  const baseName = (p) => String(p).split(/[\\/]/).pop().replace(/^idb:[^/]+\//, '');
  async function exportSpeech(a) {
    try {
      const ab = await sc.ttsRender({ text: a.text, voice: voiceFor(a), rate: a.rate });
      const p = await sc.saveRecording(annLabel(a), ab);
      toast('Saved in Documents › Selene Voice › Recordings'); sc.reveal(p);
    } catch (e) { toast(e.message, true); }
  }

  // ---------- cards: click plays, pencil edits ----------
  $('#cards').addEventListener('click', (e) => {
    const add = e.target.closest('.add-card'); if (add) { newTts(); return; }
    const card = e.target.closest('.card'); if (!card) return;
    const a = byId(card.dataset.id);
    if (e.target.closest('[data-edit]')) { select(selId === a.id ? null : a.id); return; }
    if (current && current.a.id === a.id) stopAnnouncements(0.4); else play(a);
  });

  // ---------- new announcements ----------
  function newTts(text = '') {
    if (locked) return;
    const a = newAnn({ kind: 'tts', text, name: '' });
    commit(() => show.announcements.push(a));
    setView('ann'); select(a.id);
    setTimeout(() => { const t = $('#inspBody textarea'); if (t) { t.focus(); } }, 30);
    if (text) preload(a);
    return a;
  }
  async function addFiles(paths) {
    if (locked || !paths || !paths.length) return;
    const made = paths.map((p) => newAnn({ kind: 'file', file: { path: p, name: baseName(p) }, name: baseName(p).replace(/\.[^.]+$/, ''), chime: 'none' }));
    // numbers in order
    let n = parseFloat(newAnn().num); made.forEach((a) => { a.num = String(n++); });
    const used = new Set(show.announcements.map((a) => a.key)); made.forEach((a) => { a.key = KEYS.find((k) => !used.has(k)) || ''; used.add(a.key); });
    commit(() => show.announcements.push(...made));
    made.forEach(preload);
    setView('ann');
  }

  // ---------- recording ----------
  let recState = null;
  async function openRecorder() {
    if (locked) return;
    $('#recName').value = ''; $('#recTime').textContent = '0:00.0'; $('#recTime').classList.remove('on');
    $('#recGo').classList.remove('on'); $('#recGo span').textContent = 'Start recording';
    $('#recDlg').hidden = false;
    await ensureMic();
    $('#recName').focus();
  }
  $('#recGo').addEventListener('click', async () => {
    if (!recState) {
      if (!(await ensureMic())) return;
      try { recState = engine.startRecording(); } catch (e) { toast(e.message, true); return; }
      $('#recGo').classList.add('on'); $('#recGo span').textContent = 'Stop and keep'; $('#recTime').classList.add('on');
      $('#recBtn').classList.add('recording');
      return;
    }
    recState = null;
    $('#recGo').classList.remove('on'); $('#recTime').classList.remove('on'); $('#recBtn').classList.remove('recording');
    try {
      const wav = await engine.stopRecording();
      const name = $('#recName').value.trim() || `Recording ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
      const p = await sc.saveRecording(name, wav);
      const a = newAnn({ kind: 'file', name, file: { path: p, name: baseName(p), rec: true }, chime: 'two' });
      commit(() => show.announcements.push(a));
      preload(a); $('#recDlg').hidden = true; select(a.id); setView('ann');
      toast(isWeb ? 'Recording kept' : 'Recording saved in Documents › Selene Voice › Recordings');
    } catch (e) { toast(`Recording failed: ${e.message}`, true); }
  });
  function closeRecorder() { if (recState) { engine.stopRecording().catch(() => {}); recState = null; $('#recBtn').classList.remove('recording'); } }

  // ---------- show calls ----------
  const CALLS = {
    audience: [
      { m: -30, name: 'House open', text: 'Good evening, ladies and gentlemen, and welcome. The house is now open. Tonight’s performance will begin in thirty minutes.' },
      { m: -15, name: '15 minutes', text: 'Ladies and gentlemen, tonight’s performance will begin in fifteen minutes.' },
      { m: -5, name: '5 minutes', text: 'Ladies and gentlemen, tonight’s performance will begin in five minutes. Please make your way to your seats.' },
      { m: -2, name: 'Take your seats', text: 'Ladies and gentlemen, please take your seats. The performance is about to begin.' },
      { m: 0, name: 'Phones off', text: 'Ladies and gentlemen, please make sure your mobile phones are switched off. Photography and recording are not allowed during the performance. Thank you, and enjoy the show.' },
    ],
    backstage: [
      { m: -35, name: 'Half hour call', text: 'Ladies and gentlemen of the company, this is your half hour call. Thirty minutes, please. Thirty minutes.' },
      { m: -20, name: 'Quarter hour call', text: 'Ladies and gentlemen of the company, this is your quarter hour call. Fifteen minutes, please.' },
      { m: -10, name: 'Five minute call', text: 'Ladies and gentlemen of the company, this is your five minute call. Five minutes, please.' },
      { m: -5, name: 'Beginners', text: 'Ladies and gentlemen, this is your beginners call. Beginners to the stage for the top of the show, please.' },
    ],
  };
  function openCalls() {
    if (locked) return;
    const d = new Date(Date.now() + 60 * 60000); d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15);
    $('#callsStart').value = `${pad2(d.getHours() % 24)}:${pad2(d.getMinutes() % 60)}`;
    $('#callsVoice').innerHTML = voiceOpts(prefs.sayVoice);
    $('#callsChime').innerHTML = chimeOpts('two');
    renderCallsPick(); $('#callsDlg').hidden = false;
  }
  function addMin(hhmm, m) { const [h, mm] = hhmm.split(':').map(Number); const t = (((h * 60 + mm + m) % 1440) + 1440) % 1440; return `${pad2(Math.floor(t / 60))}:${pad2(t % 60)}`; }
  function renderCallsPick() {
    const st = $('#callsStart').value || '19:30';
    $('#callsPick').innerHTML = CALLS[$('#callsFor').value].map((c, i) => `<label><input type="checkbox" data-i="${i}" checked><b>${fmtClock(addMin(st, c.m))}</b><span>${esc(c.name)}<small>“${esc(c.text)}”</small></span></label>`).join('');
  }
  $('#callsStart').addEventListener('input', renderCallsPick);
  $('#callsFor').addEventListener('change', renderCallsPick);
  $('#callsMake').addEventListener('click', () => {
    const st = $('#callsStart').value; if (!st) return;
    const who = $('#callsFor').value; const voice = $('#callsVoice').value; const chime = $('#callsChime').value;
    const picked = $$('#callsPick input:checked').map((i) => CALLS[who][+i.dataset.i]);
    if (!picked.length) return;
    const group = who === 'audience' ? 'Front of house' : 'Backstage calls';
    const made = [];
    commit(() => {
      for (const c of picked) {
        const a = newAnn({ kind: 'tts', name: c.name, text: c.text, voice, chime, group, color: who === 'audience' ? '#5b8def' : '#9b7bff' });
        show.announcements.push(a); made.push(a);
        show.schedule.push({ id: uid(), time: addMin(st, c.m), annId: a.id, days: [], on: true, firedOn: '' });
      }
      show.schedule.sort((x, y) => x.time.localeCompare(y.time));
    });
    made.forEach(preload);
    $('#callsDlg').hidden = true;
    toast(`${made.length} calls made and scheduled`);
  });

  // ---------- schedule ----------
  const DAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const secsOf = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 3600 + m * 60; };
  const nowSecs = (d = new Date()) => d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
  const runsToday = (s, d = new Date()) => !s.days || !s.days.length || s.days.includes(d.getDay());
  function nextScheduled() {
    if (!show.scheduleOn) return null;
    const d = new Date(); const n = nowSecs(d); const tk = todayKey(d);
    let best = null;
    for (const s of show.schedule) {
      if (!s.on || !runsToday(s, d) || s.firedOn === tk) continue;
      const a = byId(s.annId); if (!a) continue;
      const diff = secsOf(s.time) - n;
      if (diff >= -59 && (!best || diff < best.in)) best = { ...s, a, in: Math.max(0, diff) };
    }
    return best;
  }
  function tickSchedule(d) {
    if (!show.scheduleOn) return;
    const n = nowSecs(d); const tk = todayKey(d);
    for (const s of show.schedule) {
      if (!s.on || s.firedOn === tk || !runsToday(s, d)) continue;
      const diff = n - secsOf(s.time);
      if (diff >= 0 && diff < 60) {
        s.firedOn = tk; setDirty(true);
        const a = byId(s.annId);
        if (a) { if (talking) { toast(`Held “${annLabel(a)}” until the mic closes`); waitMic(a); } else play(a, 'Schedule'); }
        if (view === 'sched') renderSched();
      }
    }
  }
  async function waitMic(a) { while (talking || chimingTalk) await sleep(300); play(a, 'Schedule'); }
  function renderSched() {
    $('#schedCount').textContent = show.schedule.length ? show.schedule.length : '';
    $('#schedOn').checked = show.scheduleOn !== false;
    if (view !== 'sched') return;
    const el = $('#schedList');
    if (!show.schedule.length) { el.innerHTML = '<div class="s-empty">Nothing on the schedule. Add a time, or use Show calls to make the usual calls.</div>'; return; }
    const opts = (id) => show.announcements.map((a) => `<option value="${a.id}"${a.id === id ? ' selected' : ''}>${esc(a.num)} · ${esc(annLabel(a))}</option>`).join('');
    el.innerHTML = show.schedule.map((s) => `<div class="srow" data-id="${s.id}">
      <label class="switch s-on"><input type="checkbox" data-s="on"${s.on ? ' checked' : ''}><i></i></label>
      <input type="time" data-s="time" value="${s.time}">
      <div class="s-what"><select data-s="annId">${opts(s.annId)}</select></div>
      <div class="s-days">${DAYS.map((d, i) => `<button data-day="${i}" class="${!s.days || !s.days.length || s.days.includes(i) ? 'on' : ''}" title="${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][i]}">${d}</button>`).join('')}</div>
      <span class="s-in"></span>
      <button class="s-del" title="Remove"><svg><use href="#i-x"/></svg></button></div>`).join('');
    updateSchedTimes();
  }
  function updateSchedTimes() {
    const d = new Date(); const n = nowSecs(d); const tk = todayKey(d); const nx = nextScheduled();
    $$('#schedList .srow').forEach((r) => {
      const s = show.schedule.find((x) => x.id === r.dataset.id); if (!s) return;
      const diff = secsOf(s.time) - n;
      const done = s.firedOn === tk; const today = runsToday(s, d);
      r.classList.toggle('past', done || (diff < -59 && today) || !s.on);
      r.classList.toggle('next', !!nx && nx.id === s.id);
      r.querySelector('.s-in').textContent = !s.on ? 'off' : !today ? 'not today' : done ? 'done' : diff < -59 ? 'missed' : `in ${fmtIn(Math.max(0, diff))}`;
    });
  }
  $('#schedList').addEventListener('input', (e) => {
    const r = e.target.closest('.srow'); const k = e.target.dataset.s; if (!r || !k) return;
    const s = show.schedule.find((x) => x.id === r.dataset.id);
    commit(() => { s[k] = k === 'on' ? e.target.checked : e.target.value; if (k === 'time') s.firedOn = ''; }, { render: false });
    updateSchedTimes(); renderNow();
  });
  $('#schedList').addEventListener('change', (e) => { if (e.target.dataset.s === 'time') { show.schedule.sort((x, y) => x.time.localeCompare(y.time)); renderSched(); } });
  $('#schedList').addEventListener('click', (e) => {
    const r = e.target.closest('.srow'); if (!r) return;
    const s = show.schedule.find((x) => x.id === r.dataset.id);
    const day = e.target.closest('[data-day]');
    if (day) { commit(() => { let ds = s.days && s.days.length ? s.days.slice() : [0, 1, 2, 3, 4, 5, 6]; const i = +day.dataset.day; ds = ds.includes(i) ? ds.filter((x) => x !== i) : [...ds, i].sort(); s.days = ds.length === 7 ? [] : ds; }, { render: false }); renderSched(); return; }
    if (e.target.closest('.s-del')) { commit(() => { show.schedule = show.schedule.filter((x) => x !== s); }); }
  });
  $('#schedAdd').addEventListener('click', () => {
    if (!show.announcements.length) { toast('Make an announcement first', true); return; }
    const d = new Date(Date.now() + 10 * 60000);
    commit(() => { show.schedule.push({ id: uid(), time: `${pad2(d.getHours())}:${pad2(d.getMinutes())}`, annId: show.announcements[0].id, days: [], on: true, firedOn: '' }); show.schedule.sort((x, y) => x.time.localeCompare(y.time)); });
  });
  $('#schedOn').addEventListener('change', (e) => { commit(() => { show.scheduleOn = e.target.checked; }); });

  // ---------- views ----------
  function setView(v) {
    view = v;
    $$('.tab').forEach((t) => t.classList.toggle('on', t.dataset.view === v));
    $('#annView').hidden = v !== 'ann'; $('#schedView').hidden = v !== 'sched'; $('#logView').hidden = v !== 'log';
    if (v === 'sched') renderSched();
    if (v === 'log') renderLog();
  }
  $$('.tab').forEach((t) => t.addEventListener('click', () => setView(t.dataset.view)));

  // ---------- top bar & say bar ----------
  const talkBtn = $('#talkBtn');
  talkBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault(); talkBtn.setPointerCapture?.(e.pointerId);
    if (prefs.talkMode === 'toggle' || latched) { setLatch(!(talking || latched), 'Button'); return; }
    talkOn('Button');
  });
  const release = () => { if (prefs.talkMode === 'hold' && !latched) talkOff('Button'); };
  talkBtn.addEventListener('pointerup', release); talkBtn.addEventListener('pointercancel', release); talkBtn.addEventListener('lostpointercapture', release);
  talkBtn.addEventListener('contextmenu', (e) => e.preventDefault());
  $('#latchBtn').addEventListener('click', () => setLatch(!latched, 'Button'));
  $('#chimeBtn').addEventListener('click', () => command(['chime'], [], 'Button'));
  $('#stopAllBtn').addEventListener('click', () => stopAll());
  $('#mStopAll').addEventListener('click', () => stopAll());
  $('#lockBtn').addEventListener('click', () => setLock(!locked));
  // phones / iPad portrait: the mic panel opens as a sheet from the meters
  const openMicSheet = () => { if (window.innerWidth < 1100) { select(null); document.body.classList.toggle('micedit'); } };
  $('#meters').addEventListener('click', openMicSheet); $('#bigMeter').addEventListener('click', openMicSheet);
  $('#setMic').addEventListener('click', () => { $('#settings').hidden = true; select(null); document.body.classList.add('micedit'); });
  $('#micClose').addEventListener('click', () => document.body.classList.remove('micedit'));
  $('#settingsBtn').addEventListener('click', openSettings);
  $('#showName').addEventListener('change', () => commit(() => { show.name = $('#showName').value.trim() || 'Untitled show'; }, { render: false }));
  $('#sayText').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); say($('#sayText').value); } if (e.key === 'Escape') e.target.blur(); });
  $('#sayBtn').addEventListener('click', () => say($('#sayText').value));
  $('#saySave').addEventListener('click', () => { const t = $('#sayText').value.trim(); if (!t) return; const a = newTts(t); a.voice = prefs.sayVoice; a.chime = prefs.sayChime; $('#sayText').value = ''; renderInspector(); });
  $('#sayVoice').addEventListener('change', (e) => { prefs.sayVoice = e.target.value; savePrefs(); });
  $('#sayChime').addEventListener('change', (e) => { prefs.sayChime = e.target.value; savePrefs(); });
  $('#masterVol').addEventListener('input', (e) => { prefs.master = +e.target.value; engine.setMaster(prefs.master); $('#masterOut').textContent = dbTxt(prefs.master); savePrefs(); });

  // mic panel
  $('#micSel').addEventListener('change', async (e) => { prefs.micId = e.target.value; savePrefs(); engine.closeMic(); micOpen = false; await ensureMic(); renderNow(); });
  $('#micGain').addEventListener('input', (e) => { prefs.micGain = +e.target.value; engine.setMicOpts({ gainDb: prefs.micGain }); $('#micGainOut').textContent = dbTxt(prefs.micGain); savePrefs(); });
  [['hpfBtn', 'hpf'], ['presBtn', 'presence'], ['compBtn', 'comp']].forEach(([id, k]) => $('#' + id).addEventListener('click', () => { prefs[k] = !prefs[k]; engine.setMicOpts({ [k]: prefs[k] }); applyPrefsUi(); savePrefs(); }));
  $('#talkChime').addEventListener('change', (e) => { prefs.talkChime = e.target.value; savePrefs(); });
  $('#duckDb').addEventListener('input', (e) => { prefs.duckDb = +e.target.value; engine.duckDb = prefs.duckDb; $('#duckOut').textContent = `−${prefs.duckDb} dB`; savePrefs(); });

  // tools
  function tool(act) {
    if (act === 'new-tts') newTts();
    if (act === 'record') openRecorder();
    if (act === 'add-files') sc.pickAudio(true).then(addFiles);
    if (act === 'calls') openCalls();
  }
  document.addEventListener('click', (e) => { const b = e.target.closest('#tools [data-act], .empty [data-act]'); if (b) tool(b.dataset.act); });

  // dialogs close
  $$('.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-close]')) { m.hidden = true; if (m.id === 'recDlg') closeRecorder(); } }));

  function setLock(on) { locked = on; document.body.classList.toggle('locked', on); $('#lockBtn').classList.toggle('on', on); if (on) select(null); toast(on ? 'Show mode: editing locked' : 'Editing unlocked'); }

  // drag and drop audio files
  document.addEventListener('dragover', (e) => { e.preventDefault(); });
  document.addEventListener('drop', (e) => {
    e.preventDefault(); if (locked) return;
    const files = [...(e.dataTransfer?.files || [])].filter((f) => /^audio\//.test(f.type) || /\.(wav|aiff?|mp3|m4a|aac|flac|ogg|opus|caf)$/i.test(f.name));
    if (files.length) addFiles(files.map((f) => sc.pathForFile(f)).filter(Boolean));
  });

  // ---------- keyboard ----------
  const typing = (e) => e.target.closest('input, textarea, select, [contenteditable]');
  let spaceDown = false;
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !typing(e)) { const m = $$('.modal').find((x) => !x.hidden); if (m) { m.hidden = true; if (m.id === 'recDlg') closeRecorder(); return; } stopAll(); return; }
    if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) {
      if ((e.metaKey || e.ctrlKey) && !typing(e)) {
        const k = e.key.toLowerCase();
        if (k === 'z' && !e.shiftKey) { e.preventDefault(); doUndo(); } else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); doRedo(); }
      }
      return;
    }
    if (e.code === 'Space') { e.preventDefault(); if (e.repeat || spaceDown) return; spaceDown = true; if (prefs.talkMode === 'toggle' || latched) setLatch(!(talking || latched), 'Key'); else talkOn('Key'); return; }
    const k = e.key.length === 1 ? e.key.toUpperCase() : '';
    const a = k && show.announcements.find((x) => x.key === k);
    if (a && !e.repeat) { e.preventDefault(); if (current && current.a.id === a.id) stopAnnouncements(0.4); else play(a, 'Key'); }
  });
  document.addEventListener('keyup', (e) => { if (e.code === 'Space' && spaceDown) { spaceDown = false; if (prefs.talkMode === 'hold' && !latched) talkOff('Key'); } });
  window.addEventListener('blur', () => { if (spaceDown) { spaceDown = false; if (prefs.talkMode === 'hold' && !latched) talkOff('Key'); } });

  // ---------- menu ----------
  sc.on('menu', async (cmd, arg) => {
    switch (cmd) {
      case 'new': if (await confirmLoseChanges()) { loadShow(newShow(), null); prefs.lastShow = ''; savePrefs(); } break;
      case 'open': if (await confirmLoseChanges()) sc.openShowDialog(); break;
      case 'open-path': if (await confirmLoseChanges()) sc.openShowPath(arg); break;
      case 'save': save(); break;
      case 'save-as': save(true); break;
      case 'collect': { const r = await sc.collect({ show }); if (r) { loadShow(r.show, r.path); toast(`Copied ${r.count} files with the show`); } break; }
      case 'export': sc.exportShow && sc.exportShow(show); break;
      case 'import': sc.importShow && sc.importShow(); break;
      case 'add-files': sc.pickAudio(true).then(addFiles); break;
      case 'export-log': exportLog(); break;
      case 'undo': doUndo(); break;
      case 'redo': doRedo(); break;
      case 'new-tts': newTts(); break;
      case 'record': openRecorder(); break;
      case 'calls': openCalls(); break;
      case 'latch': setLatch(!latched, 'Key'); break;
      case 'chime': command(['chime'], [], 'Key'); break;
      case 'stop-all': stopAll(); break;
      case 'toggle-lock': setLock(!locked); break;
      case 'settings': openSettings(); break;
      case 'view-ann': setView('ann'); break;
      case 'view-sched': setView('sched'); break;
      case 'view-log': setView('log'); break;
      case 'mic': select(null); document.body.classList.add('micedit'); break;
      default: break;
    }
  });
  sc.on('show:opened', ({ path, show: s }) => { loadShow(s, path); prefs.lastShow = path; savePrefs(); });
  sc.on('app:close-request', async () => { if (talking) talkOff(); if (duckState) sendDuck(false); if (await confirmLoseChanges()) sc.confirmClose(); });
  $('#menuBtn').addEventListener('click', (e) => {
    const items = [['New spoken announcement', 'new-tts'], ['Record an announcement', 'record'], ['Import audio files…', 'add-files'], ['Make show calls…', 'calls'], ['Microphone…', 'mic'], null, ['New show', 'new'], ['Open show…', 'open'], ['Save as…', 'save-as'], ['Export show (with sounds)…', 'export'], ['Import show…', 'import'], null, ['Show mode (lock)', 'toggle-lock'], ['Settings', 'settings']];
    let m = $('#menuPop'); if (m) { m.remove(); return; }
    m = document.createElement('div'); m.id = 'menuPop'; m.className = 'menu-pop';
    m.innerHTML = items.map((i) => (i ? `<button data-m="${i[1]}">${i[0]}</button>` : '<hr>')).join('');
    const r = e.currentTarget.getBoundingClientRect(); m.style.left = r.left + 'px'; m.style.top = (r.bottom + 6) + 'px';
    document.body.appendChild(m);
    const off = (ev) => { if (!m.contains(ev.target)) { m.remove(); document.removeEventListener('pointerdown', off, true); } };
    setTimeout(() => document.addEventListener('pointerdown', off, true));
    m.addEventListener('click', (ev) => { const b = ev.target.closest('[data-m]'); if (!b) return; m.remove(); sc.menu(b.dataset.m); });
  });

  // ---------- settings ----------
  async function fillDevices() {
    try {
      const ds = await navigator.mediaDevices.enumerateDevices();
      const ins = ds.filter((d) => d.kind === 'audioinput'); const outs = ds.filter((d) => d.kind === 'audiooutput');
      $('#micSel').innerHTML = `<option value="">Default input</option>` + ins.filter((d) => d.deviceId && d.deviceId !== 'default').map((d, i) => `<option value="${esc(d.deviceId)}"${d.deviceId === prefs.micId ? ' selected' : ''}>${esc(shortName(d.label) || `Input ${i + 1}`)}</option>`).join('');
      $('#outSel').innerHTML = `<option value="">Default output</option>` + outs.filter((d) => d.deviceId && d.deviceId !== 'default').map((d, i) => `<option value="${esc(d.deviceId)}"${d.deviceId === prefs.outputId ? ' selected' : ''}>${esc(shortName(d.label) || `Output ${i + 1}`)}</option>`).join('');
      $('#outSel').disabled = typeof engine.ctx.setSinkId !== 'function';
    } catch {}
  }
  if (navigator.mediaDevices?.addEventListener) navigator.mediaDevices.addEventListener('devicechange', fillDevices);
  async function openSettings() {
    fillDevices();
    $('#settings').hidden = false;
    renderOscOut();
    if (!isWeb) refreshRemote();
    const info = await sc.info();
    $('#about').innerHTML = `Selene Voice ${esc(info.version)} · Gotham Media House · Speech uses ${isWeb || !['darwin', 'win32'].includes(info.platform) ? 'this device’s voices' : info.platform === 'darwin' ? 'the voices in macOS (add more in System Settings › Accessibility › Spoken Content)' : 'the voices in Windows (Settings › Time & language › Speech)'}.`;
  }
  $('#outSel').addEventListener('change', async (e) => { prefs.outputId = e.target.value; savePrefs(); if (!(await engine.setOutput(prefs.outputId))) toast('Could not switch to that output', true); });
  $('#annLevel').addEventListener('input', (e) => { prefs.annLevel = +e.target.value; engine.setAnnLevel(prefs.annLevel); $('#annLevelOut').textContent = dbTxt(prefs.annLevel); savePrefs(); });
  $('#chimeLevel').addEventListener('input', (e) => { prefs.chimeLevel = +e.target.value; engine.setChimeLevel(prefs.chimeLevel); $('#chimeLevelOut').textContent = dbTxt(prefs.chimeLevel); savePrefs(); });
  $('#talkMode').addEventListener('change', (e) => { prefs.talkMode = e.target.value; savePrefs(); renderTalk(); });
  $('#interrupt').addEventListener('change', (e) => { prefs.interrupt = e.target.value; savePrefs(); });
  $('#chimeFilePick').addEventListener('click', async () => { const p = (await sc.pickAudio(false))[0]; if (!p) return; prefs.chimeFile = p; savePrefs(); await loadChimeFile(); applyPrefsUi(); });
  $('#chimeFileClear').addEventListener('click', () => { prefs.chimeFile = ''; engine.chimeFile = null; savePrefs(); applyPrefsUi(); });
  async function loadChimeFile() {
    if (!prefs.chimeFile) { engine.chimeFile = null; return; }
    try { engine.chimeFile = await engine.decode('chime:' + prefs.chimeFile, () => sc.readFile(prefs.chimeFile)); } catch { engine.chimeFile = null; }
  }
  // OSC in
  const oscApply = async () => { prefs.osc = { on: $('#oscOn').checked, port: +$('#oscPort').value || 53300 }; savePrefs(); const r = await sc.oscListen(prefs.osc); $('#oscState').textContent = r.listening ? `Listening on ${r.port}` : r.error || 'Off'; };
  $('#bigMeterOn').addEventListener('change', (e) => { prefs.bigMeter = e.target.checked; savePrefs(); applyBigMeter(); });
  $('#duckPlay').addEventListener('change', (e) => { if (!e.target.checked && duckState) sendDuck(false); prefs.duckPlay = e.target.checked; savePrefs(); if (prefs.duckPlay && duckState) sendDuck(true); });
  $('#duckPlayHost').addEventListener('change', (e) => { if (duckState) sendDuck(false); prefs.duckPlayHost = e.target.value.trim() || '127.0.0.1'; savePrefs(); if (duckState) sendDuck(true); });
  $('#oscOn').addEventListener('change', oscApply); $('#oscPort').addEventListener('change', oscApply);
  // OSC out
  const WHEN = [['talk-on', 'Mic opens'], ['talk-off', 'Mic closes'], ['announce-start', 'Announcement starts'], ['announce-end', 'Announcement ends']];
  function renderOscOut() {
    $('#oscOutList').innerHTML = (prefs.oscOut || []).map((o, i) => `<div class="orow" data-i="${i}">
      <select data-o="when">${WHEN.map(([k, n]) => `<option value="${k}"${o.when === k ? ' selected' : ''}>${n}</option>`).join('')}</select>
      <input data-o="host" value="${esc(o.host)}" placeholder="127.0.0.1"><input data-o="port" value="${esc(o.port)}" placeholder="53100">
      <input data-o="address" value="${esc(o.address)}" placeholder="/address"><input data-o="arg" value="${esc(o.arg ?? '')}" placeholder="value">
      <button data-del title="Remove"><svg><use href="#i-x"/></svg></button></div>`).join('') || '<div class="hint">No messages. Example: when the mic opens, send <code>/pause</code> to Selene Cue on 127.0.0.1 port 53100.</div>';
  }
  $('#oscOutAdd').addEventListener('click', () => { prefs.oscOut = [...(prefs.oscOut || []), { when: 'talk-on', host: '127.0.0.1', port: 53100, address: '', arg: '' }]; savePrefs(); renderOscOut(); });
  $('#oscOutList').addEventListener('input', (e) => { const r = e.target.closest('.orow'); if (!r) return; prefs.oscOut[+r.dataset.i][e.target.dataset.o] = e.target.value; savePrefs(); });
  $('#oscOutList').addEventListener('click', (e) => { const r = e.target.closest('.orow'); if (r && e.target.closest('[data-del]')) { prefs.oscOut.splice(+r.dataset.i, 1); savePrefs(); renderOscOut(); } });
  // remote
  async function refreshRemote(info) {
    info = info || await sc.remoteInfo();
    $('#remoteOn').checked = info.on;
    $('#remoteState').textContent = info.error || (info.on ? `On · ${info.clients} connected` : 'Off');
    $('#remoteBox').hidden = !info.on;
    if (info.on) { $('#remotePin').textContent = info.pin; $('#remoteUrls').innerHTML = info.urls.map((u) => `<div>${esc(u)}</div>`).join(''); $('#remoteQr').src = await sc.remoteQr(info.urls[0] || ''); }
  }
  async function remoteApply() {
    prefs.remote = { on: $('#remoteOn').checked, port: +$('#remotePort').value || 53310, pin: prefs.remote?.pin || String(1000 + Math.floor(Math.random() * 9000)) };
    savePrefs();
    const info = prefs.remote.on ? await sc.remoteStart(prefs.remote) : await sc.remoteStop();
    refreshRemote(info); sendRemote();
  }
  $('#remoteOn').addEventListener('change', remoteApply); $('#remotePort').addEventListener('change', remoteApply);
  sc.on('remote:clients', () => { if (!$('#settings').hidden) refreshRemote(); sendRemote(); });
  function sendRemote() {
    if (isWeb || !sc.remoteState) return;
    clearTimeout(sendRemote.t);
    sendRemote.t = setTimeout(() => {
      const nx = nextScheduled();
      sc.remoteState({ name: show.name, talking, latched, playing: current ? { num: current.a.num, name: annLabel(current.a) } : null,
        anns: show.announcements.map((a) => ({ num: a.num, name: annLabel(a), kind: a.kind, color: a.color, group: a.group })), next: nx ? { time: fmtClock(nx.time), name: annLabel(nx.a) } : null });
    }, 60);
  }

  // ---------- prefs ----------
  function savePrefs() { clearTimeout(savePrefs.t); savePrefs.t = setTimeout(() => sc.setPrefs(prefs), 200); }
  function applyPrefsUi() {
    $('#masterVol').value = prefs.master; $('#masterOut').textContent = dbTxt(prefs.master);
    $('#micGain').value = prefs.micGain; $('#micGainOut').textContent = dbTxt(prefs.micGain);
    $('#hpfBtn').classList.toggle('on', !!prefs.hpf); $('#presBtn').classList.toggle('on', !!prefs.presence); $('#compBtn').classList.toggle('on', !!prefs.comp);
    $('#talkChime').innerHTML = chimeOpts(prefs.talkChime);
    $('#sayChime').innerHTML = chimeOpts(prefs.sayChime);
    $('#sayVoice').innerHTML = voiceOpts(prefs.sayVoice);
    $('#duckDb').value = prefs.duckDb; $('#duckOut').textContent = `−${prefs.duckDb} dB`;
    $('#annLevel').value = prefs.annLevel; $('#annLevelOut').textContent = dbTxt(prefs.annLevel);
    $('#chimeLevel').value = prefs.chimeLevel; $('#chimeLevelOut').textContent = dbTxt(prefs.chimeLevel);
    $('#talkMode').value = prefs.talkMode; $('#interrupt').value = prefs.interrupt;
    $('#chimeFileName').textContent = prefs.chimeFile ? baseName(prefs.chimeFile) : 'None (built-in chimes)';
    applyBigMeter();
    $('#duckPlay').checked = prefs.duckPlay !== false; $('#duckPlayHost').value = prefs.duckPlayHost || '127.0.0.1';
    $('#oscOn').checked = !!prefs.osc?.on; $('#oscPort').value = prefs.osc?.port || 53300;
    $('#remoteOn').checked = !!prefs.remote?.on; $('#remotePort').value = prefs.remote?.port || 53310;
  }

  // ---------- toast ----------
  function toast(msg, bad) {
    const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (bad ? ' bad' : ''); t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, bad ? 4500 : 2200);
  }

  // ---------- start ----------
  (async function start() {
    const info = await sc.info();
    if (info.platform === 'darwin') document.body.classList.add('mac');
    if (isWeb) { document.body.classList.add('web'); $('#webAudioHint').hidden = false; }
    prefs = Object.assign(prefs, await sc.getPrefs());
    engine.setMaster(prefs.master); engine.setAnnLevel(prefs.annLevel); engine.setChimeLevel(prefs.chimeLevel);
    engine.duckDb = prefs.duckDb; applyBigMeter();
    engine.setMicOpts({ gainDb: prefs.micGain, hpf: prefs.hpf, presence: prefs.presence, comp: prefs.comp });
    if (prefs.outputId) engine.setOutput(prefs.outputId);
    voices = isWeb ? webVoices() : await sc.ttsVoices().catch(() => []);
    if (isWeb && 'speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => { voices = webVoices(); applyPrefsUi(); };
    applyPrefsUi();
    loadChimeFile();
    fillDevices();
    renderAll();
    requestAnimationFrame(frame);
    if (!isWeb) {
      if (prefs.osc?.on) sc.oscListen(prefs.osc).then((r) => { $('#oscState').textContent = r.listening ? `Listening on ${r.port}` : r.error || 'Off'; if (!r.listening) toast(`OSC: ${r.error}`, true); });
      if (prefs.remote?.on) sc.remoteStart(prefs.remote).then(() => sendRemote());
      if (prefs.lastShow) sc.openShowPath(prefs.lastShow);
      // ask for the mic now (and open it) so the first TALK of the show is instant
      ensureMic().then(renderNow);
    } else {
      // browsers only allow the mic and sound after a tap
      const first = () => { engine.resume(); window.removeEventListener('pointerdown', first, true); };
      window.addEventListener('pointerdown', first, true);
    }
  })();

  // for tests
  window.__voice = { get show() { return show; }, play, say, talkOn, talkOff, stopAll, command, loadShow, engine, get current() { return current; }, get talking() { return talking; } };
})();
