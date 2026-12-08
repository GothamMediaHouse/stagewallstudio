// node --test test/  (no packages needed): the store's key-making, with Stripe and Resend stood in for by a fake fetch
import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { order, keyTerms, fulfilInvoice, webhook, checkout, storeLive, stripeSignatureOk, prices } from '../store.js';
import { CATALOG, lookupKey, itemFromLookup } from '../catalog.js';

const kp = await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
const pkcs8 = Buffer.from(await webcrypto.subtle.exportKey('pkcs8', kp.privateKey)).toString('base64');
const env = { STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_x', LICENSE_SIGNING_KEY: pkcs8, RESEND_API_KEY: 're_x', CONTACT_TO: 'team@example.com' };

// A tiny Stripe: invoices, prices, payment intents, checkout sessions
function fakeStripe(db) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url), m = init.method || 'GET', body = new URLSearchParams(init.body || '');
    calls.push({ m, path: u.pathname, q: u.searchParams, body });
    const ok = (j) => new Response(JSON.stringify(j), { status: 200 });
    if (u.host === 'api.resend.com') return ok({ id: 'em' });
    const p = u.pathname.replace('/v1', '');
    let r;
    if ((r = p.match(/^\/invoices\/([^/]+)$/))) {
      const inv = db.invoices[r[1]];
      if (m === 'POST') for (const [k, v] of body) inv.metadata[k.slice(9, -1)] = v;
      return ok(inv);
    }
    if ((r = p.match(/^\/prices\/([^/]+)$/))) return ok(db.prices[r[1]]);
    if (p === '/prices') { const lk = [...u.searchParams].filter(([k]) => k.startsWith('lookup_keys[')).map(([, v]) => v); return ok({ data: Object.values(db.prices).filter((x) => lk.includes(x.lookup_key)) }); }
    if ((r = p.match(/^\/payment_intents\/([^/]+)$/))) { const pi = (db.pis[r[1]] ||= { id: r[1], metadata: {} }); for (const [k, v] of body) pi.metadata[k.slice(9, -1)] = v; return ok(pi); }
    if (p === '/checkout/sessions' && m === 'GET') return ok({ data: db.sessions || [] });
    if (p === '/checkout/sessions' && m === 'POST') return ok({ id: 'cs_test_1', url: 'https://checkout.stripe.com/x' });
    return new Response('{}', { status: 404 });
  };
  return calls;
}
const price = (item, id = `price_${item}`) => ({ id, lookup_key: lookupKey(item), recurring: CATALOG[item].kind === 'yearly' ? { interval: 'year' } : null });
const payload = (key) => JSON.parse(Buffer.from(key.slice(5).split('.')[0], 'base64url').toString());

test('catalog lookup keys round-trip', () => {
  for (const k of Object.keys(CATALOG)) assert.equal(itemFromLookup(lookupKey(k)), k);
  assert.equal(itemFromLookup('price_sessions'), null);
});

test('order: items and the old Screens calculator', () => {
  assert.equal(order({ item: 'switcher' }).item, 'switcher');
  assert.equal(order({ term: 'year', led: true, proj: true, n: 2 }).item, 'screens-everything');
  assert.equal(order({ term: 'week', n: 1 }).item, 'screens-week');
  assert.ok(order({ item: 'toString' }).error);
  assert.ok(order({ item: 'switcher', n: 50 }).error);
});

test('keyTerms: license never ends, yearly gets grace, rental from start', () => {
  const now = Date.parse('2027-01-10T12:00:00Z');
  const lic = keyTerms([{ ...CATALOG.suite, qty: 1 }], { now });
  assert.equal(lic.exp, null); assert.equal(lic.upd, '2028-01-10'); assert.ok(lic.p.includes('replay')); assert.ok(lic.p.includes('timer-pro') && lic.p.includes('multiview-pro'));
  const yr = keyTerms([{ ...CATALOG['screens-led'], qty: 3, periodEnd: Date.parse('2028-01-10T12:00:00Z') }], { now });
  assert.equal(yr.exp, '2028-01-24'); assert.deepEqual(yr.addons, ['led']); assert.equal(yr.seats, 3); assert.equal(yr.upd, null);
  const rent = keyTerms([{ ...CATALOG['screens-week'], qty: 1 }], { start: '2027-02-01', now });
  assert.equal(rent.exp, '2027-02-07');
});

test('a paid one-time invoice gets one key, once (newer API shape: price id under pricing)', async () => {
  const db = { prices: { price_switcher: price('switcher') }, pis: {}, sessions: [{ custom_fields: [{ key: 'licensee', text: { value: 'Grace Church' } }], customer_details: { email: 'a@b.c' }, metadata: { item: 'switcher' } }],
    invoices: { in_1: { id: 'in_1', status: 'paid', customer: 'cus_1', customer_email: 'a@b.c', currency: 'usd', amount_paid: 49900, billing_reason: 'manual', payment_intent: 'pi_1', metadata: {},
      lines: { data: [{ quantity: 1, pricing: { price_details: { price: 'price_switcher' } }, period: { end: 0 } }] } } } };
  const calls = fakeStripe(db);
  const r = await fulfilInvoice(env, { id: 'in_1' });
  assert.ok(r.done);
  const k = payload(r.key);
  assert.equal(k.to, 'Grace Church'); assert.deepEqual(k.p, ['switcher']); assert.equal(k.c, 'stripe:cus_1'); assert.equal(k.exp, undefined); assert.ok(k.upd);
  const ok = await webcrypto.subtle.verify('Ed25519', kp.publicKey, Buffer.from(r.key.slice(5).split('.')[1], 'base64url'), Buffer.from(r.key.slice(5).split('.')[0], 'base64url'));
  assert.ok(ok, 'signature checks out');
  assert.equal(db.invoices.in_1.metadata.license_key, r.key);
  assert.equal(db.pis.pi_1.metadata.license_id, k.id);
  assert.equal(calls.filter((c) => c.path === '/emails').length, 2);
  const again = await fulfilInvoice(env, { id: 'in_1' });
  assert.equal(again.done, false); assert.equal(again.key, r.key);
});

