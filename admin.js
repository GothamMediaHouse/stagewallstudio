// Web Admin at showcallerstudio.com/admin/ (public/admin/): stats, make and email license keys, keys made here and
// keys sold online, and a key checker. Everything under /admin/ sits behind Cloudflare Access (Zero Trust → Access →
// Applications → self-hosted, path showcallerstudio.com/admin), and this worker checks Access's signed token as well:
//   ACCESS_TEAM    the Zero Trust team domain, e.g. gotham.cloudflareaccess.com
//   ACCESS_AUD     the Access application's "Application Audience (AUD) Tag"
//   ADMIN_EMAILS   who may use it, comma-separated (the same people the Access policy lets in)
// Without all three, /admin/api/* answers 503 and nothing can be made.
// Keys are signed with LICENSE_SIGNING_KEY (the web store's key, which every app already trusts), with src 'admin'.
// Cancelling a key still happens in the Admin app on the Mac: the apps only trust a cancelled list signed by its key.
import { json } from './contact.js';
import { makeKey, sendMail, stripe } from './store.js';
import { stats } from './stats.js';

const STORE = (env) => env.HUB_INSTALLS.get(env.HUB_INSTALLS.idFromName('all'));
const ADMIN_PUB = 'MCowBQYDK2VwAyEAvpyichJqpB8vsa2+8x/TeadG602NYx/7RV4XjNVv5hA=';
// What a key can unlock (sc-license.js product names) and its add-ons
export const PRODUCTS = {
  studio: 'Screens (also Paint, Timer Pro, Multiview Pro, Prompter)', switcher: 'Switcher', 'switcher-compact': 'Switcher Compact', replay: 'Replay', iso: 'ISO',
  playback: 'Playback', graphics: 'Graphics', stream: 'Stream', 'timer-pro': 'Timer Pro', 'multiview-pro': 'Multiview Pro', prompter: 'Prompter (voice follow only)', intercom: 'Helios intercom',
  sessions: 'Sessions', beta: 'Beta apps',
};
export const ADDONS = { led: 'LED (Screens)', projection: 'Projection (Screens)' };
const text = (v, n) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const b64u = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (String(s).length % 4)) % 4)), (c) => c.charCodeAt(0));

