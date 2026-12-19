// Selene Voice audio engine (Web Audio).
//
//   mic -> high-pass -> presence EQ -> gain -> compressor -> TALK gate ------\
//   announcements (files + rendered speech) -> announce bus (ducked) -------+-> master -> limiter -> output
//   chimes -----------------------------------------------------------------/
/* global window, navigator, MediaRecorder */
(function () {
  const dbToGain = (db) => (db <= -60 ? 0 : Math.pow(10, db / 20));

  // Chimes: vibraphone-like bars (fundamental + 4th partial), the classic PA "ding-dong".
  const NOTE = { G4: 392.0, A4: 440.0, C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880.0, C6: 1046.5 };
  const CHIMES = {
    none: { name: 'None', notes: [] },
    two: { name: 'Ding-dong (2 tones)', notes: ['E5', 'C5'], gap: 0.62 },
    up3: { name: 'Rising 3 tones', notes: ['C5', 'E5', 'G5'], gap: 0.42 },
    down3: { name: 'Falling 3 tones', notes: ['G5', 'E5', 'C5'], gap: 0.42 },
    four: { name: '4 tones', notes: ['G4', 'C5', 'E5', 'G5'], gap: 0.36 },
    single: { name: 'Single tone', notes: ['E5'], gap: 0.5 },
    end: { name: 'Closing (falling 2)', notes: ['C5', 'G4'], gap: 0.62 },
  };

  class Engine {
    constructor() {
      const C = window.AudioContext || window.webkitAudioContext;
      this.ctx = new C({ latencyHint: 'interactive' });
      const ctx = this.ctx;
      this.master = ctx.createGain();
      // brick-wall-ish safety limiter so a hot mic or a loud file can't clip the PA
      this.limiter = ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -1.5; this.limiter.knee.value = 0; this.limiter.ratio.value = 20;
      this.limiter.attack.value = 0.002; this.limiter.release.value = 0.12;
      this.master.connect(this.limiter); this.limiter.connect(ctx.destination);

      this.annBus = ctx.createGain(); this.annBus.connect(this.master);
      this.duckGain = ctx.createGain(); // announcements under the live mic
      this.annBus.disconnect(); this.annBus.connect(this.duckGain); this.duckGain.connect(this.master);
      this.chimeBus = ctx.createGain(); this.chimeBus.connect(this.master);
      this.talkGain = ctx.createGain(); this.talkGain.gain.value = 0; this.talkGain.connect(this.master);

      this.outMeter = this.analyser(); this.limiter.connect(this.outMeter);
      // left and right output for the big meters
      this.split = ctx.createChannelSplitter(2); this.limiter.connect(this.split);
      this.outL = this.analyser(); this.outR = this.analyser(); this.split.connect(this.outL, 0); this.split.connect(this.outR, 1);
      this.micMeter = this.analyser();
      this.buf = new Float32Array(1024);
      this.mic = null; // { stream, source, nodes }
      this.micOpts = { gainDb: 0, hpf: true, presence: true, comp: true };
      this.duckDb = 14;
      this.talking = false;
      this.players = new Set();
      this.cache = new Map(); // key -> Promise<AudioBuffer>
      this.chimeFile = null; // custom chime AudioBuffer
    }

    analyser() { const a = this.ctx.createAnalyser(); a.fftSize = 1024; a.smoothingTimeConstant = 0; return a; }
    now() { return this.ctx.currentTime; }
    resume() { return this.ctx.state !== 'running' ? this.ctx.resume() : Promise.resolve(); }

    async setOutput(deviceId) {
      if (typeof this.ctx.setSinkId !== 'function') return false;
      try { await this.ctx.setSinkId(deviceId || ''); return true; } catch (e) { console.warn('setSinkId', e); return false; }
    }
    setMaster(db) { this.master.gain.setTargetAtTime(dbToGain(db), this.now(), 0.02); }
    setAnnLevel(db) { this.annBus.gain.setTargetAtTime(dbToGain(db), this.now(), 0.02); }
    setChimeLevel(db) { this.chimeBus.gain.setTargetAtTime(dbToGain(db), this.now(), 0.02); }

    // ---------- microphone ----------
    async openMic(deviceId) {
      this.closeMic();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: deviceId ? { exact: deviceId } : undefined,
          // a PA mic must sound like the mic: no phone-call processing
          echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1,
        },
      });
      const ctx = this.ctx;
      const source = ctx.createMediaStreamSource(stream);
      const mono = ctx.createGain(); mono.channelCount = 1; mono.channelCountMode = 'explicit'; mono.channelInterpretation = 'speakers';
      const hpf = ctx.createBiquadFilter(); hpf.type = 'highpass'; hpf.frequency.value = 100; hpf.Q.value = 0.7;
      const pres = ctx.createBiquadFilter(); pres.type = 'peaking'; pres.frequency.value = 3200; pres.Q.value = 0.9;
      const gain = ctx.createGain();
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -24; comp.knee.value = 8; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.18;
      const makeup = ctx.createGain();
      const out = ctx.createGain(); // processed mic, before the TALK gate (meter + recorder read here)
      source.connect(mono); mono.connect(hpf); hpf.connect(pres); pres.connect(gain); gain.connect(comp); comp.connect(makeup); makeup.connect(out);
      out.connect(this.micMeter); out.connect(this.talkGain);
      this.mic = { stream, source, mono, hpf, pres, gain, comp, makeup, out, deviceId: deviceId || '' };
      this.applyMic();
      const tr = stream.getAudioTracks()[0];
      return { label: tr ? tr.label : '' };
    }
    closeMic() {
      if (!this.mic) return;
      try { this.mic.stream.getTracks().forEach((t) => t.stop()); } catch {}
      try { this.mic.source.disconnect(); this.mic.out.disconnect(); } catch {}
      this.mic = null;
    }
    setMicOpts(o) { Object.assign(this.micOpts, o); this.applyMic(); }
    applyMic() {
      const m = this.mic; if (!m) return;
      const o = this.micOpts; const t = this.now();
      m.hpf.frequency.setTargetAtTime(o.hpf ? 100 : 10, t, 0.02);
      m.pres.gain.setTargetAtTime(o.presence ? 3 : 0, t, 0.02);
      m.gain.gain.setTargetAtTime(dbToGain(o.gainDb), t, 0.02);
      if (o.comp) { m.comp.threshold.value = -24; m.comp.ratio.value = 4; m.makeup.gain.value = dbToGain(6); } else { m.comp.threshold.value = 0; m.comp.ratio.value = 1; m.makeup.gain.value = 1; }
    }

    setTalk(on) {
      this.talking = !!on;
      const t = this.now();
      this.talkGain.gain.cancelScheduledValues(t);
      this.talkGain.gain.setTargetAtTime(on ? 1 : 0, t, on ? 0.008 : 0.04);
      this.duck(on);
    }
    duck(on) {
      const t = this.now();
      this.duckGain.gain.cancelScheduledValues(t);
      // fast down, slower back up, like a broadcast ducker
      this.duckGain.gain.setTargetAtTime(on ? dbToGain(-this.duckDb) : 1, t, on ? 0.05 : 0.25);
    }

    // ---------- meters ----------
    level(an) {
      an.getFloatTimeDomainData(this.buf);
      let p = 0; for (let i = 0; i < this.buf.length; i++) { const v = Math.abs(this.buf[i]); if (v > p) p = v; }
      return p <= 0.00001 ? -90 : 20 * Math.log10(p);
    }
    micLevel() { return this.mic ? this.level(this.micMeter) : -90; }
    outLevel() { return this.level(this.outMeter); }
    outLevels() { return [this.level(this.outL), this.level(this.outR)]; }

    // ---------- files ----------
    decode(key, getArrayBuffer) {
      if (!this.cache.has(key)) {
        const p = Promise.resolve().then(getArrayBuffer).then((ab) => this.ctx.decodeAudioData(ab));
        p.catch(() => this.cache.delete(key));
        this.cache.set(key, p);
      }
      return this.cache.get(key);
    }
    forget(key) { this.cache.delete(key); }

    // play a buffer on the announcement bus; resolves the returned .ended when done or stopped
    play(buffer, { gainDb = 0, when = 0 } = {}) {
      const ctx = this.ctx;
      const src = ctx.createBufferSource(); src.buffer = buffer;
      const g = ctx.createGain(); g.gain.value = dbToGain(gainDb);
      src.connect(g); g.connect(this.annBus);
      const start = Math.max(this.now(), when || 0);
      src.start(start);
      let done; const ended = new Promise((r) => { done = r; });
      const h = { src, g, start, duration: buffer.duration, ended, stopped: false,
        stop: (fade = 0.25) => {
          if (h.stopped) return; h.stopped = true;
          const t = this.now();
          g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.linearRampToValueAtTime(0, t + fade);
          try { src.stop(t + fade + 0.02); } catch {}
        } };
      src.onended = () => { this.players.delete(h); try { g.disconnect(); } catch {} done(); };
      this.players.add(h);
      return h;
    }

    // ---------- chimes ----------
    chimeLength(kind) {
      if (kind === 'custom') return this.chimeFile ? this.chimeFile.duration : 0;
      const c = CHIMES[kind]; if (!c || !c.notes.length) return 0;
      return (c.notes.length - 1) * c.gap + 1.1;
    }
    chime(kind, when = 0) {
      const ctx = this.ctx; const t0 = Math.max(this.now() + 0.02, when || 0);
      if (kind === 'custom') {
        if (!this.chimeFile) return 0;
        const s = ctx.createBufferSource(); s.buffer = this.chimeFile; s.connect(this.chimeBus); s.start(t0);
        return this.chimeFile.duration;
      }
      const c = CHIMES[kind]; if (!c || !c.notes.length) return 0;
      c.notes.forEach((n, i) => this.bar(NOTE[n], t0 + i * c.gap, i === c.notes.length - 1 ? 2.2 : 1.5));
      return this.chimeLength(kind);
    }
    bar(f, t, decay) {
      const ctx = this.ctx;
      const out = ctx.createGain(); out.gain.value = 0.5; out.connect(this.chimeBus);
      // partials of a tuned bar: 1, 4 (tuned), 10 (faint), a little detune for warmth
      [[1, 1, decay], [1.003, 0.35, decay * 0.9], [4, 0.28, decay * 0.35], [10.0, 0.05, decay * 0.12]].forEach(([mul, amp, d]) => {
        const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f * mul;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(amp, t + 0.004);
        g.gain.setTargetAtTime(0, t + 0.004, d / 4);
        o.connect(g); g.connect(out); o.start(t); o.stop(t + d * 1.6);
        o.onended = () => { try { g.disconnect(); } catch {} };
      });
      setTimeout(() => { try { out.disconnect(); } catch {} }, (t - this.now() + decay * 1.7) * 1000 + 200);
    }

    stopAll(fade = 0.3) { for (const h of [...this.players]) h.stop(fade); }

    // ---------- record the processed mic into a new announcement ----------
    startRecording() {
      if (!this.mic) throw new Error('No microphone');
      const dest = this.ctx.createMediaStreamDestination();
      this.mic.out.connect(dest);
      const chunks = [];
      const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
      const rec = new MediaRecorder(dest.stream, type ? { mimeType: type } : undefined);
      rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      const started = Date.now();
      const done = new Promise((res) => { rec.onstop = () => { try { this.mic && this.mic.out.disconnect(dest); } catch {} res(new Blob(chunks, { type: rec.mimeType || type })); }; });
      rec.start(250);
      this.rec = { rec, done, started };
      return this.rec;
    }
    async stopRecording() {
      if (!this.rec) return null;
      const r = this.rec; this.rec = null;
      r.rec.stop();
      const blob = await r.done;
      // decode and re-encode as WAV so every app and every computer can play it
      const buf = await this.ctx.decodeAudioData(await blob.arrayBuffer());
      return Engine.toWav(Engine.trim(buf, this.ctx));
    }

    // cut leading/trailing silence (the button press), keep 80 ms either side
    static trim(buf, ctx) {
      const d = buf.getChannelData(0); const thr = 0.01; const pad = Math.round(buf.sampleRate * 0.08);
      let a = 0; while (a < d.length && Math.abs(d[a]) < thr) a++;
      let b = d.length - 1; while (b > a && Math.abs(d[b]) < thr) b--;
      a = Math.max(0, a - pad); b = Math.min(d.length - 1, b + pad);
      if (b - a < buf.sampleRate * 0.2) return buf;
      const out = ctx.createBuffer(buf.numberOfChannels, b - a + 1, buf.sampleRate);
      for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c).subarray(a, b + 1), c);
      return out;
    }
    static toWav(buf) {
      const ch = 1; const sr = buf.sampleRate; const n = buf.length;
      const data = buf.getChannelData(0);
      const ab = new ArrayBuffer(44 + n * 2); const v = new DataView(ab);
      const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
      w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
      v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 2 * ch, true);
      v.setUint16(32, 2 * ch, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
      for (let i = 0; i < n; i++) { const s = Math.max(-1, Math.min(1, data[i])); v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
      return ab;
    }
    static peaks(buf, n = 120) {
      const d = buf.getChannelData(0); const step = Math.max(1, Math.floor(d.length / n)); const out = [];
      for (let i = 0; i < n; i++) { let p = 0; for (let j = i * step; j < Math.min(d.length, (i + 1) * step); j += 4) { const v = Math.abs(d[j]); if (v > p) p = v; } out.push(p); }
      const mx = Math.max(0.01, ...out); return out.map((p) => p / mx);
    }
  }
  Engine.CHIMES = CHIMES;
  Engine.dbToGain = dbToGain;
  window.SeleneVoiceEngine = Engine;
})();