test('a Sessions invoice (no catalog price) is skipped; older API shape with embedded price', async () => {
  const db = { prices: {}, pis: {}, invoices: { in_2: { id: 'in_2', status: 'paid', metadata: {}, subscription: 'sub_9', lines: { data: [{ quantity: 1, price: { id: 'price_sess', lookup_key: null } }] } } } };
  fakeStripe(db);
  assert.ok((await fulfilInvoice(env, { id: 'in_2' })).skipped);
});

test('a yearly renewal key ends 14 days past the new period', async () => {
  const end = Date.parse('2028-03-01T00:00:00Z') / 1000;
  const db = { prices: { price_screens: price('screens') }, pis: {}, invoices: { in_3: { id: 'in_3', status: 'paid', customer: 'cus_2', customer_name: 'Studio X', currency: 'usd', amount_paid: 59000, billing_reason: 'subscription_cycle',
    parent: { subscription_details: { subscription: 'sub_1', metadata: { item: 'screens' } } }, metadata: {}, payment_intent: 'pi_3',
    lines: { data: [{ quantity: 2, price: price('screens'), period: { end } }] } } } };
  fakeStripe(db);
  const k = payload((await fulfilInvoice(env, { id: 'in_3' })).key);
  assert.equal(k.exp, '2028-03-15'); assert.equal(k.seats, 2); assert.deepEqual(k.p, ['studio']); assert.equal(k.to, 'Studio X');
});

test('checkout: closed with a live key until STORE_OPEN, subscription mode for yearly, tax on', async () => {
  assert.equal(storeLive({ ...env, STRIPE_SECRET_KEY: 'sk_live_x' }), false);
  assert.equal(storeLive({ ...env, STRIPE_SECRET_KEY: 'sk_live_x', STORE_OPEN: 'yes' }), true);
  const calls = fakeStripe({ prices: { price_screens: price('screens'), price_replay: price('replay') } });
  const req = (b) => new Request('https://x/api/checkout', { method: 'POST', body: JSON.stringify(b) });
  assert.equal((await checkout(req({ item: 'screens' }), { ...env, STRIPE_SECRET_KEY: 'sk_live_x' })).status, 503);
  assert.equal((await checkout(req({ item: 'screens', n: 2 }), env)).status, 200);
  let b = calls.find((c) => c.path === '/v1/checkout/sessions').body;
  assert.equal(b.get('mode'), 'subscription'); assert.equal(b.get('automatic_tax[enabled]'), 'true'); assert.equal(b.get('subscription_data[metadata][item]'), 'screens');
  await checkout(req({ item: 'replay' }), env);
  b = calls.filter((c) => c.path === '/v1/checkout/sessions').at(-1).body;
  assert.equal(b.get('mode'), 'payment'); assert.equal(b.get('invoice_creation[enabled]'), 'true'); assert.equal(b.get('line_items[0][price]'), 'price_replay');
});

test('webhook checks the signature', async () => {
  const raw = JSON.stringify({ type: 'ping', data: { object: {} } }), t = Math.floor(Date.now() / 1000);
  const k = await webcrypto.subtle.importKey('raw', new TextEncoder().encode('whsec_x'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = Buffer.from(await webcrypto.subtle.sign('HMAC', k, new TextEncoder().encode(`${t}.${raw}`))).toString('hex');
  assert.ok(await stripeSignatureOk(raw, `t=${t},v1=${sig}`, 'whsec_x'));
  const bad = await webhook(new Request('https://x', { method: 'POST', body: raw, headers: { 'Stripe-Signature': `t=${t},v1=00` } }), env);
  assert.equal(bad.status, 400);
  const good = await webhook(new Request('https://x', { method: 'POST', body: raw, headers: { 'Stripe-Signature': `t=${t},v1=${sig}` } }), env);
  assert.equal(good.status, 200);
});

test('Buy page list: items on sale only, amounts from Stripe, catalog amounts as fallback; unsold items refuse checkout', async () => {
  const calls = fakeStripe({ prices: { price_switcher: { ...price('switcher'), unit_amount: 29900, currency: 'usd' } } });
  const j = await (await prices(new Request('https://x/api/prices'), { ...env, STRIPE_SECRET_KEY: 'sk_test_list' })).json();
  assert.equal(j.open, true);
  assert.equal(j.items.find((x) => x.item === 'switcher').usd, 299);
  assert.equal(j.items.find((x) => x.item === 'suite').usd, CATALOG.suite.usd);
  assert.ok(!j.items.some((x) => x.item === 'playback'));
  assert.equal(calls.filter((c) => c.path === '/v1/prices').length, Math.ceil(Object.keys(CATALOG).length / 10));
  const r = await checkout(new Request('https://x/api/checkout', { method: 'POST', body: JSON.stringify({ item: 'playback' }) }), env);
  assert.equal(r.status, 400);
});
