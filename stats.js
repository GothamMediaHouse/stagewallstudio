// Download numbers for Gotham Media House: how often each app has been downloaded.
//   countDownload   every /download/<app>/<platform> click on the website (hub.js), counted by day, app and
//                   platform in the HubInstalls Durable Object (keys dl:<day>:<app>:<platform>, next to the
//                   Hub's install reports). Also counted, as plain totals: the visitor's country (Cloudflare's two
//                   letters) and where the click came from (the site page, another site's name, or "direct").
//                   Bots and link previews aren't counted; nothing that identifies a visitor is kept.
//   GET /api/stats  { site: { <day>: { <app>: { <platform>: n } } }, countries: { <day>: { <app>: { <cc>: n } } },
//                     refs: { <day>: { <app>: { <from>: n } } }, github: [ { app, version, date, files } ],
//                     installs: counts only from the Hub reports (installs.js; no client names or key ids),
//                     sales: web store totals from Stripe (paid invoices with a license key; no buyer names) }
//                   GitHub's own download_count for every release file, which also counts the Hub's installs and
//                   updates (the Hub downloads from GitHub directly) and Gotham's own tests.
//                   Needs the STATS_KEY secret (Cloudflare → Workers → stagewallstudio → Settings → Variables and
//                   Secrets), sent as "Authorization: Bearer <key>". Without STATS_KEY the page stays closed.
// The page is public/stats/index.html: it asks for the key once and keeps it in that browser.
import { json } from './contact.js';
import { adminSigned } from './admin-auth.js';

const REPO = 'GothamMediaHouse/stagewallstudio';
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|embed|curl|wget|python|go-http|headless|monitor|scan/i;
const store = (env) => env.HUB_INSTALLS.get(env.HUB_INSTALLS.idFromName('all'));

// Where a download click came from: a page on this site (/multiview/), another site's name, or direct
export function fromWhere(referer) {
  let u; try { u = new URL(referer); } catch { return 'direct'; }
  const host = u.hostname.replace(/^www\./, '');
  if (host === 'showcallerstudio.com' || host.endsWith('.workers.dev') || host === 'localhost') {
    const seg = u.pathname.split('/').filter(Boolean)[0];
    return seg && /^[a-z0-9-]{1,30}$/.test(seg) ? `/${seg}/` : '/';
  }
  return /^[a-z0-9.-]{1,60}$/.test(host) ? host : 'other';
}

export function countDownload(request, env, ctx, app, platform) {
  if (request.method !== 'GET' || BOT.test(request.headers.get('user-agent') || '')) return;
  const day = new Date().toISOString().slice(0, 10);
  const cc = /^[A-Z]{2}$/.test(request.cf?.country || '') ? request.cf.country : 'XX';
  const from = fromWhere(request.headers.get('referer') || '');
  const p = store(env).fetch('https://installs/hit', { method: 'POST', body: JSON.stringify({ day, app, platform, cc, from }) }).catch(() => {});
  if (ctx?.waitUntil) ctx.waitUntil(p);
}

// Constant-time compare, so the key can't be guessed a letter at a time
function same(a, b) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] || 0) ^ (y[i] || 0);
  return d === 0;
}

