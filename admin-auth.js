// Requests signed by the Admin app (on Gotham Media House's Mac) with the key that signs license keys: X-Admin-Time
// (ms) + X-Admin-Sig (Ed25519, base64url) over "<what>:<time>", accepted for 5 minutes. installs.js and stats.js use it.
// The Admin app's public key (the same as in sc-license.js)
const ADMIN_KEY = 'MCowBQYDK2VwAyEAvpyichJqpB8vsa2+8x/TeadG602NYx/7RV4XjNVv5hA=';
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64url = (s) => b64(String(s).replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (String(s).length % 4)) % 4));
export async function adminSigned(request, what = 'showcaller-installs') {
  const t = Number(request.headers.get('x-admin-time')), sig = request.headers.get('x-admin-sig') || '';
  if (!t || Math.abs(Date.now() - t) > 5 * 60e3 || !/^[A-Za-z0-9_-]{80,100}$/.test(sig)) return false;
  try {
    const key = await crypto.subtle.importKey('spki', b64(ADMIN_KEY), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify('Ed25519', key, b64url(sig), new TextEncoder().encode(`${what}:${t}`));
  } catch { return false; }
}

