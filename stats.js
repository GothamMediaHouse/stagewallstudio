// Download numbers for Gotham Media House: how often each app has been downloaded.
//   countDownload   every /download/<app>/<platform> click on the website (hub.js), counted by day, app and
//                   platform in the HubInstalls Durable Object (keys dl:<day>:<app>:<platform>, next to the
//                   Hub's install reports). Bots and link previews aren't counted; nothing about the visitor is kept.
//   GET /api/stats  { site: { <day>: { <app>: { <platform>: n } } }, github: [ { app, version, date, files } ] }
//                   GitHub's own download_count for every release file, which also counts the Hub's installs and
//                   updates (the Hub downloads from GitHub directly) and Gotham's own tests.
//                   Needs the STATS_KEY secret (Cloudflare → Workers → stagewallstudio → Settings → Variables and
//                   Secrets), sent as "Authorization: Bearer <key>". Without STATS_KEY the page stays closed.
// The page is public/stats/index.html: it asks for the key once and keeps it in that browser.
import { json } from './contact.js';

const REPO = 'GothamMediaHouse/stagewallstudio';
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|embed|curl|wget|python|go-http|headless|monitor|scan/i;
const store = (env) => env.HUB_INSTALLS.get(env.HUB_INSTALLS.idFromName('all'));

export function countDownload(request, env, ctx, app, platform) {
  if (request.method !== 'GET' || BOT.test(request.headers.get('user-agent') || '')) return;
  const day = new Date().toISOString().slice(0, 10);
  const p = store(env).fetch('https://installs/hit', { method: 'POST', body: JSON.stringify({ day, app, platform }) }).catch(() => {});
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
  const key = String(env.STATS_KEY || '');
  if (key.length < 12) return json({ error: 'The stats page isn’t switched on: set the STATS_KEY secret in Cloudflare.' }, 503);
  const got = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!same(got, key)) return json({ error: 'That key isn’t right.' }, 403);
  const [site, github] = await Promise.all([
    store(env).fetch('https://installs/hits').then((r) => r.json()).catch(() => ({})),
    githubCounts(env),
  ]);
  return new Response(JSON.stringify({ site, github, at: new Date().toISOString() }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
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
    const { day, app, platform } = await request.json();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^[a-z][a-z-]{0,30}$/.test(app) || !/^(mac-arm64|mac-x64|win-x64)$/.test(platform)) return Response.json({ ok: false }, { status: 400 });
    const k = `dl:${day}:${app}:${platform}`;
    await storage.put(k, ((await storage.get(k)) || 0) + 1);
    return Response.json({ ok: true });
  }
  if (path === '/hits') {
    const out = {};
    for (const [k, n] of await storage.list({ prefix: 'dl:' })) {
      const [, day, app, platform] = k.split(':');
      ((out[day] ||= {})[app] ||= {})[platform] = n;
    }
    return Response.json(out);
  }
  return null;
}
