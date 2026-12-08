#!/usr/bin/env python3
# Writes the redesigned pages into public/. Run: python3 site.py <repo>/public
import sys, os
OUT = sys.argv[1]

LOGO = '<svg width="30" height="30" viewBox="0 0 48 48" aria-hidden="true"><g transform="translate(-2.75 0)"><rect x="5" y="9" width="28" height="30" rx="7" fill="#ffb224"/><path d="M15 18l10 6-10 6z" fill="#0c0d0f"/><path d="M38 16a10 10 0 0 1 0 16M43 11a17 17 0 0 1 0 26" fill="none" stroke="#ffb224" stroke-width="3" stroke-linecap="round"/></g></svg>'
NAV = [('Apps', '/apps/'), ('Hub', '/hub/'), ('Helios', '/helios/'), ('Free tools', '/tools/')]

def page(path, title, desc, body, active=None, extra_head='', script='', canonical=None, og_image='/media/home-switcher.jpg'):
    nav = ''.join(f'<a href="{h}"{" aria-current=\"page\"" if n == active else ""}>{n}</a>' for n, h in NAV)
    url = 'https://showcallerstudio.com' + (canonical or path)
    html = f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{title}</title>
<meta name="description" content="{desc}">
<link rel="canonical" href="{url}">
<meta property="og:type" content="website">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{desc}">
<meta property="og:url" content="{url}">
<meta property="og:image" content="https://showcallerstudio.com{og_image}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#000000">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sora:wght@300;400;600;700&family=Inter:wght@300;400;500;600&family=JetBrains+Mono:wght@500;700&display=swap">
<link rel="stylesheet" href="/site.css?v=2">
{extra_head}</head>
<body>
<header class="site-top">
  <div class="wrap">
    <a class="brand" href="/" aria-label="Showcaller Studio home">{LOGO}<span class="lock"><span class="name">Showcaller</span><span class="studio">Studio</span></span></a>
    <nav aria-label="Main">{nav}<a class="cta" href="/#demo">Book a demo</a></nav>
  </div>
</header>
<main>
{body}
</main>
<footer class="site-foot">
  <div class="wrap">
    <div class="cols">
      <div><a class="brand" href="/" aria-label="Showcaller Studio home">{LOGO}<span class="lock"><span class="name">Showcaller</span><span class="studio">Studio</span></span></a><p>Live production software from Gotham Media House, Pearl River, New York.</p></div>
      <div><b>Products</b><a href="/switcher/">Switcher</a><a href="/multiview/">Multiview</a><a href="/screens/">Screens</a><a href="/helios/">Helios</a><a href="/apps/">All apps</a></div>
      <div><b>Support</b><a href="/hub/">Showcaller Hub</a><a href="/tools/">Free tools</a><a href="/feedback/">Feedback</a><a href="/licenses/">Licenses</a></div>
      <div><b>Company</b><a href="https://gothammediahouse.com" rel="noopener">Gotham Media House</a><a href="/#demo">Book a demo</a><a href="/refund-policy/">Refund policy</a><a href="/backtime/">Backtime</a></div>
    </div>
    <p class="tm">© 2026 Gotham Media House. NDI® is a registered trademark of Vizrt NDI AB (<a href="https://ndi.video" target="_blank" rel="noopener">ndi.video</a>). Other product and company names on this site are trademarks of their owners. Gotham Media House and Showcaller aren't affiliated with, or endorsed by, them.</p>
  </div>
</footer>
{script}</body>
</html>
'''
    full = os.path.join(OUT, path.strip('/'), 'index.html') if path != '/' else os.path.join(OUT, 'index.html')
    os.makedirs(os.path.dirname(full), exist_ok=True)
    open(full, 'w').write(html)

def icon(name, size, cls=''):
    return f'<img{" class=\"" + cls + "\"" if cls else ""} src="/media/apps/{name}.png?v=2" alt="" width="{size}" height="{size}">'

# ------------------------------------------------------------------ home
CONTACT_JS = '''<script>
  // contact form: posted to /api/contact (contact.js, sent with Resend), same as the Screens page's demo form
  (function () {
    var form = document.getElementById('contactForm'), started = Date.now();
    form.onsubmit = async function (e) {
      e.preventDefault();
      var msg = document.getElementById('formMsg'), btn = document.getElementById('formBtn');
      var d = Object.fromEntries(new FormData(form));
      msg.className = '';
      if (!d.name.trim() || !d.message.trim()) { msg.className = 'bad'; msg.textContent = 'Add your name and a line about your show.'; return; }
      if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(d.email.trim())) { msg.className = 'bad'; msg.textContent = 'That email doesn\\u2019t look right.'; return; }
      d.plan = 'Home page enquiry'; d.ms = Date.now() - started;
      btn.disabled = true; msg.textContent = 'Sending\\u2026';
      try {
        var r = await fetch('/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d) });
        var j = await r.json().catch(function () { return {}; });
        if (!r.ok) throw new Error(j.error || 'It didn\\u2019t send.');
        form.hidden = true; document.getElementById('formSent').hidden = false;
      } catch (err) {
        msg.className = 'bad'; msg.textContent = (err.message || 'It didn\\u2019t send.') + ' Please try again in a minute.';
      } finally { btn.disabled = false; }
    };
  })();
</script>
'''
HASH_JS = '''<script>
  // Links made before Screens had its own page (the app's "Get in touch", old emails) point at sections
  // of the old home page: send them to the same section on /screens/. #contact and #demo stay: the home page has its own form.
  (function () { var h = location.hash.slice(1); if (h === 'contact') location.replace('#demo'); if (/^(pricing|types|features|questions|top)$/.test(h)) location.replace('/screens/#' + h); })();
