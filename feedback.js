// The feedback form at /feedback/, used by worker.js for POST /api/feedback. Sends the feedback through Resend,
// with the same settings as the demo form (contact.js): RESEND_API_KEY, CONTACT_TO, CONTACT_FROM.
// The apps can open the page already filled in: /feedback/?app=multiview&version=2.11.1&os=mac
import { json } from './contact.js';

const clean = (v, n) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, n);
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KINDS = ['Something’s broken', 'An idea', 'Something I like', 'A question', 'Something else'];

export async function feedback(request, env) {
  let d;
  try { d = await request.json(); } catch { return json({ error: 'That request couldn’t be read.' }, 400); }
  // Spam: a hidden field people never fill in, and forms sent faster than a person could type
  if (clean(d.website, 200) || Number(d.ms) < 2500) return json({ ok: true });
  const f = {
    kind: KINDS.includes(clean(d.kind, 60)) ? clean(d.kind, 60) : 'Something else',
    app: clean(d.app, 80), version: clean(d.version, 40), os: clean(d.os, 60),
    name: clean(d.name, 120), email: clean(d.email, 200), message: clean(d.message, 8000),
  };
  if (!f.message) return json({ error: 'Tell us what’s on your mind.' }, 400);
  if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) return json({ error: 'That email doesn’t look right.' }, 400);
  if (!env.RESEND_API_KEY || !env.CONTACT_TO) return json({ error: 'The form isn’t set up yet.' }, 503);

  const rows = [['Feedback', f.kind], ['App', f.app], ['Version', f.version], ['Computer', f.os], ['Name', f.name], ['Email', f.email || 'none given (no reply possible)']].filter(([, v]) => v);
  const text = rows.map(([k, v]) => `${k}: ${v}`).join('\n') + `\n\n${f.message}\n`;
  const html = `<table style="font:14px/1.5 system-ui,sans-serif">${rows.map(([k, v]) => `<tr><td style="color:#666;padding-right:12px">${k}</td><td>${esc(v)}</td></tr>`).join('')}</table>`
    + `<p style="font:14px/1.6 system-ui,sans-serif;white-space:pre-wrap">${esc(f.message)}</p>`;
  const short = { 'Something’s broken': 'Bug', 'An idea': 'Idea', 'Something I like': 'Praise', 'A question': 'Question' }[f.kind] || 'Other';
  const about = [f.app, f.version].filter(Boolean).join(' ');
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.CONTACT_FROM || 'Showcaller Studio <hello@showcallerstudio.com>',
      to: env.CONTACT_TO.split(',').map((s) => s.trim()).filter(Boolean),
      ...(f.email ? { reply_to: f.email } : {}),
      subject: `Feedback (${short})${about ? `: ${about}` : ''}${f.name ? ` from ${f.name}` : ''}`,
      text, html,
    }),
  });
  if (!r.ok) { console.log('resend', r.status, await r.text().catch(() => '')); return json({ error: 'It didn’t send.' }, 502); }
  return json({ ok: true });
}