export async function stats(request, env) {
  // The Admin app signs with its key (X-Admin-Time + X-Admin-Sig over "showcaller-stats:<time>"); the web page sends STATS_KEY
  if (!(request.headers.get('x-admin-sig') && (await adminSigned(request, 'showcaller-stats')))) {
    const key = String(env.STATS_KEY || '');
    if (key.length < 12) return json({ error: 'The stats page isn’t switched on: set the STATS_KEY secret in Cloudflare.' }, 503);
    const got = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!same(got, key)) return json({ error: 'That key isn’t right.' }, 403);
  }
  const [hits, github, installs, sales] = await Promise.all([
    store(env).fetch('https://installs/hits').then((r) => r.json()).catch(() => ({})),
    githubCounts(env),
    store(env).fetch('https://installs/list').then((r) => r.json()).then((d) => installSummary(d.installs || [])).catch(() => null),
    salesSummary(env).catch((e) => ({ error: e.message })),
  ]);
  const { site = {}, countries = {}, refs = {} } = hits.site ? hits : { site: hits };
  return new Response(JSON.stringify({ site, countries, refs, github, installs, sales, at: new Date().toISOString() }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

// Every release's files and their download counts, newest first (null when GitHub doesn't answer). Kept for
// 10 minutes: without GITHUB_TOKEN, GitHub allows 60 requests an hour shared across Cloudflare's addresses.
async function githubCounts(env) {
  const cache = caches.default, key = new Request('https://showcallerstudio.com/__stats-github');
  const hit = await cache.match(key);
  if (hit) return hit.json();
  const out = await fromGitHub(env);
  if (out) await cache.put(key, new Response(JSON.stringify(out), { headers: { 'Cache-Control': 'max-age=600' } }));
  return out;
}
async function fromGitHub(env) {
  const out = [];
  try {
    for (let page = 1; page <= 10; page++) {
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=100&page=${page}`, {
        headers: { 'User-Agent': 'showcallerstudio.com', Accept: 'application/vnd.github+json', ...(env.GITHUB_TOKEN ? { Authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}) },
      });
      if (!r.ok) return null; // part of a list would show too few downloads
      const list = await r.json();
      for (const rel of list) {
        const m = String(rel.tag_name || '').match(/^([a-z][a-z-]*)-(\d+\.\d+\.\d+)$/);
        if (!m || rel.draft) continue;
        const files = {};
        for (const a of rel.assets || []) {
          const p = String(a.name || '').match(/(mac-arm64|mac-x64|win-x64)/);
          files[p ? p[1] : a.name] = (files[p ? p[1] : a.name] || 0) + (a.download_count || 0);
        }
        out.push({ app: m[1], version: m[2], date: String(rel.published_at || '').slice(0, 10), files });
      }
      if (list.length < 100) break;
    }
  } catch { return null; }
  return out;
}

// In the HubInstalls Durable Object (installs.js)
export async function hitStore(storage, request, path) {
  if (path === '/hit') {
    const { day, app, platform, cc, from } = await request.json();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^[a-z][a-z-]{0,30}$/.test(app) || !/^(mac-arm64|mac-x64|win-x64)$/.test(platform)) return Response.json({ ok: false }, { status: 400 });
    const ks = [`dl:${day}:${app}:${platform}`];
    if (/^[A-Z]{2}$/.test(cc || '')) ks.push(`dlc:${day}:${app}:${cc}`);
    if (/^[a-z0-9./-]{1,60}$/.test(from || '')) ks.push(`dlr:${day}:${app}:${from}`);
    const old = await storage.get(ks);
    await storage.put(Object.fromEntries(ks.map((k) => [k, (old.get(k) || 0) + 1])));
    return Response.json({ ok: true });
  }
  if (path === '/hits') {
    const out = { site: {}, countries: {}, refs: {} };
    for (const [prefix, into] of [['dl:', out.site], ['dlc:', out.countries], ['dlr:', out.refs]]) {
      for (const [k, n] of await storage.list({ prefix })) {
        const [, day, app, ...rest] = k.split(':');
        ((into[day] ||= {})[app] ||= {})[rest.join(':')] = n;
      }
    }
    return Response.json(out);
  }
  return null;
}

// The Hub reports (installs.js) as counts only: no install ids, client names or key ids leave the worker
export function installSummary(list, now = Date.now()) {
  const ago = (iso) => (now - Date.parse(iso || 0)) / 864e5;
  const inc = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
  const out = { total: list.length, active7: 0, active30: 0, new7: 0, new30: 0, licensed: 0, countries: {}, platforms: {}, hub: {}, apps: {}, newByDay: {} };
  for (const r of list) {
    if (ago(r.last) <= 7) out.active7++;
    if (ago(r.last) <= 30) out.active30++;
    if (ago(r.first) <= 7) out.new7++;
    if (ago(r.first) <= 30) out.new30++;
    if ((r.keys || []).length) out.licensed++;
    inc(out.countries, r.country || 'XX');
    inc(out.platforms, r.platform || 'unknown');
    if (r.hub) inc(out.hub, r.hub);
    if (r.first) inc(out.newByDay, String(r.first).slice(0, 10));
    for (const [app, v] of Object.entries(r.apps || {})) {
      const a = (out.apps[app] ||= { computers: 0, active30: 0, versions: {} });
      a.computers++; if (ago(r.last) <= 30) a.active30++; inc(a.versions, v);
    }
  }
  return out;
}

// Web store sales from Stripe: paid invoices that carry a license key (store.js puts it there), the last 400 days.
// Amounts as paid (after the founding discount, tax included). No buyer names or emails. Kept 5 minutes.
const SALES_DAYS = 400;
export async function salesSummary(env, { now = Date.now(), cached = true } = {}) {
  if (!env.STRIPE_SECRET_KEY) return null;
  const cache = cached && typeof caches !== 'undefined' ? caches.default : null, ck = new Request('https://showcallerstudio.com/__stats-sales');
  const hit = cache && (await cache.match(ck));
  if (hit) return hit.json();
  const { stripe } = await import('./store.js');
  const { CATALOG } = await import('./catalog.js');
  const names = Object.entries(CATALOG).sort((a, b) => b[1].name.length - a[1].name.length);
  const itemOf = (desc) => (names.find(([, c]) => String(desc || '').includes(c.name)) || [null])[0];
  const since = Math.floor(now / 1000) - SALES_DAYS * 86400;
  const live = !String(env.STRIPE_SECRET_KEY).includes('_test_');
  const sales = [];
  let after = null;
  for (let page = 0; page < 10; page++) {
    const q = { status: 'paid', limit: '100', 'created[gte]': String(since) };
    if (after) q.starting_after = after;
    const l = await stripe(env, 'GET', '/invoices', q);
    for (const inv of l.data || []) {
      if (!inv.metadata?.license_id) continue;
      const lines = (inv.lines?.data || []).map((x) => ({ item: itemOf(x.description), qty: Number(x.quantity) || 1 })).filter((x) => x.item);
      const paid = inv.status_transitions?.paid_at || inv.created;
      sales.push({
        day: new Date(paid * 1000).toISOString().slice(0, 10), cents: inv.amount_paid || 0, currency: inv.currency || 'usd',
        items: lines.map((x) => x.item), seats: Math.max(1, ...lines.map((x) => x.qty)),
        renewal: inv.billing_reason === 'subscription_cycle', discounted: (inv.total_discount_amounts || []).some((d) => d.amount > 0),
        country: inv.customer_address?.country || null, pi: typeof inv.payment_intent === 'string' ? inv.payment_intent : inv.payment_intent?.id || null,
      });
    }
    if (!l.has_more || !l.data?.length) break;
    after = l.data.at(-1).id;
  }
  // Refunds on those sales
  const pis = new Set(sales.map((s) => s.pi).filter(Boolean));
  let refunded = 0, refunds = 0;
  try {
    const r = await stripe(env, 'GET', '/refunds', { limit: '100', 'created[gte]': String(since) });
    for (const f of r.data || []) if (f.status === 'succeeded' && pis.has(typeof f.payment_intent === 'string' ? f.payment_intent : f.payment_intent?.id)) { refunded += f.amount; refunds++; }
  } catch { /* the key may not read refunds */ }
  // Founding code uses
  let promo = null;
  if (env.FOUNDING_CODE) {
    try {
      const p = (await stripe(env, 'GET', '/promotion_codes', { code: env.FOUNDING_CODE, limit: '1' })).data?.[0];
      if (p) promo = { code: p.code, used: p.times_redeemed || 0, max: p.max_redemptions || p.coupon?.max_redemptions || null, active: !!p.active };
    } catch { /* no access */ }
  }
  for (const s of sales) delete s.pi;
  const out = { live, days: SALES_DAYS, sales: sales.sort((a, b) => (a.day < b.day ? 1 : -1)), refunded, refunds, promo };
  if (cache) await cache.put(ck, new Response(JSON.stringify(out), { headers: { 'Cache-Control': 'max-age=300' } }));
  return out;
}