</script>
'''
HOME_CSS = '''<style>
.h-hero { text-align: center; padding: 104px 0 0; }
.h-hero h1 { font-size: clamp(48px, 7.4vw, 100px); line-height: 1.02; margin-top: 18px; }
.h-hero .lede { margin: 26px auto 0; text-align: center; max-width: 780px; }
.links { display: flex; gap: 40px; justify-content: center; flex-wrap: wrap; margin-top: 30px; }
.h-hero .shot { margin-top: 64px; box-shadow: 0 60px 120px -40px rgba(255, 178, 36, .25); }
.iconrow { display: flex; justify-content: center; gap: 18px; flex-wrap: wrap; margin-top: 56px; }
.iconrow a { animation: rise .9s cubic-bezier(.2, .7, .2, 1) both; }
.iconrow a:hover { transform: translateY(-4px); opacity: 1; transition: transform .2s; }
.iconrow img { width: 72px; height: 72px; display: block; }
.feats { display: flex; flex-direction: column; gap: 120px; }
.feat { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr); gap: 64px; align-items: center; }
.feat.flip .ftxt { order: 2; }
.feat .ftxt { display: flex; flex-direction: column; gap: 18px; }
.feat h2 { font-size: clamp(38px, 4.4vw, 58px); line-height: 1.04; }
.feat .lede { font-size: 19px; }
.feat .links { justify-content: flex-start; margin-top: 6px; gap: 28px; }
.feat .more { font-size: 17px; }
.spectabs { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 44px; }
.spectabs button { display: flex; align-items: center; gap: 10px; padding: 8px 18px 8px 8px; border-radius: 999px; border: 1px solid var(--line); background: transparent; color: var(--soft); font: 500 15px var(--body); cursor: pointer; }
.spectabs button img { width: 28px; height: 28px; }
.spectabs button[aria-selected="true"] { background: #1d1d1f; color: var(--ink); border-color: #3a3a3d; }
.rise { animation: rise 1.1s cubic-bezier(.2, .7, .2, 1) both; }
.rise.d2 { animation-delay: .25s; }
@keyframes rise { from { opacity: 0; transform: translateY(30px); } to { opacity: 1; transform: none; } }
.stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); margin-top: 120px; }
.stats div { padding: 34px 24px; }
.stats div + div { border-left: 1px solid var(--line); }
.stats b { display: block; font: 300 48px/1.1 var(--display); letter-spacing: -.03em; }
.stats span { color: var(--soft); font-size: 15px; }
.band { padding: 120px 0 0; text-align: center; }
.band h2 { font-size: clamp(42px, 5.6vw, 76px); line-height: 1.04; margin-top: 16px; }
.band .lede { margin: 22px auto 0; text-align: center; }
.band .shot { margin-top: 56px; aspect-ratio: 1200 / 560; object-fit: cover; }
.sec { padding: 130px 0 0; }
.sec .head { display: flex; justify-content: space-between; align-items: flex-end; gap: 20px; flex-wrap: wrap; margin-bottom: 36px; }
.sec h2 { font-size: clamp(36px, 4vw, 52px); line-height: 1.05; }
.family { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
.family a { background: var(--paper); border-radius: 6px; padding: 30px 28px; display: flex; flex-direction: column; gap: 10px; min-height: 250px; text-decoration: none; transition: background .2s; }
.family a:hover { background: #18191c; opacity: 1; }
.family b { font: 600 21px var(--display); letter-spacing: -.01em; margin-top: 10px; }
.family p { color: var(--soft); font-size: 15px; line-height: 1.5; }
.family .foot { margin-top: auto; display: flex; justify-content: space-between; align-items: center; }
.family .foot .more { font-size: 15px; }
.ver { font: 500 12px var(--mono); color: #6e6e73; }
.specs { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr); gap: 80px; }
.specs table td:first-child { color: var(--soft); width: 230px; }
table.t { border-collapse: collapse; width: 100%; font-size: 15px; }
table.t td, table.t th { padding: 15px 14px 15px 0; border-top: 1px solid var(--line); text-align: left; vertical-align: top; }
table.t th { font: 500 12px var(--mono); letter-spacing: .1em; text-transform: uppercase; color: var(--muted); border-top: 0; padding-bottom: 12px; }
.matrix td:not(:first-child), .matrix th:not(:first-child) { text-align: center; }
.dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; background: var(--amber); }
.no { display: inline-block; width: 10px; height: 2px; background: #3a3a3d; vertical-align: middle; }
.rel td:nth-child(2) { font-family: var(--mono); color: var(--amber); }
.status { font: 500 12px var(--mono); letter-spacing: .06em; }
.status.ok { color: #7ee0a1; } .status.test { color: var(--amber); }
.scroll { overflow-x: auto; }
.onair { position: relative; margin-top: 140px; min-height: 640px; background: url(/media/gotham-set.jpg) center / cover; display: flex; align-items: center; }
.onair::before { content: ""; position: absolute; inset: 0; background: linear-gradient(90deg, rgba(0,0,0,.9), rgba(0,0,0,.2) 70%); }
.onair .wrap { position: relative; width: 100%; display: flex; flex-direction: column; gap: 18px; }
.onair h2 { font-size: clamp(40px, 4.6vw, 60px); line-height: 1.05; max-width: 640px; }
.onair .lede { max-width: 520px; color: #d2d2d7; }
.demo .wrap { display: flex; flex-wrap: wrap; gap: 64px; padding-top: 130px; padding-bottom: 130px; }
.demo .intro { flex: 1 1 380px; min-width: 0; display: flex; flex-direction: column; gap: 16px; }
.demo h2 { font-size: clamp(40px, 4.6vw, 60px); line-height: 1.05; }
.demo .form { flex: 1.2 1 460px; min-width: 0; }
.sent { flex: 1.2 1 460px; font-size: 18px; }
@media (max-width: 1000px) { .feat, .feat.flip { grid-template-columns: minmax(0, 1fr); gap: 32px; } .feat.flip .ftxt { order: 0; } .family { grid-template-columns: repeat(2, minmax(0, 1fr)); } .specs { grid-template-columns: minmax(0, 1fr); gap: 32px; } }
@media (max-width: 640px) {
  .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); margin-top: 72px; }
  .stats div:nth-child(3) { border-left: 0; } .stats div:nth-child(n+3) { border-top: 1px solid var(--line); }
  .stats b { font-size: 36px; }
  .family { grid-template-columns: minmax(0, 1fr); }
  .h-hero { padding-top: 64px; } .iconrow { gap: 10px; margin-top: 40px; } .iconrow img { width: 48px; height: 48px; } .feats { gap: 80px; } .sec, .band { padding-top: 88px; }
  .specs table td:first-child { width: 120px; }
  .onair { min-height: 520px; }
}
</style>
'''
FAMILY = [('switcher', 'Showcaller Switcher', 'Two M/E NDI production switcher with keys, media players, audio and recording.', '/switcher/'),
 ('multiview', 'Showcaller Multiview', 'Every NDI camera in one window, with PTZ control, streams and ATEM control.', '/multiview/'),
 ('studio', 'Showcaller Screens', 'Video, stills, cameras and graphics on every monitor, LED wall and projector.', '/screens/'),
 ('replay', 'Showcaller Replay', 'Records every NDI source and plays any moment back as an instant replay.', '/apps/#replay'),
 ('iso', 'Showcaller ISO', 'Every NDI source to its own file at the same time, ready for the edit.', '/apps/#iso'),
 ('graphics', 'Showcaller Graphics', 'Lower thirds, full screens, tickers and a bug, out over NDI with transparency.', '/apps/#graphics'),
 ('timer', 'Showcaller Timer', 'Stage timer and confidence monitor, run from a phone with a running order.', '/apps/#timer'),
 ('intercom', 'Showcaller Helios', 'Crew intercom: party lines, IFB, cue lights and tally, on panels and phones.', '/helios/')]
import json as _json
REL = _json.load(open(os.path.join(OUT, 'hub', 'releases.json')))['apps']
def short(v): return '.'.join(v.split('.')[:2])
fam = ''.join(f'<a href="{h}">{icon(k, 56)}<b>{n}</b><p>{d}</p><span class="foot"><span class="more">Learn more ›</span><span class="ver" data-v="{k}">v{short(REL[k]["version"])}</span></span></a>' for k, n, d, h in FAMILY)
SPEC_TABS = [
 ('switcher', 'Switcher', '/switcher/', 'Built for NDI production. In testing now on Mac and Windows (PC).', [
  ('Mix effects', '2 M/Es, with M/E 2 as a source on M/E 1'), ('Inputs', '8 on screen at a time, up to 20 with SHIFT: NDI, capture cards, clips and stills'),
  ('Keys', 'A key on each M/E (picture in picture, luma or chroma) and 2 downstream keys'), ('Transitions', 'Mix, dip and 7 wipe patterns, with your own rates. Fade to black'),
  ('Media players', '2, each with a pool of clips and stills, loop and auto play'), ('Outputs', 'Program, clean feed and 4 aux buses, each its own NDI feed'),
  ('Recording', 'Program to ProRes or H.264 with timecode'), ('Control', 'On-screen panel, Stream Deck, Companion, hardware panels and an iPad remote')]),
 ('multiview', 'Multiview', '/multiview/', 'Free for Mac and Windows (PC). Pro comes with a Showcaller Screens license.', [
  ('Layouts', 'Nine, from one big picture to a 4×4 grid'), ('Sources', 'NDI and NDI HX cameras, plus SRT, RTMP, RTSP, HLS and YouTube streams'),
  ('PTZ', 'Joystick pan and tilt, zoom, focus and presets, from the tile'), ('Audio', 'A meter on every camera, and listen to any one'),
  ('ATEM (Pro)', 'Program and preview from the tiles: cut, auto, fade to black and tally'), ('Remote viewing', 'Tailscale and invite codes, and a page for phones')]),
 ('studio', 'Screens', '/screens/', 'Every screen on the set from one page. 14-day free trial.', [
  ('Shows', 'Monitors, LED walls, projection mapping, signage and multiviewers'), ('Sources', 'Video, stills, playlists, live cameras, capture cards, app windows, web pages, clocks and text'),
  ('Running the show', 'Looks and a cue list with GO, fades and timed cues'), ('Control', 'A control page on any laptop, tablet or phone, Stream Deck, Companion, OSC and MIDI'),
  ('Follows', 'ATEM, vMix and OBS, so looks can follow the switcher'), ('Safety', 'Blackout key, undo, automatic recovery and daily backups')]),
]
tabs = ''.join(f'<button type="button" role="tab" id="t-{k}" aria-controls="p-{k}" aria-selected="{"true" if i == 0 else "false"}">{icon(k, 28)}{n}</button>' for i, (k, n, *_) in enumerate(SPEC_TABS))
panels = ''.join(f'<div class="specs" role="tabpanel" id="p-{k}" aria-labelledby="t-{k}"{"" if i == 0 else " hidden"}><div><h2>Showcaller<br>{n}</h2><p class="lede" style="font-size:17px;margin-top:20px">{note}</p><a class="more" href="{h}" style="display:inline-block;margin-top:22px">Everything it does ›</a></div><table class="t">{"".join(f"<tr><td>{a}</td><td>{b}</td></tr>" for a, b in rows)}</table></div>' for i, (k, n, h, note, rows) in enumerate(SPEC_TABS))
TABS_JS = '''<script>
  // tech specs: one tab per app
  (function () {
    var tabs = [].slice.call(document.querySelectorAll('.spectabs [role=tab]'));
    tabs.forEach(function (t, i) {
      t.onclick = function () { tabs.forEach(function (x) { var on = x === t; x.setAttribute('aria-selected', on); document.getElementById(x.getAttribute('aria-controls')).hidden = !on; }); };
      t.onkeydown = function (e) { var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { var n = tabs[(i + d + tabs.length) % tabs.length]; n.focus(); n.click(); } };
    });
  })();
</script>
'''
COLS = ['Multiview', 'Multiview Pro', 'Switcher', 'Screens', 'Replay']
ROWS = [('NDI and NDI HX sources', [1, 1, 1, 1, 1]), ('PTZ camera control', [1, 1, 0, 0, 0]), ('ATEM switcher control and tally', [0, 1, 0, 0, 0]),
 ('SRT, RTMP and YouTube streams in', [1, 1, 0, 0, 0]), ('M/Es, keys and transitions', [0, 0, 1, 0, 0]), ('Monitors, LED walls and projectors', [0, 0, 0, 1, 0]),
 ('Records to disk', [0, 0, 1, 0, 1]), ('Instant replay', [0, 0, 0, 0, 1]), ('Mac and Windows (PC)', [1, 1, 1, 1, 1]), ('Free', [1, 0, 0, 0, 0])]
matrix = '<tr><th>Feature</th>' + ''.join(f'<th>{c}</th>' for c in COLS) + '</tr>' + ''.join(f'<tr><td>{r}</td>' + ''.join(f'<td>{"<span class=dot aria-label=Yes></span>" if v else "<span class=no aria-label=No></span>"}</td>' for v in vs) + '</tr>' for r, vs in ROWS)
RELS = [('studio', 'Showcaller Screens', 'Released'), ('switcher', 'Showcaller Switcher', 'In testing'), ('multiview', 'Showcaller Multiview', 'Released'), ('replay', 'Showcaller Replay', 'Released'),
 ('iso', 'Showcaller ISO', 'Released'), ('timer', 'Showcaller Timer', 'Released'), ('intercom', 'Showcaller Helios', 'In testing'), ('hub', 'Showcaller Hub', 'Released')]
def plats(k): b = REL[k]['builds']; return ' · '.join(x for x, y in [('Mac', 'mac-arm64'), ('Windows', 'win-x64')] if y in b)
rel = ''.join(f'<tr><td><span style="display:flex;align-items:center;gap:12px">{icon(k, 28)}{n}</span></td><td data-v="{k}" data-full="1">{REL[k]["version"]}</td><td data-p="{k}">{plats(k)}</td><td><span class="status {"ok" if st == "Released" else "test"}">{st.upper()}</span></td></tr>' for k, n, st in RELS)
REL_JS = '''<script>
  // versions and platforms come from the same list the Hub reads, so they follow each new release
  fetch('/hub/releases.json').then((r) => r.json()).then((j) => {
    const apps = j.apps || {};
    document.querySelectorAll('[data-v]').forEach((el) => { const a = apps[el.dataset.v]; if (!a) return; el.textContent = el.dataset.full ? a.version : 'v' + a.version.split('.').slice(0, 2).join('.'); });
    document.querySelectorAll('[data-p]').forEach((el) => { const a = apps[el.dataset.p]; if (!a || !a.builds) return; el.textContent = [['Mac', 'mac-arm64'], ['Windows', 'win-x64']].filter(([, k]) => a.builds[k]).map(([n]) => n).join(' · '); });
  }).catch(() => {});
</script>
'''
HERO_ICONS = [('multiview', '/multiview/'), ('switcher', '/switcher/'), ('studio', '/screens/'), ('replay', '/apps/#replay'), ('iso', '/apps/#iso'), ('graphics', '/apps/#graphics'),
 ('playback', '/apps/#playback'), ('stream', '/apps/#stream'), ('timer', '/apps/#timer'), ('testkit', '/apps/#testkit'), ('meters', '/apps/#meters'), ('intercom', '/helios/')]
hero_icons = ''.join(f'<a href="{h}" style="animation-delay:{0.15 + i * 0.05:.2f}s">{icon(k, 72)}</a>' for i, (k, h) in enumerate(HERO_ICONS))
FEATS = [('Showcaller Multiview · Free', 'Every camera.<br>One window.', 'See every NDI camera on the network, steer PTZ cameras from the tile, and switch an ATEM from the multiviewer.', '/multiview/', 'Download free ›', '/multiview/#download', '/media/apps/multiview.jpg', 'Showcaller Multiview showing three cameras', 1200, 750),
 ('Showcaller Screens', 'Every screen on the set.<br>One page.', 'Video, stills, cameras and graphics on monitors, LED walls and projectors, run from any laptop, tablet or phone.', '/screens/', 'Start a free trial ›', '/screens/#pricing', '/media/home-screens.jpg', 'Showcaller Screens running the screens on a set', 1440, 900),
 ('Showcaller Switcher · In testing', 'Two M/Es.<br>No truck.', 'Keys, media players, audio and recording for NDI shows, cut from a hardware-style panel on one computer.', '/switcher/', 'Try the test build ›', '/switcher/#try', '/media/apps/switcher.jpg', 'Showcaller Switcher control panel', 1200, 750),
 ('Showcaller Replay and ISO', 'Every angle.<br>On disk.', 'Record every NDI source to its own file, and put any moment back on air as an instant replay.', '/apps/#replay', 'See Replay and ISO ›', '/apps/#iso', '/media/home-replay.jpg', 'Showcaller Replay recording two cameras of a talk show', 1200, 750)]
feats = ''.join(f'''<div class="feat{" flip" if i % 2 else ""}"><div class="ftxt"><div class="label">{l}</div><h2>{h}</h2><p class="lede">{d}</p><div class="links"><a class="more" href="{u}">Learn more ›</a><a class="more" href="{u2}">{c}</a></div></div><img class="shot" src="{img}" alt="{alt}" width="{w}" height="{hh}" loading="lazy"></div>''' for i, (l, h, d, u, c, u2, img, alt, w, hh) in enumerate(FEATS))
home = f'''<section class="h-hero">
  <div class="wrap rise">
    <div class="label">Showcaller Studio · by Gotham Media House</div>
    <h1>The control room.<br>In software.</h1>
    <p class="lede">Switching, multiview, screens, replay, graphics, timing and crew comms: fifteen apps for live shows, installed and licensed in one place by Showcaller Hub.</p>
    <div class="links"><a class="more" href="/apps/">See every app ›</a><a class="more" href="/hub/">Get Showcaller Hub ›</a></div>
  </div>
  <div class="wrap"><nav class="iconrow" aria-label="Apps">{hero_icons}</nav></div>
  <div class="wrap rise d2"><img class="shot" src="/media/home-switcher.jpg" alt="A Gotham Media House talk show on the control room multiview" width="1440" height="810"></div>
  <div class="wrap"><div class="stats"><div><b>15</b><span>apps for live shows</span></div><div><b>NDI</b><span>native, end to end</span></div><div><b>Mac + PC</b><span>Apple silicon and Windows</span></div><div><b>1 Hub</b><span>installs, updates and keys</span></div></div></div>
</section>
<section class="sec">
  <div class="wrap">
    <div class="head"><h2>The Showcaller family</h2><a class="more" href="/apps/">See every app ›</a></div>
    <div class="family">{fam}</div>
  </div>
</section>
<section class="sec">
  <div class="wrap feats">{feats}</div>
</section>
<section class="sec" id="specs">
  <div class="wrap">
    <div class="head"><div><div class="label">Tech specs</div></div></div>
    <div class="spectabs" role="tablist" aria-label="Tech specs">{tabs}</div>
    {panels}
  </div>
</section>
<section class="sec" id="compare">
  <div class="wrap">
    <div class="head"><div><div class="label">Compare</div><h2 style="margin-top:12px">Which app does what</h2></div><a class="more" href="/apps/">All apps ›</a></div>
    <div class="scroll"><table class="t matrix">{matrix}</table></div>
    <p class="small" style="margin-top:16px">Multiview Pro comes with a Showcaller Screens license.</p>
  </div>
</section>
<section class="sec" id="releases">
  <div class="wrap">
    <div class="head"><div><div class="label">Downloads</div><h2 style="margin-top:12px">Current releases</h2></div><a class="more" href="/hub/">Get them all with Showcaller Hub ›</a></div>
    <div class="scroll"><table class="t rel"><tr><th>Product</th><th>Version</th><th>Platforms</th><th>Status</th></tr>{rel}</table></div>
  </div>
</section>
<section class="onair">
  <div class="wrap">
    <div class="label">On air with Gotham Media House</div>
    <h2>Made on our own shows, before it’s on yours.</h2>
    <p class="lede">Every Showcaller app runs live on Gotham Media House productions first: talk shows, podcasts and corporate stages in Pearl River, New York.</p>
    <a class="more" href="#demo">Book a demo ›</a>
  </div>
</section>
<section class="demo" id="demo">
  <div class="wrap">
    <div class="intro">
      <div class="label">Book a demo</div>
      <h2>See it on your set.</h2>
      <p class="lede" style="font-size:18px">Tell us what you’re running and we’ll show you how the apps fit together.</p>
    </div>
    <form class="form" id="contactForm" novalidate>
      <label>Your name<input name="name" autocomplete="name" required maxlength="120"></label>
      <label>Email<input name="email" type="email" autocomplete="email" required maxlength="200"></label>
      <label>Company or production<input name="company" autocomplete="organization" maxlength="160"></label>
      <label>Phone (optional)<input name="phone" type="tel" autocomplete="tel" maxlength="40"></label>
      <label class="full">What’s your show?<textarea name="message" required maxlength="5000" placeholder="For example: a three-camera talk show with an LED wall, crew comms for six and ISO recordings"></textarea></label>
      <label class="hp" aria-hidden="true">Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label>
      <div class="full btns" style="align-items:center"><button type="submit" class="btn amber" id="formBtn">Send</button><span id="formMsg" class="msg" role="status" aria-live="polite"></span></div>
    </form>
    <div class="sent" id="formSent" hidden><b>Thanks, we’ve got it.</b><br><span class="small">We’ll reply to the email you gave, usually within one working day.</span></div>
  </div>
</section>'''
page('/', 'Showcaller Studio · The control room in software', 'Showcaller Studio is live production software from Gotham Media House: a broadcast switcher, a free NDI multiviewer, screens, replay, graphics, timing and the Helios intercom, installed and licensed in one place by Showcaller Hub.',
     home, extra_head=HASH_JS + HOME_CSS, script=CONTACT_JS + REL_JS + TABS_JS)

# ------------------------------------------------------------------ apps
APPS_CSS = '''<style>
.apps-hero { background: #000; padding: 96px 0 0; overflow: hidden; }
.apps-hero .wrap { display: flex; flex-direction: column; gap: 22px; }
.apps-hero h1 { font-size: clamp(56px, 9vw, 120px); line-height: .92; letter-spacing: -0.05em; }
.apps-hero .lede { color: var(--soft); }
.jump { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 8px; }
.jump a { display: flex; align-items: center; gap: 10px; background: #1d1d1f; color: var(--ink); text-decoration: none; font-weight: 500; font-size: 15px; padding: 8px 16px 8px 8px; border-radius: 999px; }
.jump a img { width: 34px; height: 34px; }
.iconrow { display: flex; gap: 18px; margin-top: 36px; padding: 12px 0 56px; flex-wrap: nowrap; overflow: hidden; }
.iconrow img { width: 96px; height: 96px; flex: none; animation: float 4.5s ease-in-out infinite; }
@keyframes float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-10px); } }
.gsec { padding: 96px 0 24px; scroll-margin-top: 0; }
.gsec .ghead { display: flex; align-items: center; gap: 24px; margin-bottom: 36px; }
.gsec .ghead img { width: 104px; height: 104px; flex: none; }
.gsec .ghead h2 { font-size: clamp(40px, 5vw, 60px); line-height: 1.05; }
.gsec .ghead p { font-size: 19px; color: var(--soft); margin-top: 8px; }
.showcase { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px; }
.app { background: var(--paper); border: 1px solid var(--line); border-radius: 10px; overflow: hidden; display: flex; flex-direction: column; scroll-margin-top: 24px; transition: transform .25s ease, box-shadow .25s ease; }
.app:hover { transform: translateY(-4px); box-shadow: 0 24px 40px -24px rgba(0,0,0,.45); }
.app .pic { position: relative; aspect-ratio: 16 / 10; background: var(--tint); border-bottom: 1px solid var(--line); overflow: hidden; display: grid; place-items: center; }
.app .pic > img.shotimg { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: top left; transition: transform .6s ease; }
.app:hover .pic > img.shotimg { transform: scale(1.03); }
.app .pic > img.big { width: 46%; max-width: 220px; height: auto; filter: drop-shadow(0 26px 30px rgba(0,0,0,.35)); animation: float 5s ease-in-out infinite; }
.app .body { position: relative; padding: 44px 28px 28px; display: flex; flex-direction: column; gap: 10px; flex: 1; }
.app .body > img.ic { position: absolute; top: -36px; left: 24px; width: 72px; height: 72px; filter: drop-shadow(0 8px 12px rgba(0,0,0,.25)); }
.app .body .badge { position: absolute; top: 18px; right: 22px; }
.app h3 { font-size: 30px; letter-spacing: -0.03em; }
.app p { color: var(--soft); font-size: 16.5px; }
.app .more { font-size: 14px; color: var(--muted); margin-top: auto; padding-top: 6px; }
.app .go { font-weight: 500; text-decoration: none; margin-top: 4px; align-self: flex-start; color: var(--amber); }
.app.wide { grid-column: 1 / -1; flex-direction: row; }
.app.wide .pic { flex: 1.35 1 0; aspect-ratio: auto; min-height: 380px; border-bottom: 0; border-right: 1px solid var(--line); }
.app.wide .body { flex: 1 1 0; padding: 40px 36px; justify-content: center; }
.app.wide .body > img.ic { position: static; width: 88px; height: 88px; margin-bottom: 6px; }
.app.wide h3 { font-size: 40px; }
.app.nopic .body > img.ic { display: none; }
.app.nopic .body { padding-top: 30px; }
.app.wide.nopic .pic { min-height: 300px; }
.license { padding: 96px 0 112px; }
.license h2 { font-size: clamp(40px, 5vw, 56px); margin: 12px 0 32px; }
.license .grid3 > div { border-top: 1px solid var(--line); padding-top: 20px; display: flex; flex-direction: column; gap: 10px; }
.license h3 { font-size: 24px; }
.license p { color: var(--soft); }
@media (max-width: 900px) {
  .app.wide { flex-direction: column; }
  .app.wide .pic { flex: none; min-height: 0; aspect-ratio: 16 / 10; border-right: 0; border-bottom: 1px solid var(--line); }
  .app.wide.nopic .pic { min-height: 0; }
  .app.wide .body > img.ic { position: absolute; width: 72px; height: 72px; }
  .app.wide .body { padding: 44px 28px 28px; }
  .app.wide h3 { font-size: 30px; }
}
@media (max-width: 640px) {
  .showcase { grid-template-columns: minmax(0, 1fr); }
  .gsec { padding-top: 64px; }
  .gsec .ghead img { width: 72px; height: 72px; }
  .gsec .ghead { flex-direction: column; align-items: flex-start; gap: 14px; }
  .apps-hero { padding-top: 56px; }
  .apps-hero h1 { font-size: 50px; }
  .iconrow img { width: 64px; height: 64px; }
}
</style>
'''
# app: (id, icon, name, badge, text, footnote, screenshot or None, page or None)
G = [
 ('cameras', 'Cameras and switching', 'Seeing, steering and cutting the cameras.', 'var(--blue)', '#0c1730', [
  ('multiview', 'multiview', 'Multiview', 'Free + Pro', 'An NDI multiviewer. Every camera on the network in one window, with PTZ control, streams, and a page for phones.', 'Pro, with a Screens license: ATEM switcher control and tally.', '/media/apps/multiview.jpg', '/multiview/'),
  ('switcher', 'switcher', 'Switcher', 'In testing', 'A two M/E NDI production switcher with keys, audio, media players and recording, plus hardware panels.', 'Paid when it’s out, with a 14-day free trial.', '/media/apps/switcher.jpg', '/switcher/'),
  ('ndiwebcam', 'ndiwebcam', 'Webcam', 'Free', 'Turns a webcam, USB capture device or screen into an NDI® source on the network.', 'Mac now, Windows (PC) coming soon.', '/media/apps/ndiwebcam.jpg', None)]),
 ('screens', 'Screens and playback', 'What the audience sees on the set.', 'var(--gold)', '#241a06', [
  ('studio', 'studio', 'Screens', 'Paid', 'Every screen on your set from one page: video, stills, cameras and graphics on monitors, LED walls and projectors, with looks and GO.', '14-day free trial. The license also unlocks Paint.', '/media/home-screens.jpg', '/screens/'),
  ('playback', 'playback', 'Playback', 'In testing', 'Plays video, stills and sound from cue lists, out to NDI with transparency, and to SDI through a display output and a converter.', 'Paid when it’s out, with a 14-day free trial.', '/media/apps/playback.jpg', None),
  ('graphics', 'graphics', 'Graphics', 'In testing', 'Lower thirds, full screens, tickers and a bug, out over NDI with transparency (or fill and key). Runs on its own or from a Backtime rundown.', 'Paid when it’s out, with a 14-day free trial.', None, None),
  ('paint', 'paint', 'Paint', 'With Screens', 'Colour and brightness for the screens on set, from a phone, iPad or laptop, with a live picture, scopes and test patterns.', 'Comes with a Showcaller Screens license (the same key). Mac and Windows (PC).', None, None)]),
 ('recording', 'Recording and replay', 'Every source on disk, and the moment back on air.', 'var(--violet)', '#191030', [
  ('replay', 'replay', 'Replay', 'Paid', 'Records every NDI source on the show and plays any of them back as an instant replay.', '14-day free trial.', '/media/home-replay.jpg', None),
  ('iso', 'iso', 'ISO', 'Paid', 'Records every NDI source to its own file at the same time, ready for the edit.', '14-day free trial.', '/media/apps/iso.jpg', None),
  ('stream', 'stream', 'Stream', 'In testing', 'One NDI source, screen or camera out to YouTube, Facebook, Twitch, any RTMP server and SRT at once, with a slate, a recording and automatic reconnects.', 'Paid when it’s out, with a 14-day free trial.', None, None)]),
 ('timing', 'Timing and load-in', 'Keeping the show on time, and checking the rig first.', 'var(--rose)', '#2a0d16', [
  ('timer', 'timer', 'Timer', 'Free + Pro', 'A presenter countdown and stage timer run from your phone, with a running order and messages to the presenter.', 'Pro, with a Screens license: confidence monitor, producer page and Backtime control.', '/media/apps/timer.jpg', None),
  ('meters', 'meters', 'Meters', 'Free', 'A live level meter for every mic on a RØDECaster or any multichannel sound interface, with clip lights that stay on until you reset them.', 'On any phone, tablet or laptop, or as an NDI source in Multiview.', '/media/apps/meters.jpg', None),
  ('testkit', 'testkit', 'Test Kit', 'Free', 'NDI test signals and a network check for when something on the show network isn’t right.', 'Bars, tone, ident and timecode over NDI.', '/media/apps/testkit.jpg', None),
  ('link', 'link', 'Link', 'Free', 'The studio’s own encrypted way in for clients’ Showcaller apps, on the computer that’s always on at the studio.', 'Mac and Windows (PC).', None, None)]),
]
GICON = {'cameras': 'multiview', 'screens': 'studio', 'recording': 'replay', 'timing': 'timer'}
jump = ''.join(f'<a href="#{gid}">{icon(GICON[gid], 34)}{gn}</a>' for gid, gn, *_ in G) + f'<a href="#intercom">{icon("intercom", 34)}Helios</a>'
row = ''.join(f'<img src="/media/apps/{k}.png?v=2" alt="" width="96" height="96" style="animation-delay:-{i*0.4:.1f}s">' for i, k in enumerate(['multiview','switcher','ndiwebcam','studio','playback','graphics','paint','replay','iso','stream','timer','meters','testkit','link','intercom']))
body = f'''<section class="apps-hero"><div class="wrap">
  <div class="label">The apps</div>
  <h1>Every position<br>on the crew.</h1>
  <p class="lede">Fifteen apps for live shows, from the multiviewer to the intercom. Install any of them from Showcaller Hub. The free ones stay free, and every paid one starts with a 14-day trial.</p>
  <div class="btns"><a class="btn dark" href="/hub/">Get Showcaller Hub</a></div>
  <nav class="jump" aria-label="App groups">{jump}</nav>
  <div class="iconrow" aria-hidden="true">{row}</div>
</div></section>
'''
def appcard(aid, ic, n, b, d, x, shot, href, col, cls=''):
    pic = f'<img class="shotimg" src="{shot}" alt="Showcaller {n}" loading="lazy">' if shot else f'<img class="big" src="/media/apps/{ic}.png?v=2" alt="">'
    go = f'<a class="go" href="{href}">More about {n} →</a>' if href else ''
    return f'''<article class="app {cls}" id="{aid}"><div class="pic">{pic}</div><div class="body"><img class="ic" src="/media/apps/{ic}.png?v=2" alt="" width="72" height="72"><span class="badge" style="color:{col}">{b}</span><h3>{n}</h3><p>{d}</p><p class="more">{x}</p>{go}</div></article>'''
for gid, gname, gsub, col, tint, apps in G:
    cards = ''
    for i, a_ in enumerate(apps):
        cls = ('wide' if i == 0 or (i == len(apps) - 1 and len(apps) % 2 == 0) else '') + ('' if a_[6] else ' nopic')
        cards += appcard(*a_, col, cls)
    body += f'''<section class="gsec" id="{gid}" style="--tint:{tint}"><div class="wrap">
  <div class="ghead">{icon(GICON[gid], 104)}<div><h2>{gname}</h2><p>{gsub}</p></div></div>
  <div class="showcase">{cards}</div>
</div></section>
'''
body += f'''<section class="gsec band-dark" id="intercom" style="--tint:#0f2a26;padding-bottom:96px"><div class="wrap">
  <div class="ghead">{icon('intercom', 104)}<div><h2>Crew comms</h2><p style="color:#b8d9d3">Talk to everyone on the show, wherever they are.</p></div></div>
  <div class="showcase"><article class="app wide"><div class="pic"><img class="shotimg" src="/media/apps/intercom.jpg" alt="Showcaller Helios, the panel for one crew position" loading="lazy"></div><div class="body"><img class="ic" src="/media/apps/intercom.png?v=2" alt="" width="72" height="72"><span class="badge" style="color:var(--teal)">In testing</span><h3>Helios</h3><p>The intercom system, with its own Helios Hub: party lines, IFB, cue lights and tally, with crew on phones or beltpacks.</p><p class="more">Helios was called Showcaller Intercom.</p><a class="go" href="/helios/">More about Helios →</a></div></article></div>
</div></section>
<section class="license" id="license"><div class="wrap">
  <div class="label">Licenses</div>
  <h2>Licenses, kept simple.</h2>
  <div class="grid3">
    <div><h3>Screens comes with Pro</h3><p>A Showcaller Screens license also unlocks the Pro features in Timer and Multiview. Replay, ISO, Playback and Switcher are licensed on their own.</p></div>
    <div><h3>Updates in one click</h3><p>When a new version is out, the app says so. Click Update, or Update all in the Hub. Updates are signed, so a computer only installs the real thing.</p></div>
    <div><h3>Keys in one place</h3><p>Add your keys to the Hub once. Every app on that computer picks them up straight away. Every paid app runs free for 14 days first.</p></div>
  </div>
  <div class="btns" style="margin-top:36px"><a class="btn dark" href="/#demo">Get in touch about a license</a></div>
</div></section>'''
page('/apps/', 'The Showcaller apps · Showcaller Studio', 'Every Showcaller app: Multiview, Switcher, Webcam, Screens, Playback, Graphics, Paint, Replay, ISO, Stream, Timer, Test Kit, Meters and Link, installed from Showcaller Hub.', body, active='Apps', extra_head=APPS_CSS)

# ------------------------------------------------------------------ hub
HUB_CSS = '''<style>
.hubhero .wrap { display: flex; flex-wrap: wrap; gap: 56px; align-items: center; padding-top: 88px; padding-bottom: 56px; }
.hubhero .copy { flex: 1 1 560px; min-width: 0; display: flex; flex-direction: column; gap: 22px; }
.hubhero h1 { font-size: clamp(52px, 8vw, 96px); line-height: .95; letter-spacing: -0.045em; }
.hubhero .big { flex: 0 0 240px; display: flex; justify-content: center; }
.dl, .notify { display: flex; flex-direction: column; gap: 12px; max-width: 620px; }
.dl input, .notify input { max-width: 420px; }
.dlbtns { display: flex; gap: 12px; flex-wrap: wrap; }
.dlbtns .btn.primary { background: var(--amber); color: #000; border-color: var(--amber); }
.pcnote { font-size: 15px; color: var(--soft); max-width: 620px; }
.points { padding: 0 0 112px; }
.points .grid3 > div { border-top: 1px solid var(--line); padding-top: 20px; display: flex; flex-direction: column; gap: 10px; }
.points h3 { font-size: 26px; }
.points p { color: var(--soft); }
</style>
'''
HUB_JS = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'hub-script.html')).read()
body = f'''<section class="hubhero"><div class="wrap">
  <div class="copy">
    <div class="label">Showcaller Hub</div>
    <h1>One download.<br>Every app.</h1>
    <p class="lede">Showcaller Hub installs the apps you need, keeps them all up to date with one click, and holds your license keys so every paid app you own is unlocked on that computer.</p>
    <form class="dl" id="dl" hidden novalidate>
      <input name="email" type="email" autocomplete="email" maxlength="200" placeholder="Your email" aria-label="Your email, to download Showcaller Hub" required>
      <label class="hp" aria-hidden="true">Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label>
      <div class="dlbtns">
        <button type="submit" class="btn primary" data-p="mac-arm64" hidden>Download for Mac (Apple silicon)</button>
        <button type="submit" class="btn" data-p="mac-x64" hidden>Mac with Intel</button>
        <button type="submit" class="btn" data-p="win-x64" hidden>Windows</button>
      </div>
      <span class="msg" role="status" aria-live="polite"></span>
      <span class="small">Free. We’ll email you the link and how to get started, and only ever about Showcaller. No spam.</span>
      <span class="small">Apple silicon is any Mac with an M1 chip or newer (Apple menu › About This Mac).</span>
    </form>
    <form class="notify" id="soon" data-tool="hub" novalidate>
      <input name="email" type="email" autocomplete="email" maxlength="200" placeholder="Your email" aria-label="Email for Showcaller Hub" required>
      <label class="hp" aria-hidden="true">Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label>
      <div class="btns"><button type="submit" class="btn dark">Tell me when it’s out</button></div>
      <span class="msg" role="status" aria-live="polite">The download is almost ready. Leave your email and we’ll send it the day it is.</span>
    </form>
    <p class="pcnote" id="windows"><span><b>Windows (PC) versions are coming soon.</b> Right now the Hub and every app run on a Mac with Apple silicon.</span></p>
  </div>
  <div class="big">{icon('hub', 220)}</div>
</div></section>
<section style="padding-bottom:72px"><div class="wrap"><img class="shot" src="/media/apps/hub-window.jpg" alt="Showcaller Hub, listing every Showcaller app with Install and Update buttons" width="1040" height="693"></div></section>
<section class="points"><div class="wrap grid3">
  <div><h3>Install what you need</h3><p>Pick the apps for this computer and leave the rest out. <a href="/apps/">See every app</a>.</p></div>
  <div><h3>Update with one click</h3><p>When a new version is out, the app says so. Update all in the Hub before the show. Updates are signed, so a computer only installs the real thing.</p></div>
  <div><h3>Keys in one place</h3><p>Add your keys to the Hub once and every app on that computer picks them up. Free apps stay free; every paid app runs free for 14 days first.</p></div>
</div></section>'''
page('/hub/', 'Showcaller Hub · Every Showcaller app, one download', 'Showcaller Hub installs the Showcaller apps you need, keeps them up to date with one click and holds your license keys.', body, active='Hub', extra_head=HUB_CSS, script=HUB_JS, og_image='/media/apps/hub-window.jpg')

# ------------------------------------------------------------------ helios
HEL_CSS = '''<style>
.helhero .wrap { display: flex; flex-wrap: wrap; gap: 48px; align-items: center; padding-top: 88px; padding-bottom: 72px; }
.helhero .copy { flex: 1 1 500px; min-width: 0; display: flex; flex-direction: column; gap: 22px; }
.helhero h1 { font-size: clamp(56px, 8vw, 96px); line-height: .95; letter-spacing: -0.045em; }
.helhero .lede { color: #c9d8d5; }
.helhero .shot { flex: 1.2 1 500px; min-width: 0; width: auto; border-color: #2e7f74; }
.btn.teal { background: var(--teal-light); color: #000; border-color: var(--teal-light); }
.btn.tealo { border-color: var(--teal-light); color: var(--teal-light); }
.setups { padding: 96px 0 48px; }
.setups h2 { font-size: clamp(40px, 5vw, 56px); margin-bottom: 36px; }
.setups .card { padding: 36px; }
.setups .card .label { color: var(--teal-light); }
.setups .card h3 { font-size: 32px; }
.frame .wrap { display: flex; flex-wrap: wrap; gap: 48px; align-items: center; padding-top: 48px; padding-bottom: 112px; }
.frame .shot { flex: 1.3 1 520px; min-width: 0; width: auto; }
.frame .txt { flex: 1 1 340px; min-width: 0; display: flex; flex-direction: column; gap: 14px; }
.frame h3 { font-size: 40px; line-height: 1.05; }
.frame p { color: var(--soft); font-size: 17px; }
</style>
'''
body = f'''<section class="band-dark helhero"><div class="wrap">
  <div class="copy">
    <div style="display:flex;align-items:center;gap:14px">{icon('intercom', 64)}<span class="badge" style="color:var(--teal-light)">In testing · Coming next</span></div>
    <h1>Talk to<br>the crew.</h1>
    <p class="lede">Showcaller Helios is crew talkback in software. One Mac for a small show or a field crew, or a Frame in the rack with a panel at every position and the crew on their phones, in the building or anywhere else.</p>
    <div class="btns"><a class="btn teal" href="/intercom/#try">Try the test build</a><a class="btn tealo" href="/intercom/">Every detail</a></div>
  </div>
  <img class="shot" src="/media/intercom-panel.jpg" alt="A Helios panel with party lines, calls and cue lights" width="1440" height="900">
</div></section>
<section class="setups"><div class="wrap">
  <h2>One Mac, or a full control room.</h2>
  <div class="grid2">
    <div class="card"><div class="label">Small shows and field crews</div><h3>Helios Remote</h3><p>One Mac is the base station and the director’s panel. Put on a headset, send each person their link and you’re on comms. Free for up to 4 crew.</p></div>
    <div class="card"><div class="label">Control rooms</div><h3>Helios Frame</h3><p>Runs on a computer in the rack. Up to 32 panel positions, crew on phones, ports to other intercoms, shows and templates, and a backup Frame. The comms engineer runs it all from the Comms app.</p></div>
  </div>
</div></section>
<section class="frame"><div class="wrap">
  <img class="shot" src="/media/intercom-frame-overview.jpg" alt="The Helios Frame overview: every party line, everyone connected and their tally" width="1440" height="864" loading="lazy">
  <div class="txt">
    <h3>Everyone connected, on one page.</h3>
    <p>Every party line with who’s on it and who’s talking, a tile for everyone with their tally, the cue lights, the backup and the event log.</p>
    <p>Crew join from any phone with a link, a QR code or a phone call. Helios Hub installs and updates it all.</p>
    <a href="/intercom/" style="font-weight:600">See how it all fits together →</a>
  </div>
</div></section>'''
page('/helios/', 'Showcaller Helios · Comms for the whole show', 'Showcaller Helios is crew intercom in software: party lines, IFB, cue lights and tally, with panels, phones and beltpacks.', body, active='Helios', extra_head=HEL_CSS, og_image='/media/intercom-panel.jpg')

# ------------------------------------------------------------------ tools
TOOLS_CSS = '''<style>
.tools { padding: 0 0 48px; }
.tools .card ul { margin: 0; padding-left: 20px; color: var(--soft); font-size: 15px; }
.tools .card .btn { align-self: flex-start; margin-top: auto; }
.more2 { padding: 0 0 112px; }
.more2 .card { flex-direction: row; align-items: center; gap: 24px; flex-wrap: wrap; }
.more2 .card > div { flex: 1 1 260px; display: flex; flex-direction: column; gap: 8px; }
.notify { display: flex; flex-direction: column; gap: 10px; }
.notify .row { display: flex; gap: 10px; flex-wrap: wrap; }
.notify input { flex: 1 1 220px; width: auto; }
</style>
'''
TOOLS_JS = '''<script>
(() => {
  const started = Date.now();
  // "Get notified": posted to /api/notify with the tool's name, which emails Gotham Media House.
  for (const form of document.querySelectorAll('form.notify')) {
    form.onsubmit = async (e) => {
      e.preventDefault();
      const msg = form.querySelector('.msg'), btn = form.querySelector('button');
      const d = Object.fromEntries(new FormData(form));
      msg.className = 'msg';
      if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(d.email.trim())) { msg.className = 'msg bad'; msg.textContent = 'That email doesn’t look right.'; return; }
      d.tool = form.dataset.tool; d.ms = Date.now() - started;
      btn.disabled = true; msg.textContent = 'Sending…';
      try {
        const r = await fetch('/api/notify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'It didn’t send.');
        const done = document.createElement('div'); done.className = 'done';
        const b = document.createElement('b'); b.textContent = 'Thanks, you’re on the list.';
        const s = document.createElement('span'); s.className = 'small'; s.textContent = 'We’ll email you as soon as it’s ready.';
        done.append(b, s); form.replaceWith(done);
      } catch (err) {
        msg.className = 'msg bad'; msg.textContent = (err.message || 'It didn’t send.') + ' Please try again in a minute.';
      } finally { btn.disabled = false; }
    };
  }
})();
</script>
'''
def tool(tid, tag, name, desc, pts, btn, href):
    li = ''.join(f'<li>{p}</li>' for p in pts)
    return f'<article class="card" id="{tid}"><div class="label">{tag}</div><h3>{name}</h3><p>{desc}</p><ul>{li}</ul><a class="btn dark" href="{href}">{btn}</a></article>'
body = '''<section class="page-hero"><div class="wrap">
  <div class="label">Free tools</div>
  <h1>Free tools for shows and sets.</h1>
  <p class="lede">Small, useful things from the people behind Showcaller. Free to use, no sign-up, and they run in your browser.</p>
</div></section>
<section class="tools"><div class="wrap grid3">
''' + tool('led', 'Runs in your browser', 'LED Wall Calculator', 'Pick a panel and the columns and rows. Get the wall’s resolution, size, processor ports, power, weight and viewing distance.', ['Presets for ROE, Absen, INFiLED and Unilumin panels, or your own', 'Pixel map PNG with panel numbers and data path arrows', 'A link and a summary to paste into the spec'], 'Open the calculator', '/led-wall-calculator/') + \
    tool('pixelmap', 'Runs in your browser', 'Pixel Map Maker', 'Lay out every LED screen on the set on one media server output. Drag them into place and download the pixel map.', ['Several screens, each with its own panel', 'Panel numbers, positions and data path arrows', 'A screen list with X and Y for the processor'], 'Open the Pixel Map Maker', '/pixel-map/') + \
    tool('ndi', 'Runs in your browser', 'NDI Bandwidth Calculator', 'List the NDI sources and who watches them. See the Mbps on every link and whether gigabit is enough.', ['NDI, HX3 and HX2, from 720p to 4K', 'Full-quality computers and multiviewers', 'A summary to send to IT'], 'Open the calculator', '/ndi-bandwidth/') + f'''
</div></section>
<section class="more2"><div class="wrap grid2">
  <article class="card" id="multiview" style="background:#0c1730;border-color:#1d2c52">{icon('multiview', 88)}<div><h3>Showcaller Multiview</h3><p>The free NDI multiviewer: every camera on your network in one window, with PTZ control. Mac and Windows.</p><a href="/multiview/" style="font-weight:600">Download free →</a></div></article>
  <article class="card" id="timer">{icon('timer', 88)}<div><h3>Showcaller Timer and Test Kit</h3><p>A stage timer run from your phone, and NDI test signals with a network check. Both free in Showcaller Hub.</p><a href="/hub/" style="font-weight:600">Get Showcaller Hub →</a></div></article>
  <article class="card" id="companion">{icon('studio', 88)}<div><h3>Screens for Bitfocus Companion</h3><p>Fire looks and cues, blackout and timers from a Stream Deck, with live button feedback. Coming soon.</p>
    <form class="notify" data-tool="companion" novalidate><div class="row"><input name="email" type="email" autocomplete="email" maxlength="200" placeholder="Your email" aria-label="Email for the Companion module" required><button type="submit" class="btn dark sm">Get notified</button></div><label class="hp" aria-hidden="true">Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label><span class="msg" role="status" aria-live="polite"></span></form></div></article>
  <article class="card" id="backtime">{icon('playback', 88)}<div><h3>Backtime</h3><p>Rundowns and scripts for live shows. Showcaller Timer follows it and can run the show from it.</p><a href="/backtime/" style="font-weight:600">Open Backtime →</a></div></article>
</div></section>'''
page('/tools/', 'Free tools for shows and sets · Showcaller Studio', 'Free tools for live shows: an LED wall calculator, a pixel map maker and an NDI bandwidth calculator, from the people behind Showcaller.', body, active='Free tools', extra_head=TOOLS_CSS, script=TOOLS_JS)
print('ok')