// ---------- Cloudflare Access ----------
let certs = { at: 0, keys: [] };
export async function accessUser(request, env, now = Date.now()) {
  const team = String(env.ACCESS_TEAM || '').replace(/^https?:\/\//, '').replace(/\/.*$/, ''), aud = String(env.ACCESS_AUD || '');
  const allowed = String(env.ADMIN_EMAILS || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
  if (!team || !aud || !allowed.length) return { error: 'The web Admin isn’t switched on: set ACCESS_TEAM, ACCESS_AUD and ADMIN_EMAILS in Cloudflare.', status: 503 };
  const jwt = request.headers.get('cf-access-jwt-assertion') || '';
  const [h, p, s] = jwt.split('.');
  if (!h || !p || !s) return { error: 'Not signed in', status: 401 };
  try {
    const head = JSON.parse(new TextDecoder().decode(b64u(h))), body = JSON.parse(new TextDecoder().decode(b64u(p)));
    if (head.alg !== 'RS256') throw new Error('alg');
    if (now - certs.at > 3600e3 || !certs.keys.some((k) => k.kid === head.kid)) {
      const r = await fetch(`https://${team}/cdn-cgi/access/certs`);
      certs = { at: now, keys: (await r.json()).keys || [] };
    }
    const jwk = certs.keys.find((k) => k.kid === head.kid);
    if (!jwk) throw new Error('kid');
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(s), new TextEncoder().encode(`${h}.${p}`));
    const auds = Array.isArray(body.aud) ? body.aud : [body.aud];
    if (!ok || !auds.includes(aud) || body.iss !== `https://${team}` || !(body.exp * 1000 > now)) throw new Error('claims');
    const email = String(body.email || '').toLowerCase();
    if (!allowed.includes(email)) return { error: 'This account isn’t allowed in the Admin.', status: 403 };
    return { email };
  } catch { return { error: 'Not signed in', status: 401 }; }
}

// ---------- keys ----------
export function readKey(key) {
  const m = String(key || '').trim().match(/^UPS2-([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/);
  if (!m) return null;
  try { return { payload: JSON.parse(new TextDecoder().decode(b64u(m[1]))), body: b64u(m[1]), sig: b64u(m[2]) }; } catch { return null; }
}
async function webPublic(env) {
  const der = Uint8Array.from(atob(String(env.LICENSE_SIGNING_KEY || '').trim()), (c) => c.charCodeAt(0));
  const k = await crypto.subtle.importKey('pkcs8', der, { name: 'Ed25519' }, true, ['sign']);
  const { x } = await crypto.subtle.exportKey('jwk', k);
  return crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', x }, { name: 'Ed25519' }, false, ['verify']);
}
async function signedBy(env, k) {
  const admin = await crypto.subtle.importKey('spki', Uint8Array.from(atob(ADMIN_PUB), (c) => c.charCodeAt(0)), { name: 'Ed25519' }, false, ['verify']);
  if (await crypto.subtle.verify('Ed25519', admin, k.sig, k.body)) return 'Admin app (Mac)';
  try { if (await crypto.subtle.verify('Ed25519', await webPublic(env), k.sig, k.body)) return 'Website (store or web Admin)'; } catch { /* no web key */ }
  return null;
}
async function cancelledIds(request) {
  try {
    const r = await fetch(new URL('/license/cancelled.json', request.url));
    const j = await r.json();
    return JSON.parse(new TextDecoder().decode(b64u(j.list))).keys || [];
  } catch { return []; }
}

export async function make(request, env, who) {
  let d; try { d = await request.json(); } catch { return json({ error: 'That request couldn’t be read.' }, 400); }
  const to = text(d.to, 60);
  if (!to) return json({ error: 'Who is it licensed to?' }, 400);
  const p = (Array.isArray(d.p) ? d.p : []).filter((x) => PRODUCTS[x]);
  if (!p.length) return json({ error: 'Pick at least one app.' }, 400);
  const addons = (Array.isArray(d.f) ? d.f : []).filter((x) => ADDONS[x]);
  const seats = Math.min(500, Math.max(1, Math.floor(Number(d.seats) || 1)));
  const exp = DAY_RE.test(d.exp || '') ? d.exp : null, upd = DAY_RE.test(d.upd || '') ? d.upd : null;
  const email = text(d.email, 200);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'That email address doesn’t look right.' }, 400);
  const c = text(d.client, 40).replace(/[^A-Za-z0-9:_-]/g, '') || null;
  const { payload, key } = await makeKey(env, { to, c, seats, exp, upd, p, addons, src: 'admin' });
  const rec = { id: payload.id, to, email, p, f: addons, seats, exp, upd, c, iat: payload.iat, note: text(d.note, 300), by: who.email, at: new Date().toISOString(), key };
  await STORE(env).fetch('https://installs/admin-key', { method: 'POST', body: JSON.stringify(rec) });
  let sent = false;
  if (email && d.send) sent = await mailKey(env, rec);
  return json({ ok: true, id: payload.id, key, sent });
}

async function mailKey(env, rec) {
  const what = rec.p.map((x) => PRODUCTS[x].replace(/ \(.*\)$/, '')).join(' + ') + (rec.f.length ? ` (${rec.f.map((x) => ADDONS[x].split(' ')[0]).join(' + ')})` : '');
  const until = rec.exp ? `ends ${rec.exp}` : `never ends${rec.upd ? `; updates included until ${rec.upd}` : ''}`;
  const steps = ['Open the app (or Showcaller Hub) on the computer.', 'Go to Settings → License.', 'Paste the whole key below (it starts with UPS2-) and press Save.'];
  const team = String(env.CONTACT_TO || '').split(',').map((x) => x.trim()).filter(Boolean);
  const text_ = `Here is your Showcaller license key.\n\n${what}, ${rec.seats} computer${rec.seats === 1 ? '' : 's'}\nLicensed to: ${rec.to}\nKey ${rec.id}, ${until}\n\nTo enter it:\n${steps.map((x, i) => `${i + 1}. ${x}`).join('\n')}\n\n${rec.key}\n\nIf the app isn't installed yet, reply to this email and we'll send the installer.\n\nShowcaller Studio, Gotham Media House`;
  return sendMail(env, { to: [rec.email], ...(team.length ? { reply_to: team[0] } : {}), subject: `Your Showcaller license key (${rec.id})`, text: text_ });
}

async function resend(request, env) {
  const { id } = await request.json().catch(() => ({}));
  const r = await STORE(env).fetch('https://installs/admin-keys').then((x) => x.json());
  const rec = (r.keys || []).find((k) => k.id === id);
  if (!rec || !rec.email) return json({ error: 'No email saved for that key.' }, 400);
  return json({ sent: await mailKey(env, rec) });
}

// Keys sold on the web store, with buyer names (only here, behind sign-in)
async function storeKeys(env) {
  if (!env.STRIPE_SECRET_KEY) return [];
  const out = [];
  let after = null;
  for (let page = 0; page < 5; page++) {
    const q = { status: 'paid', limit: '100' }; if (after) q.starting_after = after;
    const l = await stripe(env, 'GET', '/invoices', q);
    for (const inv of l.data || []) {
      const m = inv.metadata || {};
      if (!m.license_id) continue;
      out.push({ id: m.license_id, to: m.licensee || inv.customer_name || '', email: inv.customer_email || '', exp: m.exp || '', key: m.license_key || '',
        day: new Date((inv.status_transitions?.paid_at || inv.created) * 1000).toISOString().slice(0, 10), cents: inv.amount_paid || 0,
        what: (inv.lines?.data || []).map((x) => String(x.description || '').replace(/^\d+ × /, '').replace(/ \(at .*\)$/, '')).join(' + '),
        renewal: inv.billing_reason === 'subscription_cycle', invoice: inv.id });
    }
    if (!l.has_more || !l.data?.length) break;
    after = l.data.at(-1).id;
  }
  return out;
}

async function check(request, env) {
  const { key } = await request.json().catch(() => ({}));
  const k = readKey(key);
  if (!k) return json({ ok: false, error: 'That isn’t a Showcaller key (they start with UPS2-).' });
  const by = await signedBy(env, k);
  const cancelled = (await cancelledIds(request)).find((x) => x.id === k.payload.id) || null;
  const today = new Date().toISOString().slice(0, 10);
  return json({ ok: true, payload: k.payload, signedBy: by, cancelled, expired: !!(k.payload.exp && k.payload.exp < today) });
}

export async function adminApi(request, env) {
  const who = await accessUser(request, env);
  if (who.error) return json({ error: who.error }, who.status);
  const path = new URL(request.url).pathname.replace(/^\/admin\/api/, '');
  const m = request.method;
  try {
    if (path === '/me' && m === 'GET') return json({ email: who.email, products: PRODUCTS, addons: ADDONS, store: !!env.STRIPE_SECRET_KEY, signing: !!env.LICENSE_SIGNING_KEY, mail: !!env.RESEND_API_KEY });
    if (path === '/stats' && m === 'GET') return stats(request, env, { trusted: true });
    if (path === '/keys' && m === 'GET') {
      const [made, sold] = await Promise.all([
        STORE(env).fetch('https://installs/admin-keys').then((x) => x.json()).then((x) => x.keys || []),
        storeKeys(env).catch((e) => ({ error: e.message })),
      ]);
      return json({ made, sold, cancelled: await cancelledIds(request) });
    }
    if (path === '/make' && m === 'POST') { if (!env.LICENSE_SIGNING_KEY) return json({ error: 'LICENSE_SIGNING_KEY isn’t set.' }, 503); return make(request, env, who); }
    if (path === '/resend' && m === 'POST') return resend(request, env);
    if (path === '/check' && m === 'POST') return check(request, env);
  } catch (e) { console.log('admin', e.message); return json({ error: 'Something went wrong. Try again.' }, 500); }
  return json({ error: 'Not found' }, 404);
}

// In the HubInstalls Durable Object: keys made in the web Admin (newest first, at most 5,000)
export async function adminKeyStore(storage, request, path) {
  if (path === '/admin-key') {
    const rec = await request.json();
    await storage.put(`ak:${rec.at}:${rec.id}`, rec);
    return Response.json({ ok: true });
  }
  if (path === '/admin-keys') {
    const all = await storage.list({ prefix: 'ak:', reverse: true, limit: 5000 });
    return Response.json({ keys: [...all.values()] });
  }
  return null;
}
