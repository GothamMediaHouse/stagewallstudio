// Selene Cue remote: runs in a phone's browser, controls the show on the computer over a WebSocket.
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (s) => { if (s < 0) return '∞'; const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`; };
  const params = new URLSearchParams(location.search);
  let pin = params.get('k') || localStorage.getItem('selenecue-pin') || '';
  let ws = null, state = null, tick = null, view = 'cues', bank = 0, retry = 0;

  function connect() {
    if (!pin) { $('#pin').hidden = false; return; }
    setConn('', 'Connecting…');
    ws = new WebSocket(`ws://${location.host}/ws?k=${encodeURIComponent(pin)}`);
    let opened = false;
    ws.onopen = () => { opened = true; retry = 0; localStorage.setItem('selenecue-pin', pin); setConn('ok', 'Connected'); };
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.t === 'state') { state = m.s; renderAll(); } else if (m.t === 'tick') { tick = m.s; renderTick(); } };
    ws.onclose = () => {
      if (!opened && retry === 0) { // wrong PIN gets refused before it opens
        fetch('/remote.html').then(() => { setConn('bad', 'Check the PIN'); $('#pin').hidden = false; }).catch(() => later());
        retry++; return;
      }
      later();
    };
    function later() { setConn('bad', 'Reconnecting…'); setTimeout(connect, Math.min(5000, 500 * ++retry)); }
  }
  function setConn(cls, txt) { const c = $('#conn'); c.className = 'conn ' + cls; c.querySelector('span').textContent = txt; }
  function send(cmd, extra = {}) { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ cmd, ...extra })); if (navigator.vibrate) navigator.vibrate(10); }
  $('#pinGo').onclick = () => { pin = $('#pinIn').value.trim(); $('#pin').hidden = true; retry = 0; connect(); };

  $('#go').onclick = () => { send('go'); const g = $('#go'); g.classList.add('hit'); setTimeout(() => g.classList.remove('hit'), 120); };
  $('#prev').onclick = () => send('prev'); $('#next').onclick = () => send('next');
  $('#pause').onclick = () => send('pause'); $('#fade').onclick = () => send('fade'); $('#stop').onclick = () => send('stop');
  document.querySelectorAll('.tabs button').forEach((b) => b.onclick = () => { view = b.dataset.v; document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b)); ['cues', 'pads', 'playing'].forEach((v) => { $('#' + v).hidden = v !== view; }); });

  function renderAll() {
    if (!state) return;
    $('#showName').textContent = state.name;
    $('#sbNum').textContent = state.standby ? (state.standby.num || '•') : '—';
    $('#sbName').textContent = state.standby ? state.standby.name : 'End of cue list';
    $('#sbNotes').textContent = state.standby ? state.standby.notes : '';
    $('#go').disabled = !state.standby;
    $('#cues').innerHTML = state.cues.length ? state.cues.map((c) => `<div class="row${c.id === state.ph ? ' ph' : ''}${c.type === 'note' ? ' note' : ''}" data-id="${c.id}">
      ${c.color ? `<span class="cb" style="background:${c.color}"></span>` : ''}<span class="ph"></span><span class="n">${esc(c.n)}</span>
      <span class="nm">${esc(c.name)}${c.cont !== 'none' ? `<small>${c.cont === 'continue' ? '↳ starts the next one too' : '↳ then the next one'}</small>` : ''}</span>
      ${c.type !== 'note' ? '<button class="fire" data-fire="1">Play</button>' : ''}<i class="bar"></i></div>`).join('') : '<div class="empty">No cues in this show yet</div>';
    bank = Math.min(bank, state.banks.length - 1);
    $('#bankBar').innerHTML = state.banks.length > 1 ? state.banks.map((b, i) => `<button class="${i === bank ? 'on' : ''}" data-bank="${i}">${esc(b.name)}</button>`).join('') : '';
    renderPads();
    renderTick();
  }
  function renderPads() {
    const b = state.banks[bank]; if (!b) return;
    const g = $('#padGrid'); g.style.setProperty('--cols', b.cols);
    const playing = new Set(tick ? tick.pads : []);
    g.innerHTML = b.pads.map((p) => p.has ? `<button class="pad${playing.has(p.id) ? ' on' : ''}" data-pad="${p.id}" style="${p.color ? '--pc:' + p.color : ''}"><span class="ps"></span><span class="pn">${esc(p.name)}</span><span class="pm">${({ oneshot: 'Restart', toggle: 'Toggle', hold: 'Hold', overlap: 'Overlap' })[p.mode]}${p.loop ? ' · loop' : ''}</span></button>` : '<div class="pad off"></div>').join('');
  }
  let lastPads = '';
  function renderTick() {
    if (!tick || !state) return;
    $('#pause').classList.toggle('on', tick.paused);
    $('#pause').textContent = tick.paused ? 'Resume' : 'Pause';
    $('#clock').textContent = new Date(tick.clock).toTimeString().slice(0, 8);
    document.querySelectorAll('#cues .row').forEach((r) => {
      const st = tick.running[r.dataset.id]; r.classList.remove('running', 'waiting', 'paused'); if (st) r.classList.add(st);
      const a = tick.active.find((x) => x.kind === 'cue' && x.id === r.dataset.id);
      r.querySelector('.bar').style.width = a ? (a.total < 0 ? 100 : a.total > 0 ? Math.min(100, a.el / a.total * 100) : 0) + '%' : '0';
    });
    const pk = tick.pads.join(',');
    if (pk !== lastPads) { lastPads = pk; document.querySelectorAll('.pad[data-pad]').forEach((p) => p.classList.toggle('on', tick.pads.includes(p.dataset.pad))); }
    $('#playCount').textContent = tick.active.length ? tick.active.length : '';
    $('#playing').innerHTML = tick.active.length ? tick.active.map((a) => `<div class="row ${a.status}"><span class="n">${esc(a.num)}</span><span class="nm">${esc(a.name)}</span>
      <span class="t ${a.rem >= 0 && a.rem < 5 ? 'end' : a.rem >= 0 && a.rem < 10 ? 'warn' : ''}">${a.rem < 0 ? 'loop' : '−' + fmt(a.rem)}</span><button class="x" data-stop="${a.id}" data-kind="${a.kind}">■</button>
      <i class="bar" style="width:${a.total < 0 ? 100 : a.total > 0 ? Math.min(100, a.el / a.total * 100) : 0}%"></i></div>`).join('') : '<div class="empty">Nothing playing</div>';
  }
  $('#cues').addEventListener('click', (e) => {
    const r = e.target.closest('.row'); if (!r) return;
    if (e.target.closest('[data-fire]')) send('fire', { id: r.dataset.id }); else send('standby', { id: r.dataset.id });
  });
  $('#playing').addEventListener('click', (e) => { const b = e.target.closest('[data-stop]'); if (b) send('stopcue', { id: b.dataset.stop, kind: b.dataset.kind }); });
  $('#bankBar').addEventListener('click', (e) => { const b = e.target.closest('[data-bank]'); if (b) { bank = +b.dataset.bank; renderAll(); } });
  $('#padGrid').addEventListener('pointerdown', (e) => {
    const p = e.target.closest('[data-pad]'); if (!p) return;
    e.preventDefault(); p.classList.add('hit'); send('pad-down', { id: p.dataset.pad });
    const up = () => { p.classList.remove('hit'); send('pad-up', { id: p.dataset.pad }); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
    window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  });
  // keep the screen awake during a show where the browser allows it
  if (navigator.wakeLock) { const lock = () => navigator.wakeLock.request('screen').catch(() => {}); lock(); document.addEventListener('visibilitychange', () => { if (!document.hidden) lock(); }); }
  connect();
})();
