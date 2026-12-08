// node --test test/  admin.js: Cloudflare Access sign-in check, making a key, checking a key
import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { accessUser, adminApi, readKey } from '../admin.js';

const rsa = await webcrypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await webcrypto.subtle.exportKey('jwk', rsa.publicKey)), kid: 'k1' };
const ed = await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
const pkcs8 = Buffer.from(await webcrypto.subtle.exportKey('pkcs8', ed.privateKey)).toString('base64');
const env = { ACCESS_TEAM: 'gotham.cloudflareaccess.com', ACCESS_AUD: 'aud123', ADMIN_EMAILS: 'Boss@Example.com', LICENSE_SIGNING_KEY: pkcs8, RESEND_API_KEY: 're_x', CONTACT_TO: 'team@example.com' };
const b64u = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
async function jwt(claims, key = rsa.privateKey) {
  const h = b64u({ alg: 'RS256', kid: 'k1' }), p = b64u({ iss: 'https://gotham.cloudflareaccess.com', aud: ['aud123'], exp: Math.floor(Date.now() / 1000) + 600, email: 'boss@example.com', ...claims });
  const s = Buffer.from(await webcrypto.subtle.sign('RSASSA-PKCS1-v1_5', key, Buffer.from(`${h}.${p}`))).toString('base64url');
  return `${h}.${p}.${s}`;
}
const stored = [], mails = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  if (u.pathname === '/cdn-cgi/access/certs') return Response.json({ keys: [jwk] });
  if (u.host === 'api.resend.com') { mails.push(JSON.parse(init.body)); return Response.json({ id: 'm' }); }
  if (u.pathname === '/license/cancelled.json') return Response.json({ list: b64u({ v: 1, keys: [{ id: 'WEB-DEAD0001', from: '2026-01-01' }] }), sig: 'x' });
  return new Response('{}', { status: 404 });
};
const kv = new Map();
env.HUB_INSTALLS = { idFromName: () => 'x', get: () => ({ fetch: async (url, init = {}) => {
  const p = new URL(url).pathname;
  if (p === '/admin-key') { const r = JSON.parse(init.body); kv.set(r.id, r); stored.push(r); return Response.json({ ok: true }); }
  if (p === '/admin-keys') return Response.json({ keys: [...kv.values()] });
  return new Response('{}', { status: 404 });
} }) };
const req = async (path, body, token) => new Request(`https://showcallerstudio.com/admin/api${path}`, { method: body ? 'POST' : 'GET', headers: { 'cf-access-jwt-assertion': token ?? (await jwt({})), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });

test('Access: closed without settings, refuses bad tokens and other people', async () => {
  assert.equal((await accessUser(await req('/me'), {})).status, 503);
  assert.equal((await accessUser(await req('/me'), env)).email, 'boss@example.com');
  assert.equal((await accessUser(await req('/me', null, await jwt({ email: 'someone@else.com' })), env)).status, 403);
  assert.equal((await accessUser(await req('/me', null, await jwt({ aud: ['other'] })), env)).status, 401);
  assert.equal((await accessUser(await req('/me', null, await jwt({ exp: 1 })), env)).status, 401);
  const other = await webcrypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign']);
  assert.equal((await accessUser(await req('/me', null, await jwt({}, other.privateKey)), env)).status, 401);
  assert.equal((await adminApi(await req('/make', { to: 'x', p: ['switcher'] }, ''), env)).status, 401);
});

test('make a key: signed with the web key, saved, emailed; then checked', async () => {
  const r = await (await adminApi(await req('/make', { to: 'Acme Church', email: 'av@acme.org', p: ['switcher', 'nope'], f: ['led'], seats: 3, exp: '2027-01-31', send: true, note: 'PO 12' }), env)).json();
  assert.ok(r.ok && /^WEB-[0-9A-F]{8}$/.test(r.id) && r.sent);
  const k = readKey(r.key);
  assert.deepEqual(k.payload.p, ['switcher']); assert.deepEqual(k.payload.f, ['led']); assert.equal(k.payload.seats, 3); assert.equal(k.payload.src, 'admin'); assert.equal(k.payload.exp, '2027-01-31');
  assert.ok(await webcrypto.subtle.verify('Ed25519', ed.publicKey, k.sig, k.body));
  assert.equal(stored[0].note, 'PO 12'); assert.equal(stored[0].by, 'boss@example.com');
  assert.equal(mails[0].to[0], 'av@acme.org'); assert.ok(mails[0].text.includes(r.key));
  const c = await (await adminApi(await req('/check', { key: r.key }), env)).json();
  assert.equal(c.signedBy, 'Website (store or web Admin)'); assert.equal(c.cancelled, null); assert.equal(c.expired, false);
  const bad = await (await adminApi(await req('/check', { key: r.key.slice(0, -4) + 'AAAA' }), env)).json();
  assert.equal(bad.signedBy, null);
  const l = await (await adminApi(await req('/keys'), env)).json();
  assert.equal(l.made.length, 1); assert.equal(l.cancelled[0].id, 'WEB-DEAD0001');
});

test('make a key: needs a name and an app', async () => {
  assert.equal((await adminApi(await req('/make', { p: ['switcher'] }), env)).status, 400);
  assert.equal((await adminApi(await req('/make', { to: 'x', p: [] }), env)).status, 400);
});
