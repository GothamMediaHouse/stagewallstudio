#!/usr/bin/env python3
# Writes the redesigned pages into public/. Run: python3 site.py <repo>/public
import sys, os
OUT = sys.argv[1]

LOGO = '<svg width="38" height="38" viewBox="0 0 48 48" aria-hidden="true"><g transform="translate(-2.75 0)"><rect x="5" y="9" width="28" height="30" rx="7" fill="#0c0d0f"/><path d="M15 18l10 6-10 6z" fill="#ffb224"/><path d="M38 16a10 10 0 0 1 0 16M43 11a17 17 0 0 1 0 26" fill="none" stroke="#0c0d0f" stroke-width="3" stroke-linecap="round"/></g></svg>'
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
<meta name="theme-color" content="#ffb224">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sora:wght@600;700;800&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@500;700&display=swap">
<link rel="stylesheet" href="/site.css?v=1">
{extra_head}</head>
<body>
<header class="site-top">
  <div class="wrap">
    <a class="brand" href="/" aria-label="Showcaller Studio home">{LOGO}<span class="lock"><span class="name">Showcaller</span><span class="studio">Studio</span></span></a>
    <nav aria-label="Main">{nav}<a class="btn dark sm" href="/#demo">Book a demo</a></nav>
  </div>
</header>
<main>
{body}
</main>
<footer class="site-foot">
  <div class="wrap">
    <span>© 2026 Gotham Media House</span>
    <span class="links"><a href="/licenses/">Licenses</a><a href="/refund-policy/">Refund policy</a><a href="/feedback/">Feedback</a><a href="/backtime/">Backtime</a></span>
    <span class="tm">NDI® is a registered trademark of Vizrt NDI AB (<a href="https://ndi.video" target="_blank" rel="noopener">ndi.video</a>). Other product and company names on this site are trademarks of their owners. Gotham Media House and Showcaller aren't affiliated with, or endorsed by, them.</span>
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
.hero { background: var(--amber); }
.hero .wrap { display: flex; flex-wrap: wrap; gap: 48px; align-items: center; padding-top: 40px; padding-bottom: 96px; }
.hero .copy { flex: 1.4 1 520px; min-width: 0; display: flex; flex-direction: column; gap: 28px; }
.hero h1 { font-size: clamp(64px, 10vw, 124px); line-height: .92; letter-spacing: -0.045em; }
.hero .lede { color: var(--ink); font-weight: 500; }
.hero .label { color: var(--ink); }
.dock { flex: 1 1 340px; min-width: 0; display: flex; justify-content: center; }
.dock .panel { background: var(--ink); border-radius: 36px; padding: 32px 28px; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 22px 18px; width: 400px; max-width: 100%; box-shadow: 0 40px 60px -30px rgba(0,0,0,.55); }
.dock a { min-width: 0; display: flex; flex-direction: column; align-items: center; gap: 8px; color: #cfc9bd; font-size: 12px; font-weight: 500; text-decoration: none; }
.dock img { width: 84px; height: 84px; animation: float 4.5s ease-in-out infinite; }
@keyframes float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-8px); } }
.calls { padding: 112px 0 40px; }
.calls h2 { font-size: clamp(40px, 5vw, 64px); line-height: 1; max-width: 900px; margin-top: 16px; }
.group { border-top: 3px solid var(--ink); }
.group .wrap { display: grid; grid-template-columns: 140px minmax(0, 1fr) minmax(0, 1.25fr); gap: 48px; align-items: center; padding-top: 40px; padding-bottom: 40px; }
.group .txt { display: flex; flex-direction: column; gap: 14px; }
.group h3 { font-size: 38px; line-height: 1.05; }
.group p { font-size: 17px; color: var(--soft); }
.group .apps { display: flex; gap: 8px 16px; flex-wrap: wrap; font-weight: 600; }
.group:last-of-type { border-bottom: 3px solid var(--ink); margin-bottom: 112px; }
.pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px; padding-top: 96px; padding-bottom: 96px; }
.pair > div { border-radius: 28px; padding: 44px; display: flex; flex-direction: column; gap: 18px; align-items: flex-start; }
.pair h3 { font-size: 44px; line-height: 1.02; }
.pair .hub { background: var(--amber); color: var(--ink); }
.pair .hub a { color: var(--amber); }
.pair .hel { border: 2px solid #2e7f74; }
.pair .hel p { color: #b8d9d3; }
.pair .hel a { color: var(--teal-light); font-weight: 600; text-decoration: none; }
.demo .wrap { display: flex; flex-wrap: wrap; gap: 64px; padding-top: 112px; padding-bottom: 112px; }
.demo .intro { flex: 1 1 380px; min-width: 0; display: flex; flex-direction: column; gap: 16px; }
.demo h2 { font-size: clamp(44px, 5vw, 64px); line-height: 1; }
.demo .form { flex: 1.2 1 460px; min-width: 0; }
.sent { flex: 1.2 1 460px; font-size: 18px; }
@media (max-width: 900px) {
  .group .wrap { grid-template-columns: 96px minmax(0, 1fr); }
  .group .wrap > img:first-child { width: 96px; height: 96px; }
  .group .shot { grid-column: 1 / -1; }
  .pair { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 640px) {
  .dock .panel { grid-template-columns: repeat(4, minmax(0, 1fr)); padding: 20px; gap: 14px 8px; }
  .dock img { width: 56px; height: 56px; }
  .pair > div { padding: 28px; }
  .group .wrap { grid-template-columns: minmax(0, 1fr); gap: 18px; }
  .group .wrap > img:first-child { width: 72px; height: 72px; }
}
</style>
'''
dock_apps = [('multiview', 'Multiview', '/multiview/'), ('switcher', 'Switcher', '/switcher/'), ('ndiwebcam', 'Webcam', '/apps/#ndiwebcam'),
             ('studio', 'Screens', '/screens/'), ('playback', 'Playback', '/apps/#playback'), ('graphics', 'Graphics', '/apps/#graphics'),
             ('replay', 'Replay', '/apps/#replay'), ('iso', 'ISO', '/apps/#iso'), ('stream', 'Stream', '/apps/#stream'),
             ('timer', 'Timer', '/apps/#timer'), ('testkit', 'Test Kit', '/apps/#testkit'), ('intercom', 'Helios', '/helios/')]
dock = ''.join(f'<a href="{h}"><img src="/media/apps/{k}.png?v=2" alt="" width="84" height="84" style="animation-delay:-{i*0.45:.2f}s">{n}</a>' for i, (k, n, h) in enumerate(dock_apps))
groups = [
    ('multiview', 'Cameras and switching', 'See, steer and cut every camera.', 'Every NDI camera in one window, a two M/E switcher with keys and audio, and any webcam onto the network.',
     [('Multiview (free)', '/multiview/'), ('Switcher', '/switcher/'), ('Webcam', '/apps/#ndiwebcam')], '/media/home-switcher.jpg', 'Showcaller Switcher’s multiview cutting a Gotham Media House talk show', 1440, 810),
    ('studio', 'Screens and playback', 'Change the whole room at once.', 'Video, stills, cameras and graphics on every monitor, LED wall and projector, run from one page.',
     [('Screens', '/screens/'), ('Playback', '/apps/#playback'), ('Graphics', '/apps/#graphics')], '/media/home-screens.jpg', 'Showcaller Screens running the screens on a set', 1440, 900),
    ('replay', 'Recording and replay', 'Roll it back. Record it all.', 'Every NDI source on disk at once, any moment back on air, and the show out to the web.',
     [('Replay', '/apps/#replay'), ('ISO', '/apps/#iso'), ('Stream', '/apps/#stream')], '/media/home-replay.jpg', 'Showcaller Replay recording two cameras of a talk show', 1200, 750),
    ('timer', 'Timing and load-in', 'Hit time. Check the rig first.', 'A stage timer you run from your phone, test signals and a network check, and a safe way into the studio from anywhere.',
     [('Timer', '/apps/#timer'), ('Test Kit', '/apps/#testkit'), ('Link', '/apps/#link')], '/media/apps/timer.jpg', 'Showcaller Timer counting down', 1200, 750),
]
gh = ''
for ic, label, h, p, apps, img, alt, w, hh in groups:
    links = ''.join(f'<a href="{u}">{n}</a>' for n, u in apps)
    gh += f'''<section class="group">
  <div class="wrap">
    {icon(ic, 140)}
    <div class="txt"><div class="label">{label}</div><h3>{h}</h3><p>{p}</p><div class="apps">{links}</div></div>
    <img class="shot" src="{img}" alt="{alt}" width="{w}" height="{hh}" loading="lazy">
  </div>
</section>
'''
home = f'''<section class="hero">
  <div class="wrap">
    <div class="copy">
      <div class="label">Showcaller Studio · by Gotham Media House</div>
      <h1>Call<br>the show.</h1>
      <p class="lede">Showcaller is the control room in apps: cameras, switching, screens, replay, timing and crew comms. Every one answers when you say Go.</p>
      <div class="btns"><a class="btn dark" href="/hub/">Get Showcaller Hub</a><a class="btn" href="/multiview/">Free Multiview</a></div>
    </div>
    <div class="dock"><div class="panel">{dock}</div></div>
  </div>
</section>
<section class="calls"><div class="wrap"><div class="label">The apps</div><h2>Every position on the crew has an app.</h2></div></section>
{gh}<section class="band-dark">
  <div class="wrap pair">
    <div class="hub">{icon('hub', 88)}<h3>One download.<br>Every app.</h3><p>Showcaller Hub installs what you need, updates it with one click and holds your license keys. Free apps stay free; every paid app runs free for 14 days first.</p><a class="btn dark" href="/hub/">Get Showcaller Hub</a></div>
    <div class="hel"><div style="display:flex;align-items:center;gap:14px">{icon('intercom', 88)}<span class="badge" style="color:var(--teal-light)">Coming next</span></div><h3>Talk to<br>the crew.</h3><p>Showcaller Helios intercom: a frame in the rack, a panel at every position, and the crew on their phones or beltpacks.</p><a href="/helios/">See Helios →</a></div>
  </div>
</section>
<section class="demo" id="demo">
  <div class="wrap">
    <div class="intro">
      <div class="label">Book a demo</div>
      <h2>Let’s run it on your set.</h2>
      <p class="lede" style="font-size:18px">Tell us what you’re running and we’ll show you how the apps fit together. Made by Gotham Media House, on our own shows.</p>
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
page('/', 'Showcaller Studio · Call the show', 'Showcaller Studio is a family of apps for live shows from Gotham Media House: cameras, switching, screens, replay, timing and the Helios intercom, installed and licensed in one place by Showcaller Hub.',
     home, extra_head=HASH_JS + HOME_CSS, script=CONTACT_JS)

# ------------------------------------------------------------------ apps
APPS_CSS = '''<style>
.apps-hero { background: var(--amber); padding: 80px 0 0; overflow: hidden; }
.apps-hero .wrap { display: flex; flex-direction: column; gap: 22px; }
.apps-hero h1 { font-size: clamp(56px, 9vw, 120px); line-height: .92; letter-spacing: -0.05em; }
.apps-hero .lede { color: #3d2c00; }
.jump { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 8px; }
.jump a { display: flex; align-items: center; gap: 10px; background: var(--ink); color: var(--cream); text-decoration: none; font-weight: 600; font-size: 15px; padding: 8px 16px 8px 8px; border-radius: 999px; }
.jump a img { width: 34px; height: 34px; }
.iconrow { display: flex; gap: 18px; margin-top: 36px; padding: 12px 0 56px; flex-wrap: nowrap; overflow: hidden; }
.iconrow img { width: 96px; height: 96px; flex: none; animation: float 4.5s ease-in-out infinite; }
@keyframes float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-10px); } }
.gsec { padding: 96px 0 24px; scroll-margin-top: 0; }
.gsec .ghead { display: flex; align-items: center; gap: 24px; margin-bottom: 36px; }
.gsec .ghead img { width: 104px; height: 104px; flex: none; }
.gsec .ghead h2 { font-size: clamp(40px, 5vw, 64px); line-height: 1; }
.gsec .ghead p { font-size: 19px; color: var(--soft); margin-top: 8px; }
.showcase { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px; }
.app { background: var(--paper); border: 2px solid var(--ink); border-radius: 26px; overflow: hidden; display: flex; flex-direction: column; scroll-margin-top: 24px; transition: transform .25s ease, box-shadow .25s ease; }
.app:hover { transform: translateY(-4px); box-shadow: 0 24px 40px -24px rgba(0,0,0,.45); }
.app .pic { position: relative; aspect-ratio: 16 / 10; background: var(--tint); border-bottom: 2px solid var(--ink); overflow: hidden; display: grid; place-items: center; }
.app .pic > img.shotimg { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: top left; transition: transform .6s ease; }
.app:hover .pic > img.shotimg { transform: scale(1.03); }
.app .pic > img.big { width: 46%; max-width: 220px; height: auto; filter: drop-shadow(0 26px 30px rgba(0,0,0,.35)); animation: float 5s ease-in-out infinite; }
.app .body { position: relative; padding: 44px 28px 28px; display: flex; flex-direction: column; gap: 10px; flex: 1; }
.app .body > img.ic { position: absolute; top: -36px; left: 24px; width: 72px; height: 72px; filter: drop-shadow(0 8px 12px rgba(0,0,0,.25)); }
.app .body .badge { position: absolute; top: 18px; right: 22px; }
.app h3 { font-size: 30px; letter-spacing: -0.03em; }
.app p { color: var(--soft); font-size: 16.5px; }
.app .more { font-size: 14px; color: var(--muted); margin-top: auto; padding-top: 6px; }
.app .go { font-weight: 700; text-decoration: none; margin-top: 4px; align-self: flex-start; border-bottom: 2px solid var(--ink); }
.app.wide { grid-column: 1 / -1; flex-direction: row; }
.app.wide .pic { flex: 1.35 1 0; aspect-ratio: auto; min-height: 380px; border-bottom: 0; border-right: 2px solid var(--ink); }
.app.wide .body { flex: 1 1 0; padding: 40px 36px; justify-content: center; }
.app.wide .body > img.ic { position: static; width: 88px; height: 88px; margin-bottom: 6px; }
.app.wide h3 { font-size: 40px; }
.app.nopic .body > img.ic { display: none; }
.app.nopic .body { padding-top: 30px; }
.app.wide.nopic .pic { min-height: 300px; }
.license { padding: 96px 0 112px; }
.license h2 { font-size: clamp(40px, 5vw, 56px); margin: 12px 0 32px; }
.license .grid3 > div { border-top: 3px solid var(--ink); padding-top: 20px; display: flex; flex-direction: column; gap: 10px; }
.license h3 { font-size: 24px; }
.license p { color: var(--soft); }
@media (max-width: 900px) {
  .app.wide { flex-direction: column; }
  .app.wide .pic { flex: none; min-height: 0; aspect-ratio: 16 / 10; border-right: 0; border-bottom: 2px solid var(--ink); }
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
 ('cameras', 'Cameras and switching', 'Seeing, steering and cutting the cameras.', 'var(--blue)', '#dce6fb', [
  ('multiview', 'multiview', 'Multiview', 'Free + Pro', 'An NDI multiviewer. Every camera on the network in one window, with PTZ control, streams, and a page for phones.', 'Pro, with a Screens license: ATEM switcher control and tally.', '/media/apps/multiview.jpg', '/multiview/'),
  ('switcher', 'switcher', 'Switcher', 'In testing', 'A two M/E NDI production switcher with keys, audio, media players and recording, plus hardware panels.', 'Paid when it’s out, with a 14-day free trial.', '/media/apps/switcher.jpg', '/switcher/'),
  ('ndiwebcam', 'ndiwebcam', 'Webcam', 'Free', 'Turns a webcam, USB capture device or screen into an NDI® source on the network.', 'Mac now, Windows (PC) coming soon.', '/media/apps/ndiwebcam.jpg', None)]),
 ('screens', 'Screens and playback', 'What the audience sees on the set.', 'var(--gold)', '#ffe9bd', [
  ('studio', 'studio', 'Screens', 'Paid', 'Every screen on your set from one page: video, stills, cameras and graphics on monitors, LED walls and projectors, with looks and GO.', '14-day free trial. The license also unlocks Paint.', '/media/home-screens.jpg', '/screens/'),
  ('playback', 'playback', 'Playback', 'In testing', 'Plays video, stills and sound from cue lists, out to NDI with transparency, and to SDI through a display output and a converter.', 'Paid when it’s out, with a 14-day free trial.', '/media/apps/playback.jpg', None),
  ('graphics', 'graphics', 'Graphics', 'In testing', 'Lower thirds, full screens, tickers and a bug, out over NDI with transparency (or fill and key). Runs on its own or from a Backtime rundown.', 'Paid when it’s out, with a 14-day free trial.', None, None),
  ('paint', 'paint', 'Paint', 'With Screens', 'Colour and brightness for the screens on set, from a phone, iPad or laptop, with a live picture, scopes and test patterns.', 'Comes with a Showcaller Screens license (the same key). Mac and Windows (PC).', None, None)]),
 ('recording', 'Recording and replay', 'Every source on disk, and the moment back on air.', 'var(--violet)', '#e6ddfb', [
  ('replay', 'replay', 'Replay', 'Paid', 'Records every NDI source on the show and plays any of them back as an instant replay.', '14-day free trial.', '/media/home-replay.jpg', None),
  ('iso', 'iso', 'ISO', 'Paid', 'Records every NDI source to its own file at the same time, ready for the edit.', '14-day free trial.', '/media/apps/iso.jpg', None),
  ('stream', 'stream', 'Stream', 'In testing', 'One NDI source, screen or camera out to YouTube, Facebook, Twitch, any RTMP server and SRT at once, with a slate, a recording and automatic reconnects.', 'Paid when it’s out, with a 14-day free trial.', None, None)]),
 ('timing', 'Timing and load-in', 'Keeping the show on time, and checking the rig first.', 'var(--rose)', '#fbdbe3', [
  ('timer', 'timer', 'Timer', 'Free + Pro', 'A presenter countdown and stage timer run from your phone, with a running order and messages to the presenter.', 'Pro, with a Screens license: confidence monitor, producer page and Backtime control.', '/media/apps/timer.jpg', None),
  ('meters', 'meters', 'Meters', 'Free', 'A live level meter for every mic on a RØDECaster or any multichannel sound interface, with clip lights that stay on until you reset them.', 'On any phone, tablet or laptop, or as an NDI source in Multiview.', '/media/apps/meters.jpg', None),
  ('testkit', 'testkit', 'Test Kit', 'Free', 'NDI test signals and a network check for when something on the show network isn’t right.', 'Bars, tone, ident and timecode over NDI.', '/media/apps/testkit.jpg', None),
  ('link', 'link', 'Link', 'Free', 'The studio’s own encrypted way in for clients’ Showcaller apps, on the computer that’s always on at the studio.', 'Mac and Windows (PC).', None, None)]),
]
GICON = {'cameras': 'multiview', 'screens': 'studio', 'recording': 'replay', 'timing': 'timer'}
jump = ''.join(f'<a href="#{gid}">{icon(GICON[gid], 34)}{gn}</a>' for gid, gn, *_ in G) + f'<a href="#intercom">{icon("intercom", 34)}Helios</a>'
row = ''.join(f'<img src="/media/apps/{k}.png?v=2" alt="" width="96" height="96" style="animation-delay:-{i*0.4:.1f}s">' for i, k in enumerate(['multiview','switcher','ndiwebcam','studio','playback','graphics','paint','replay','iso','stream','timer','meters','testkit','link','intercom']))
body = f'''<section class="apps-hero"><div class="wrap">
  <div class="label" style="color:var(--ink)">The apps</div>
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
  <div class="showcase"><article class="app wide" style="color:var(--ink)"><div class="pic"><img class="shotimg" src="/media/apps/intercom.jpg" alt="Showcaller Helios, the panel for one crew position" loading="lazy"></div><div class="body"><img class="ic" src="/media/apps/intercom.png?v=2" alt="" width="72" height="72"><span class="badge" style="color:var(--teal)">In testing</span><h3>Helios</h3><p>The intercom system, with its own Helios Hub: party lines, IFB, cue lights and tally, with crew on phones or beltpacks.</p><p class="more">Helios was called Showcaller Intercom.</p><a class="go" href="/helios/">More about Helios →</a></div></article></div>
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
.dlbtns .btn.primary { background: var(--ink); color: var(--amber); }
.pcnote { font-size: 15px; color: var(--soft); max-width: 620px; }
.points { padding: 0 0 112px; }
.points .grid3 > div { border-top: 3px solid var(--ink); padding-top: 20px; display: flex; flex-direction: column; gap: 10px; }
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
.btn.teal { background: var(--teal-light); color: var(--ink); border-color: var(--teal-light); }
.btn.tealo { border-color: var(--teal-light); color: var(--teal-light); }
.setups { padding: 96px 0 48px; }
.setups h2 { font-size: clamp(40px, 5vw, 56px); margin-bottom: 36px; }
.setups .card { padding: 36px; }
.setups .card .label { color: var(--teal); }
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
  <article class="card" id="multiview" style="background:#e4eeff">{icon('multiview', 88)}<div><h3>Showcaller Multiview</h3><p>The free NDI multiviewer: every camera on your network in one window, with PTZ control. Mac and Windows.</p><a href="/multiview/" style="font-weight:600">Download free →</a></div></article>
  <article class="card" id="timer">{icon('timer', 88)}<div><h3>Showcaller Timer and Test Kit</h3><p>A stage timer run from your phone, and NDI test signals with a network check. Both free in Showcaller Hub.</p><a href="/hub/" style="font-weight:600">Get Showcaller Hub →</a></div></article>
  <article class="card" id="companion">{icon('studio', 88)}<div><h3>Screens for Bitfocus Companion</h3><p>Fire looks and cues, blackout and timers from a Stream Deck, with live button feedback. Coming soon.</p>
    <form class="notify" data-tool="companion" novalidate><div class="row"><input name="email" type="email" autocomplete="email" maxlength="200" placeholder="Your email" aria-label="Email for the Companion module" required><button type="submit" class="btn dark sm">Get notified</button></div><label class="hp" aria-hidden="true">Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label><span class="msg" role="status" aria-live="polite"></span></form></div></article>
  <article class="card" id="backtime">{icon('playback', 88)}<div><h3>Backtime</h3><p>Rundowns and scripts for live shows. Showcaller Timer follows it and can run the show from it.</p><a href="/backtime/" style="font-weight:600">Open Backtime →</a></div></article>
</div></section>'''
page('/tools/', 'Free tools for shows and sets · Showcaller Studio', 'Free tools for live shows: an LED wall calculator, a pixel map maker and an NDI bandwidth calculator, from the people behind Showcaller.', body, active='Free tools', extra_head=TOOLS_CSS, script=TOOLS_JS)
print('ok')
