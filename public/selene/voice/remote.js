// Phone/tablet remote for Selene Voice, served by the computer running the app.
/* global document, location, WebSocket */
(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const k = new URLSearchParams(location.search).get('k') || '';
  let ws = null; let st = null;
  function connect() {
    ws = new WebSocket(`ws://${location.host}/ws?k=${encodeURIComponent(k)}`);
    ws.onopen = () => { $('#conn').textContent = 'Connected'; $('#conn').className = 'ok'; };
    ws.onclose = () => { $('#conn').textContent = 'Reconnecting…'; $('#conn').className = ''; setTimeout(connect, 1500); };
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.t === 'state') { st = m.s; render(); } };
  }
  const send = (cmd, args = []) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ cmd, args })); if (navigator.vibrate) navigator.vibrate(10); };
  function render() {
    if (!st) return;
    $('#name').textContent = st.name || 'Selene Voice';
    const t = $('#tally');
    t.className = 'tally' + (st.talking ? ' live' : st.playing ? ' play' : '');
    t.textContent = st.talking ? 'ON AIR' : st.playing ? 'PLAYING' : 'READY';
    $('#nowTxt').textContent = st.playing ? `${st.playing.num} · ${st.playing.name}` : st.talking ? 'God mic' : 'Ready';
    $('#next').innerHTML = st.next ? `Next <b>${esc(st.next.time)}</b> ${esc(st.next.name)}` : '';
    $('#talk').classList.toggle('on', !!st.latched);
    let g = null; let h = '';
    for (const a of st.anns || []) {
      if ((a.group || '') !== g) { g = a.group || ''; if (g) h += `<div class="g">${esc(g)}</div>`; }
      h += `<button class="a${st.playing && st.playing.num === a.num ? ' on' : ''}" data-n="${esc(a.num)}" style="--c:${esc(a.color || '#3a3e47')}"><small>${esc(a.num)} · ${a.kind === 'tts' ? 'SPEECH' : 'AUDIO'}</small>${esc(a.name)}</button>`;
    }
    $('#list').innerHTML = h || '<div class="g">No announcements yet</div>';
  }
  $('#list').addEventListener('click', (e) => { const b = e.target.closest('.a'); if (b) send('play', [b.dataset.n]); });
  $('#sayForm').addEventListener('submit', (e) => { e.preventDefault(); const v = $('#say').value.trim(); if (v) { send('say', [v]); $('#say').value = ''; } });
  $('#chime').addEventListener('click', () => send('chime'));
  $('#talk').addEventListener('click', () => send('talk', [st && st.latched ? 'off' : 'on']));
  $('#stop').addEventListener('click', () => send('stop'));
  connect();
})();
