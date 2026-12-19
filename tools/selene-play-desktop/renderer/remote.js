// Selene Play phone remote: served by the Mac/PC on the local network; the music plays from that computer.
/* global window, document, WebSocket, localStorage */
(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const q = new URLSearchParams(window.location.search);
  let pin = q.get('k') || localStorage.getItem('seleneplay-pin') || '';
  if (!pin) { pin = window.prompt('PIN shown in Selene Play on the computer') || ''; }
  localStorage.setItem('seleneplay-pin', pin);
  let ws = null; let S = null; let selK = null; let volDrag = false;
  const send = (m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
  function connect() {
    ws = new WebSocket(`ws://${window.location.host}/ws?k=${encodeURIComponent(pin)}`);
    ws.onopen = () => { $('#conn').textContent = 'Connected'; $('#conn').className = 'conn ok'; send({ cmd: 'hello' }); };
    ws.onclose = () => { $('#conn').textContent = 'Reconnecting…'; $('#conn').className = 'conn bad'; setTimeout(connect, 1500); };
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.t === 'state') { S = m.s; render(); } else if (m.t === 'tick') tick(m.s); };
  }
  function render() {
    document.body.className = S.state;
    $('#nState').textContent = { playing: 'Playing', paused: 'Paused', fading: 'Fading out', stopped: 'Stopped' }[S.state];
    $('#nTitle').textContent = S.title || (S.state === 'stopped' ? 'Nothing playing' : '—');
    $('#nArtist').textContent = S.artist || '';
    $('#nNext').textContent = S.next || '—';
    $('#bPlay').textContent = S.state === 'playing' ? 'Pause' : 'Play';
    if (!volDrag) { $('#vol').value = S.master; $('#volOut').textContent = `${S.master > 0 ? '+' : ''}${S.master} dB`; }
    $('#list').innerHTML = S.lists.map((l) => `<option value="${esc(l.id)}">${esc(l.name)} · ${l.n}</option>`).join('');
    $('#list').value = S.listId;
    $('#items').innerHTML = S.items.map((i) => `<div class="it${i.cur ? ' cur' : ''}${i.next ? ' next' : ''}${i.played ? ' played' : ''}${selK === i.k ? ' sel' : ''}" data-k="${esc(i.k)}"><span class="st"></span><div><b>${esc(i.title)}</b><small>${esc(i.artist)}</small></div><button class="go">Play now</button></div>`).join('');
  }
  function tick(t) {
    $('#nPos').textContent = fmt(t.pos); $('#nRem').textContent = '-' + fmt(t.len - t.pos);
    $('#nBar').style.width = t.len ? `${Math.min(100, (t.pos / t.len) * 100)}%` : '0';
    $('#nSched').textContent = t.sched || '';
    document.body.classList.toggle('ducked', !!t.ducked);
    if (!volDrag && S) { $('#vol').value = t.master; $('#volOut').textContent = `${t.master > 0 ? '+' : ''}${t.master} dB`; }
  }
  $('#bPlay').onclick = () => send({ cmd: 'toggle' });
  $('#bNext').onclick = () => send({ cmd: 'next' });
  $('#bFade').onclick = () => send({ cmd: 'fade' });
  $('#bStop').onclick = () => send({ cmd: 'stop' });
  const tb = $('#bTalk');
  tb.addEventListener('pointerdown', (e) => { e.preventDefault(); tb.classList.add('on'); send({ cmd: 'talk', on: true }); });
  const up = () => { tb.classList.remove('on'); send({ cmd: 'talk', on: false }); };
  tb.addEventListener('pointerup', up); tb.addEventListener('pointercancel', up); tb.addEventListener('pointerleave', up);
  const vol = $('#vol');
  vol.addEventListener('pointerdown', () => { volDrag = true; });
  vol.addEventListener('input', () => { $('#volOut').textContent = `${+vol.value > 0 ? '+' : ''}${vol.value} dB`; send({ cmd: 'vol', db: +vol.value }); });
  vol.addEventListener('change', () => { volDrag = false; });
  $('#list').onchange = (e) => { selK = null; send({ cmd: 'list', id: e.target.value }); };
  $('#items').onclick = (e) => {
    const r = e.target.closest('.it'); if (!r) return;
    if (e.target.closest('.go')) { send({ cmd: 'play-item', listId: S.listId, k: r.dataset.k }); selK = null; return; }
    selK = selK === r.dataset.k ? null : r.dataset.k; render();
  };
  connect();
})();
