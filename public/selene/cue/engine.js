// Selene Cue audio engine (Web Audio).
// Every sound that plays is a Voice: file -> level gain (volume + fades) -> pan -> bus (cues or pads) -> master -> output.
/* global window */
(function () {
  const dbToGain = (db) => (db <= -60 ? 0 : Math.pow(10, db / 20));
  const gainToDb = (g) => (g <= 0.001 ? -Infinity : 20 * Math.log10(g));

  // Smooth (S) fade: sine-shaped, starts and ends gently. Linear: straight line in gain.
  function curveArray(from, to, shape, n = 64) {
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const k = shape === 'linear' ? t : (1 - Math.cos(Math.PI * t)) / 2;
      a[i] = from + (to - from) * k;
    }
    return a;
  }

  class Engine {
    constructor() {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain();
      this.cueBus = this.ctx.createGain();
      this.padBus = this.ctx.createGain();
      this.fgBus = this.ctx.createGain(); // cues that duck the music play here, so they don't duck themselves
      this.cueBus.connect(this.master);
      this.padBus.connect(this.master);
      this.fgBus.connect(this.master);
      // outputs: master is outputs 1-2; other pairs (3-4, 5-6…) get their own bus on a multi-channel interface
      this.merger = this.ctx.createChannelMerger(32);
      this.out = this.ctx.createGain(); // master volume, all channels
      this.out.channelCountMode = 'explicit'; this.out.channelInterpretation = 'discrete';
      const ms = this.ctx.createChannelSplitter(2);
      this.master.connect(ms); ms.connect(this.merger, 0, 0); ms.connect(this.merger, 1, 1);
      this.merger.connect(this.out);
      this.out.connect(this.ctx.destination);
      this.pairs = new Map(); // pair index -> gain node
      this.configureChannels();
      // stereo meters (outputs 1-2, after the master volume)
      const split = this.ctx.createChannelSplitter(2);
      this.out.connect(split);
      this.meters = [0, 1].map((ch) => {
        const an = this.ctx.createAnalyser();
        an.fftSize = 1024;
        split.connect(an, ch);
        return an;
      });
      this.meterBuf = new Float32Array(1024);
      this.buffers = new Map(); // path -> Promise<AudioBuffer>
      this.peaks = new Map();   // path -> Float32Array (min/max pairs)
      this.durations = new Map(); // path -> seconds
      this.voices = new Set();
      this.sinkId = '';
    }

    now() { return this.ctx.currentTime; }
    resume() { if (this.ctx.state !== 'running') return this.ctx.resume(); return Promise.resolve(); }

    async setOutput(deviceId) {
      this.sinkId = deviceId || '';
      if (typeof this.ctx.setSinkId === 'function') {
        try { await this.ctx.setSinkId(deviceId || ''); this.configureChannels(); return true; } catch (e) { console.warn('setSinkId', e); return false; }
      }
      return false;
    }
    configureChannels() {
      const d = this.ctx.destination;
      const n = Math.max(2, Math.min(32, d.maxChannelCount || 2));
      try { d.channelCount = n; d.channelInterpretation = 'discrete'; } catch (e) { /* some browsers only allow stereo */ }
      this.out.channelCount = Math.min(n, d.channelCount || 2);
      this.channels = this.out.channelCount;
      return this.channels;
    }
    pairBus(k) {
      if (!this.pairs.has(k)) {
        const g = this.ctx.createGain(); const sp = this.ctx.createChannelSplitter(2);
        g.connect(sp); sp.connect(this.merger, 0, 2 * k); sp.connect(this.merger, 1, 2 * k + 1);
        this.pairs.set(k, g);
      }
      return this.pairs.get(k);
    }

    setMaster(db) { this.out.gain.setTargetAtTime(dbToGain(db), this.now(), 0.02); }
    busFor(name, pair) { if (pair > 0 && 2 * pair + 1 < this.channels) return this.pairBus(pair); return name === 'pads' ? this.padBus : name === 'fg' ? this.fgBus : this.cueBus; }

    // live microphone (announcements): goes out undimmed, and can dip the music while someone talks
    async startMic(deviceId, { volume = 0, out = 0 } = {}) {
      this.stopMic();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      this.micStream = stream;
      this.micSrc = this.ctx.createMediaStreamSource(stream);
      this.micGain = this.ctx.createGain(); this.micGain.gain.value = dbToGain(volume);
      this.micAn = this.ctx.createAnalyser(); this.micAn.fftSize = 1024; this.micBuf = new Float32Array(1024);
      this.micSrc.connect(this.micAn);
      this.micSrc.connect(this.micGain);
      this.micGain.connect(this.busFor('fg', out));
      return true;
    }
    stopMic() {
      if (this.micStream) this.micStream.getTracks().forEach((t) => t.stop());
      try { this.micGain && this.micGain.disconnect(); this.micSrc && this.micSrc.disconnect(); } catch (e) { /* ignore */ }
      this.micStream = this.micSrc = this.micGain = this.micAn = null;
    }
    setMicVolume(db) { if (this.micGain) this.micGain.gain.setTargetAtTime(dbToGain(db), this.now(), 0.03); }
    micLevel() { // dBFS peak, or -Infinity when off
      if (!this.micAn) return -Infinity;
      this.micAn.getFloatTimeDomainData(this.micBuf);
      let p = 0; for (let i = 0; i < this.micBuf.length; i++) { const v = Math.abs(this.micBuf[i]); if (v > p) p = v; }
      return 20 * Math.log10(p || 1e-6);
    }
    // dip the music (cue bus) while an announcement or pad that ducks is playing
    setDuck(db) { const g = dbToGain(db || 0); this.cueBus.gain.setTargetAtTime(g, this.now(), db < 0 ? 0.08 : 0.35); }
    // Selene Voice ducking: the whole main mix (cues + pads) goes down while an announcement or the God mic is on
    setVoiceDuck(db) { this.master.gain.setTargetAtTime(dbToGain(db || 0), this.now(), db < 0 ? 0.1 : 0.33); }
    setPadBus(db) { this.padBus.gain.setTargetAtTime(dbToGain(db), this.now(), 0.02); }

    load(path) {
      if (!path) return Promise.reject(new Error('No file'));
      if (!this.buffers.has(path)) {
        const p = window.sc.readFile(path)
          .then((ab) => this.ctx.decodeAudioData(ab))
          .then((buf) => { this.peaks.set(path, Engine.computePeaks(buf, 1600)); this.durations.set(path, buf.duration); return buf; });
        p.catch(() => this.buffers.delete(path));
        this.buffers.set(path, p);
      }
      return this.buffers.get(path);
    }
    loaded(path) { return this.buffers.has(path); }
    forget(path) { this.buffers.delete(path); this.peaks.delete(path); this.durations.delete(path); }

    static computePeaks(buf, n) {
      const out = new Float32Array(n * 2);
      const len = buf.length;
      const step = Math.max(1, Math.floor(len / n));
      const chans = [];
      for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) chans.push(buf.getChannelData(c));
      for (let i = 0; i < n; i++) {
        let mn = 0, mx = 0;
        const s = i * step, e = Math.min(len, s + step);
        const stride = Math.max(1, Math.floor((e - s) / 200));
        for (const d of chans) for (let j = s; j < e; j += stride) { const v = d[j]; if (v < mn) mn = v; if (v > mx) mx = v; }
        out[i * 2] = mn; out[i * 2 + 1] = mx;
      }
      return out;
    }

    meterLevels() {
      return this.meters.map((an) => {
        an.getFloatTimeDomainData(this.meterBuf);
        let peak = 0;
        for (let i = 0; i < this.meterBuf.length; i++) { const v = Math.abs(this.meterBuf[i]); if (v > peak) peak = v; }
        return peak;
      });
    }

    // opts: { inPoint, outPoint, loop, volume (dB), pan, fadeIn, fadeOut, bus: 'cues'|'pads', startDelay }
    play(buffer, opts, owner) {
      const v = new Voice(this, buffer, opts, owner);
      this.voices.add(v);
      v.start(0, opts.startDelay || 0);
      return v;
    }

    voicesOf(ownerId) { return [...this.voices].filter((v) => v.owner && v.owner.id === ownerId && v.state !== 'done'); }
    stopAll(fade = 0) { for (const v of [...this.voices]) v.stop(fade); }
  }

  let voiceSeq = 0;
  class Voice {
    constructor(engine, buffer, opts, owner) {
      this.id = ++voiceSeq;
      this.e = engine; this.buffer = buffer; this.owner = owner || null;
      const dur = buffer.duration;
      this.inPoint = Math.max(0, Math.min(opts.inPoint || 0, dur));
      this.outPoint = opts.outPoint > 0 ? Math.min(opts.outPoint, dur) : dur;
      if (this.outPoint <= this.inPoint + 0.01) this.outPoint = dur;
      this.loop = !!opts.loop;
      this.fadeIn = Math.max(0, opts.fadeIn || 0);
      this.fadeOut = Math.max(0, opts.fadeOut || 0);
      this.level = dbToGain(opts.volume ?? 0); // the level the cue plays at
      this.curve = opts.curve || 'smooth';
      this.state = 'new';
      this.offset = 0; // seconds into the trimmed region
      this.stopping = false;
      this.onEnd = null;
      const ctx = engine.ctx;
      this.gain = ctx.createGain();
      this.pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      if (this.pan) { this.pan.pan.value = Math.max(-1, Math.min(1, opts.pan || 0)); this.gain.connect(this.pan); this.pan.connect(engine.busFor(opts.bus, opts.out | 0)); }
      else this.gain.connect(engine.busFor(opts.bus, opts.out | 0));
    }

    get length() { return this.outPoint - this.inPoint; }

    position() {
      if (this.state === 'playing') {
        const t = Math.max(0, this.e.now() - this.startedAt) + this.offset;
        return this.loop ? t % this.length : Math.min(t, this.length);
      }
      return this.offset;
    }
    remaining() { return this.loop ? Infinity : Math.max(0, this.length - this.position()); }

    start(offset, delay = 0) {
      const ctx = this.e.ctx;
      const when = ctx.currentTime + delay;
      this.offset = offset;
      const src = ctx.createBufferSource();
      src.buffer = this.buffer;
      if (this.loop) { src.loop = true; src.loopStart = this.inPoint; src.loopEnd = this.outPoint; }
      src.connect(this.gain);
      const g = this.gain.gain;
      g.cancelScheduledValues(0);
      const resumeLevel = this.resumeLevel ?? null;
      if (resumeLevel !== null) {
        g.setValueAtTime(0, when);
        g.linearRampToValueAtTime(resumeLevel, when + 0.03);
      } else if (this.fadeIn > 0 && offset < this.fadeIn) {
        g.setValueAtTime(0, when);
        g.setValueCurveAtTime(curveArray(0, this.level, this.curve), when, this.fadeIn - offset);
      } else {
        g.setValueAtTime(this.level, when);
      }
      this.resumeLevel = null;
      if (this.loop) src.start(when, this.inPoint + (offset % this.length));
      else src.start(when, this.inPoint + offset, Math.max(0.001, this.length - offset));
      this.startedAt = when;
      this.src = src;
      this.state = 'playing';
      this.scheduleAutoFadeOut();
      src.onended = () => {
        if (this.src !== src) return; // replaced by resume
        if (this.state === 'playing' || this.stopping) this.finish();
      };
    }

    scheduleAutoFadeOut() {
      if (this.loop || this.fadeOut <= 0 || this.state !== 'playing') return;
      const rem = this.length - this.offset;
      const startIn = rem - this.fadeOut;
      const g = this.gain.gain;
      const at = this.startedAt + Math.max(0, startIn);
      const dur = Math.min(this.fadeOut, rem);
      if (dur <= 0.01) return;
      // only if nothing else is scheduled to happen then; fades from cues cancel this
      this.autoFadeAt = at;
      try { g.setValueCurveAtTime(curveArray(this.level, 0, this.curve), at, dur); } catch {}
    }

    currentGain() { return this.gain.gain.value; }

    // Fade this voice's level to a target gain over `dur` seconds. Returns a promise when done.
    fadeTo(target, dur, curve = 'smooth') {
      if (this.state === 'done') return Promise.resolve();
      const ctx = this.e.ctx;
      const g = this.gain.gain;
      const now = ctx.currentTime;
      const from = g.value;
      g.cancelScheduledValues(now);
      g.setValueAtTime(from, now);
      if (dur <= 0.01) g.setValueAtTime(target, now + 0.005);
      else g.setValueCurveAtTime(curveArray(from, target, curve), now + 0.005, dur);
      this.level = target;
      this.autoFadeAt = null;
      // keep the cue's own fade-out at its end, if it still fits after this fade
      if (!this.stopping && !this.loop && this.fadeOut > 0 && this.state === 'playing' && target > 0) {
        const at = now + this.remaining() - this.fadeOut;
        if (at > now + 0.005 + dur) { try { g.setValueCurveAtTime(curveArray(target, 0, this.curve), at, this.fadeOut); this.autoFadeAt = at; } catch {} }
      }
      return new Promise((res) => setTimeout(res, Math.max(10, dur * 1000 + 20)));
    }

    pause() {
      if (this.state !== 'playing') return;
      this.offset = this.position();
      this.resumeLevel = Math.max(0, this.currentGain());
      this.state = 'paused';
      const old = this.src; this.src = null;
      const g = this.gain.gain; const now = this.e.now();
      g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0, now + 0.02);
      try { old.stop(now + 0.025); } catch {}
    }

    resumePlay() {
      if (this.state !== 'paused') return;
      this.start(this.offset);
    }

    stop(fade = 0) {
      if (this.state === 'done') return;
      if (this.state === 'paused' || fade <= 0.01) {
        const now = this.e.now();
        const g = this.gain.gain;
        g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0, now + 0.01);
        this.stopping = true;
        if (this.src) { try { this.src.stop(now + 0.015); } catch { this.finish(); } } else this.finish();
        return;
      }
      this.stopping = true;
      this.fadeTo(0, fade).then(() => { if (this.src) { try { this.src.stop(); } catch { this.finish(); } } else this.finish(); });
    }

    finish() {
      if (this.state === 'done') return;
      this.state = 'done';
      try { this.gain.disconnect(); } catch {}
      try { this.pan && this.pan.disconnect(); } catch {}
      this.e.voices.delete(this);
      if (this.onEnd) this.onEnd(this);
    }
  }

  window.SCEngine = { Engine, Voice, dbToGain, gainToDb };
})();
