// Selene Play audio engine.
// Two decks (A and B) so one song can crossfade into the next. Songs stream from disk through an <audio> element,
// so a long playlist (or a one-hour mix) never has to sit in memory.
//   deck: <audio> -> trim (even-out gain) -> fader (fades) -> music bus -> duck (mic ducking) -> master -> output
/* global window */
(function () {
  const dbToGain = (db) => (db <= -80 ? 0 : Math.pow(10, db / 20));
  const gainToDb = (g) => (g <= 0.0001 ? -Infinity : 20 * Math.log10(g));

  // equal-power curve: two songs crossing keep the same loudness through the middle
  function curve(from, to, kind, n = 128) {
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      let k;
      if (kind === 'in') k = Math.sin((t * Math.PI) / 2);
      else if (kind === 'out') k = 1 - Math.cos((t * Math.PI) / 2);
      else k = (1 - Math.cos(Math.PI * t)) / 2; // smooth S
      a[i] = from + (to - from) * k;
    }
    return a;
  }

  class Deck {
    constructor(p, name) {
      this.p = p; this.name = name;
      const a = new window.Audio();
      a.preload = 'auto';
      a.setAttribute('playsinline', '');
      this.audio = a;
      this.src = p.ctx.createMediaElementSource(a);
      this.trim = p.ctx.createGain();
      this.fader = p.ctx.createGain();
      this.fader.gain.value = 0;
      this.src.connect(this.trim); this.trim.connect(this.fader); this.fader.connect(p.bus);
      this.track = null; this.url = null; this.fading = null; this.token = 0;
      a.addEventListener('ended', () => { if (this.onEnded) this.onEnded(this); });
      a.addEventListener('error', () => { if (this.onError && this.track) this.onError(this, a.error); });
    }
    get playing() { return !this.audio.paused && !this.audio.ended; }
    get time() { return this.audio.currentTime || 0; }

    // load a song and seek to its start; resolves when it can play
    load(url, startAt = 0) {
      const a = this.audio; const tok = ++this.token;
      return new Promise((res, rej) => {
        const done = (ok, err) => { a.removeEventListener('canplay', onOk); a.removeEventListener('error', onErr); if (tok !== this.token) return rej(new Error('replaced')); ok ? res() : rej(err); };
        const onOk = () => { if (startAt > 0 && Math.abs(a.currentTime - startAt) > 0.25) { try { a.currentTime = startAt; } catch {} } done(true); };
        const onErr = () => done(false, a.error || new Error('Could not play this file'));
        a.addEventListener('canplay', onOk); a.addEventListener('error', onErr);
        this.url = url;
        a.src = url;
        a.load();
        if (startAt > 0) {
          const seek = () => { a.removeEventListener('loadedmetadata', seek); try { a.currentTime = startAt; } catch {} };
          a.addEventListener('loadedmetadata', seek);
        }
      });
    }

    setTrim(db) { this.trim.gain.setTargetAtTime(dbToGain(db), this.p.ctx.currentTime, 0.05); }

    // fade the deck's fader to `to` (0..1) over `dur` seconds
    fade(to, dur, kind) {
      const g = this.fader.gain; const now = this.p.ctx.currentTime;
      const from = g.value;
      g.cancelScheduledValues(now);
      g.setValueAtTime(from, now);
      if (dur <= 0.02) g.linearRampToValueAtTime(to, now + 0.02);
      else g.setValueCurveAtTime(curve(from, to, kind || (to > from ? 'in' : 'out')), now + 0.005, dur);
      const id = {}; this.fading = id;
      this.fadeEnd = now + Math.max(0.02, dur);
      this.fadeTarget = to;
      return new Promise((res) => setTimeout(() => { if (this.fading === id) this.fading = null; res(this.fading === null || this.fading === id); }, Math.max(25, dur * 1000 + 30)));
    }
    level() { return this.fader.gain.value; }

    async start(fadeIn) {
      await this.p.resume();
      this.fader.gain.cancelScheduledValues(0);
      this.fader.gain.value = 0;
      const pr = this.audio.play();
      if (pr && pr.catch) await pr.catch((e) => { throw e; });
      if (fadeIn > 0.05) this.fade(1, fadeIn, 'in'); else this.fade(1, 0.02);
    }
    stopNow() {
      this.fading = null;
      const g = this.fader.gain; g.cancelScheduledValues(0); g.value = 0;
      try { this.audio.pause(); } catch {}
    }
    unload() {
      this.stopNow(); this.track = null; ++this.token;
      try { this.audio.removeAttribute('src'); this.audio.load(); } catch {}
      if (this.url && this.url.startsWith('blob:')) { try { window.URL.revokeObjectURL(this.url); } catch {} }
      this.url = null;
    }
  }

  class Player {
    constructor() {
      const C = window.AudioContext || window.webkitAudioContext;
      this.ctx = new C({ latencyHint: 'playback' });
      this.bus = this.ctx.createGain();
      this.duck = this.ctx.createGain();
      this.master = this.ctx.createGain();
      this.bus.connect(this.duck); this.duck.connect(this.master); this.master.connect(this.ctx.destination);
      const split = this.ctx.createChannelSplitter(2);
      this.master.connect(split);
      this.meters = [0, 1].map((ch) => { const an = this.ctx.createAnalyser(); an.fftSize = 1024; split.connect(an, ch); return an; });
      this.mbuf = new Float32Array(1024);
      this.decks = [new Deck(this, 'A'), new Deck(this, 'B')];
      this.ducked = false;
      this.mic = null;
    }
    resume() { return this.ctx.state !== 'running' ? this.ctx.resume() : Promise.resolve(); }
    async setOutput(id) {
      if (typeof this.ctx.setSinkId !== 'function') return false;
      try { await this.ctx.setSinkId(id || ''); return true; } catch (e) { console.warn('setSinkId', e); return false; }
    }
    setMaster(db) { this.master.gain.setTargetAtTime(dbToGain(db), this.ctx.currentTime, 0.03); }
    meterLevels() {
      return this.meters.map((an) => { an.getFloatTimeDomainData(this.mbuf); let pk = 0; for (let i = 0; i < this.mbuf.length; i++) { const v = Math.abs(this.mbuf[i]); if (v > pk) pk = v; } return pk; });
    }

    // ---- ducking ----
    setDuck(on, depthDb, time) {
      if (on === this.ducked && this.duckDepth === depthDb) return;
      this.ducked = on; this.duckDepth = depthDb;
      const g = this.duck.gain; const now = this.ctx.currentTime;
      g.cancelScheduledValues(now); g.setValueAtTime(g.value, now);
      g.setTargetAtTime(on ? dbToGain(depthDb) : 1, now, Math.max(0.01, time / 3));
    }
    async openMic(deviceId) {
      this.closeMic();
      const stream = await window.navigator.mediaDevices.getUserMedia({ audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false,
      } });
      const src = this.ctx.createMediaStreamSource(stream);
      const an = this.ctx.createAnalyser(); an.fftSize = 2048;
      src.connect(an); // analysis only: the mic is never sent to the output
      this.mic = { stream, src, an, buf: new Float32Array(2048) };
      return stream.getAudioTracks()[0]?.label || 'Microphone';
    }
    closeMic() {
      if (!this.mic) return;
      try { this.mic.src.disconnect(); } catch {}
      this.mic.stream.getTracks().forEach((t) => t.stop());
      this.mic = null;
    }
    micLevelDb() {
      if (!this.mic) return -Infinity;
      const b = this.mic.buf; this.mic.an.getFloatTimeDomainData(b);
      let s = 0; for (let i = 0; i < b.length; i++) s += b[i] * b[i];
      return gainToDb(Math.sqrt(s / b.length));
    }

    // ---- analysis: tags, loudness, silence at the ends, waveform ----
    async analyse(arrayBuffer, wantDecode) {
      const tags = readTags(arrayBuffer);
      if (!wantDecode) return { tags };
      const buf = await this.ctx.decodeAudioData(arrayBuffer.slice(0));
      return { tags, ...measure(buf) };
    }
  }

  function measure(buf) {
    const sr = buf.sampleRate; const len = buf.length;
    const chans = []; for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) chans.push(buf.getChannelData(c));
    // 400 ms blocks, gated mean energy (a simple stand-in for LUFS, close enough to even out a playlist)
    const blk = Math.floor(sr * 0.4); const energies = []; let peak = 0;
    const silTh = Math.pow(10, -50 / 20);
    let first = -1, last = -1;
    for (let s = 0; s < len; s += blk) {
      const e = Math.min(len, s + blk); let sum = 0;
      for (const d of chans) for (let i = s; i < e; i += 2) { const v = d[i]; sum += v * v; const a = v < 0 ? -v : v; if (a > peak) peak = a; }
      energies.push(sum / (((e - s) / 2) * chans.length || 1));
    }
    // first / last sample above -50 dBFS, searched at 1 ms resolution
    const step = Math.max(1, Math.floor(sr / 1000));
    outer1: for (let i = 0; i < len; i += step) for (const d of chans) if (Math.abs(d[i]) > silTh) { first = i; break outer1; }
    outer2: for (let i = len - 1; i >= 0; i -= step) for (const d of chans) if (Math.abs(d[i]) > silTh) { last = i; break outer2; }
    const absGate = Math.pow(10, -70 / 10);
    let g = energies.filter((x) => x > absGate);
    const mean1 = g.reduce((a, b) => a + b, 0) / (g.length || 1);
    g = g.filter((x) => x > mean1 * 0.1); // relative gate, 10 dB under
    const mean = g.reduce((a, b) => a + b, 0) / (g.length || 1);
    const loud = mean > 0 ? 10 * Math.log10(mean) : -70;
    // waveform: 240 peak values 0..255
    const n = 240; const per = Math.max(1, Math.floor(len / n)); const wave = new Uint8Array(n); const raw = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let mx = 0; const s = i * per, e = Math.min(len, s + per); const str = Math.max(1, Math.floor((e - s) / 400));
      for (const d of chans) for (let j = s; j < e; j += str) { const a = Math.abs(d[j]); if (a > mx) mx = a; }
      raw[i] = mx;
    }
    const top = Math.max(1e-6, ...raw); // drawn relative to the song's own peak, so quiet songs still show their shape
    for (let i = 0; i < n; i++) wave[i] = Math.min(255, Math.round(Math.sqrt(raw[i] / top) * 255));
    let wstr = ''; for (let i = 0; i < n; i++) wstr += String.fromCharCode(wave[i]);
    return {
      duration: buf.duration,
      loud: Math.round(loud * 10) / 10,
      peak: Math.round(gainToDb(peak) * 10) / 10,
      silStart: first > 0 ? Math.round((first / sr) * 100) / 100 : 0,
      silEnd: last > 0 ? Math.round(((last + 1) / sr) * 100) / 100 : buf.duration,
      wave: window.btoa(wstr),
    };
  }

  // ---- tags: ID3v2 (mp3), MP4 ilst (m4a / aac), Vorbis comments (flac / ogg) ----
  function readTags(ab) {
    const u = new Uint8Array(ab);
    try {
      if (u[0] === 0x49 && u[1] === 0x44 && u[2] === 0x33) return id3(u);
      if (u[4] === 0x66 && u[5] === 0x74 && u[6] === 0x79 && u[7] === 0x70) return mp4(u);
      if (u[0] === 0x66 && u[1] === 0x4c && u[2] === 0x61 && u[3] === 0x43) return flac(u);
    } catch (e) { console.warn('tags', e); }
    return {};
  }
  const dec = (enc, bytes) => {
    try {
      if (enc === 1 || enc === 2) { const le = enc === 1 ? !(bytes[0] === 0xfe && bytes[1] === 0xff) : false; const s = (bytes[0] === 0xff || bytes[0] === 0xfe) ? bytes.subarray(2) : bytes; return new TextDecoder(le ? 'utf-16le' : 'utf-16be').decode(s); }
      return new TextDecoder(enc === 3 ? 'utf-8' : 'latin1').decode(bytes);
    } catch { return ''; }
  };
  const clean = (s) => String(s || '').replace(/\0+$/g, '').replace(/\0/g, ' ').trim();
  function id3(u) {
    const ver = u[3]; const flags = u[5];
    const size = (u[6] << 21) | (u[7] << 14) | (u[8] << 7) | u[9];
    let i = 10; const end = Math.min(u.length, 10 + size); const out = {};
    if (flags & 0x40) { const ext = ver === 4 ? ((u[10] << 21) | (u[11] << 14) | (u[12] << 7) | u[13]) : ((u[10] << 24) | (u[11] << 16) | (u[12] << 8) | u[13]) + 4; i += ext; }
    while (i + 10 < end) {
      const id = String.fromCharCode(u[i], u[i + 1], u[i + 2], u[i + 3]);
      if (!/^[A-Z0-9]{4}$/.test(id)) break;
      const fs = ver === 4 ? ((u[i + 4] << 21) | (u[i + 5] << 14) | (u[i + 6] << 7) | u[i + 7]) : ((u[i + 4] << 24) | (u[i + 5] << 16) | (u[i + 6] << 8) | u[i + 7]);
      const body = u.subarray(i + 10, i + 10 + fs);
      if (id === 'TIT2' || id === 'TPE1' || id === 'TALB' || id === 'TBPM') {
        const v = clean(dec(body[0], body.subarray(1)));
        if (id === 'TIT2') out.title = v; else if (id === 'TPE1') out.artist = v; else if (id === 'TALB') out.album = v; else out.bpm = parseFloat(v) || undefined;
      }
      i += 10 + fs;
    }
    return out;
  }
  function mp4(u) {
    const dv = new DataView(u.buffer, u.byteOffset, u.byteLength); const out = {};
    const walk = (s, e, path) => {
      let i = s;
      while (i + 8 <= e) {
        let sz = dv.getUint32(i); const t = String.fromCharCode(u[i + 4], u[i + 5], u[i + 6], u[i + 7]);
        if (sz === 1 && i + 16 <= e) sz = Number(dv.getBigUint64(i + 8)); else if (sz === 0) sz = e - i;
        if (sz < 8) break;
        const ae = Math.min(e, i + sz);
        if (t === 'moov' || t === 'udta' || t === 'ilst') walk(i + 8, ae, path + '/' + t);
        else if (t === 'meta') walk(i + 12, ae, path + '/meta');
        else if (path.endsWith('/ilst') && (t === '©nam' || t === '©ART' || t === '©alb')) {
          // child "data" atom: size, 'data', type(4), locale(4), value
          const v = clean(new TextDecoder('utf-8').decode(u.subarray(i + 8 + 16, ae)));
          if (t === '©nam') out.title = v; else if (t === '©ART') out.artist = v; else out.album = v;
        }
        i += sz;
      }
    };
    walk(0, u.length, '');
    return out;
  }
  function flac(u) {
    let i = 4; const out = {};
    while (i + 4 <= u.length) {
      const last = u[i] & 0x80; const type = u[i] & 0x7f; const len = (u[i + 1] << 16) | (u[i + 2] << 8) | u[i + 3];
      if (type === 4) {
        const dv = new DataView(u.buffer, u.byteOffset + i + 4, len); let p = 0;
        const vl = dv.getUint32(p, true); p += 4 + vl; const n = dv.getUint32(p, true); p += 4;
        for (let k = 0; k < n && p < len; k++) {
          const l = dv.getUint32(p, true); p += 4;
          const s = new TextDecoder('utf-8').decode(u.subarray(i + 4 + p, i + 4 + p + l)); p += l;
          const eq = s.indexOf('='); const key = s.slice(0, eq).toUpperCase(); const val = s.slice(eq + 1);
          if (key === 'TITLE') out.title = val; else if (key === 'ARTIST') out.artist = val; else if (key === 'ALBUM') out.album = val;
        }
        break;
      }
      if (last) break;
      i += 4 + len;
    }
    return out;
  }

  window.SPlay = { Player, Deck, dbToGain, gainToDb };
})();
