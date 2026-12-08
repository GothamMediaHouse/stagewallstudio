// Online purchase through Stripe (Checkout, Billing and Invoicing), used by worker.js:
//   POST /api/checkout        makes a Checkout page for one item of catalog.js and returns its address
//   POST /api/stripe-webhook  Stripe's signed calls: every paid invoice that holds catalog items gets a license key,
//                             emailed to the buyer (copy to CONTACT_TO) and kept on the invoice in Stripe. That covers
//                             Checkout purchases, yearly renewals, and invoices made by hand in the Stripe Dashboard
//                             (Invoicing: churches and schools that pay by invoice), so all three send keys the same way.
//   GET  /api/order?s=…       the thank-you page asks for the key here
//   GET  /api/store           whether buying online is open (the Buy button stays hidden until it is)
//   GET  /api/prices          what the Buy page (public/buy/) lists: catalog items on sale with their prices from Stripe
// Settings (Cloudflare → Workers & Pages → stagewallstudio → Settings → Variables and secrets):
//   STRIPE_SECRET_KEY      (secret)  sk_live_… of the Showcaller Studio Stripe account (or sk_test_… to try it out)
//   STRIPE_WEBHOOK_SECRET  (secret)  whsec_… from the webhook endpoint for /api/stripe-webhook
//   LICENSE_SIGNING_KEY    (secret)  the line in web-store-key-for-cloudflare.txt in the private Admin folder
//   STORE_OPEN             (text)    "yes" opens buying with a live key. Until then only a test key (sk_test_…) can check out.
//   PORTAL_URL             (text)    optional: the Stripe customer portal login link, put in yearly buyers' emails
//   FOUNDING_CODE, FOUNDING_PERCENT, FOUNDING_UNTIL (text)  optional: the launch promotion code made in Stripe, its % off
//                                    and an end date in words; the Buy page shows the code and the price with it
//   RESEND_API_KEY, CONTACT_TO, CONTACT_FROM: the same ones the demo form uses
// Webhook events to send (Stripe → Developers → Webhooks → the /api/stripe-webhook endpoint):
//   invoice.paid, invoice.payment_failed, customer.subscription.created, customer.subscription.updated,
//   customer.subscription.deleted, checkout.session.completed, charge.refunded, charge.dispute.created,
//   radar.early_fraud_warning.created
import { json } from './contact.js';
import { CATALOG, lookupKey, itemFromLookup } from './catalog.js';

const SITE = 'https://showcallerstudio.com';
const DAY = 86400e3;
const GRACE_DAYS = 14; // a yearly key runs this long past the paid year, so a late renewal never stops a show
const ymd = (t) => new Date(t).toISOString().slice(0, 10);
const addYear = (t) => { const d = new Date(t); d.setUTCFullYear(d.getUTCFullYear() + 1); return ymd(d); };
const clean = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const idOf = (x) => (x && typeof x === 'object' ? x.id : x) || null;

// Buying is open with a live key only once STORE_OPEN is "yes"; a test key always works, for trying it out
export const storeLive = (env) => !!(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && env.LICENSE_SIGNING_KEY)
  && (env.STORE_OPEN === 'yes' || String(env.STRIPE_SECRET_KEY).startsWith('sk_test_'));

// What's being bought, worked out here from the choices (never from a price the page sends).
// { item, n, start } names a catalog item; the old Screens calculator's { term, led, proj } still works.
export function order(d) {
  let item = typeof d.item === 'string' ? d.item : null;
  if (!item && ['year', 'month', 'week'].includes(d.term)) {
    item = d.term !== 'year' ? `screens-${d.term}` : d.led && d.proj ? 'screens-everything' : d.led ? 'screens-led' : d.proj ? 'screens-projection' : 'screens';
  }
  const c = item && Object.hasOwn(CATALOG, item) ? CATALOG[item] : null;
  if (!c) return { error: 'Pick something to buy.' };
  const n = Math.round(Number(d.n ?? 1));
  if (!(n >= 1 && n <= 20)) return { error: 'Pick 1 to 20 computers.' };
  let start = null;
  if (c.kind === 'rental') {
    start = /^\d{4}-\d{2}-\d{2}$/.test(String(d.start || '')) ? d.start : ymd(Date.now());
    const s = Date.parse(start + 'T00:00:00Z'), today = Date.parse(ymd(Date.now()) + 'T00:00:00Z');
    if (!(s >= today - DAY && s <= today + 365 * DAY)) return { error: 'Pick a first show day within the next year.' };
  }
  return { item, n, start, ...c };
}

export async function stripe(env, method, path, params) {
  const body = params ? new URLSearchParams(params).toString() : undefined;
  const r = await fetch(`https://api.stripe.com/v1${path}${method === 'GET' && body ? `?${body}` : ''}`, {
    method,
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, ...(method === 'GET' ? {} : { 'Content-Type': 'application/x-www-form-urlencoded' }) },
    body: method === 'GET' ? undefined : body,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Stripe ${r.status}: ${j.error?.message || 'no detail'}`);
  return j;
}

// The active Price for a catalog item (made by scripts/stripe-catalog.mjs)
async function priceFor(env, item) {
  const l = await stripe(env, 'GET', '/prices', { 'lookup_keys[]': lookupKey(item), active: 'true', limit: '1' });
  if (!l.data?.[0]) throw new Error(`No active Stripe price with lookup key ${lookupKey(item)}: run scripts/stripe-catalog.mjs`);
  return l.data[0];
}

export async function checkout(request, env) {
  if (!storeLive(env)) return json({ error: 'Online purchase isn’t open yet. Book a demo and we’ll send a key.' }, 503);
  let d; try { d = await request.json(); } catch { return json({ error: 'That request couldn’t be read.' }, 400); }
  const o = order(d);
  if (o.error) return json({ error: o.error }, 400);
  if (o.sell === false) return json({ error: 'That one isn’t on sale online yet. Book a demo and we’ll sort it out.' }, 400);
  const meta = { item: o.item, ...(o.start ? { start: o.start } : {}) };
  const yearly = o.kind === 'yearly';
  try {
    const price = await priceFor(env, o.item);
    const p = {
      mode: yearly ? 'subscription' : 'payment',
      'line_items[0][price]': price.id,
      'line_items[0][quantity]': String(o.n),
      'custom_fields[0][key]': 'licensee',
      'custom_fields[0][label][type]': 'custom',
      'custom_fields[0][label][custom]': 'Name on the license (studio or company)',
      'custom_fields[0][type]': 'text',
      'custom_fields[0][optional]': 'true',
      'custom_fields[0][text][maximum_length]': '60',
      'automatic_tax[enabled]': 'true',      // Stripe Tax: collected only where the account has a tax registration
      'tax_id_collection[enabled]': 'true',  // VAT/GST numbers for business buyers abroad (reverse charge)
      billing_address_collection: 'auto',
      allow_promotion_codes: 'true',         // launch and church/school discounts are promotion codes in Stripe
      success_url: `${SITE}/thanks.html?s={CHECKOUT_SESSION_ID}`,
      cancel_url: `${SITE}/buy/`,
    };
    for (const [k, v] of Object.entries(meta)) p[`metadata[${k}]`] = v;
    if (yearly) {
      for (const [k, v] of Object.entries(meta)) p[`subscription_data[metadata][${k}]`] = v;
    } else {
      // A paid invoice (PDF receipt) for one-time purchases too, so every sale reaches the key-making code the same way
      p.customer_creation = 'always';
      // (no invoice_data: Stripe Managed Payments refuses it; the key code reads the item and start day from the session)
      p['invoice_creation[enabled]'] = 'true';
    }
    const s = await stripe(env, 'POST', '/checkout/sessions', p);
    return json({ url: s.url });
  } catch (e) { console.log('checkout', e.message); return json({ error: 'The checkout page couldn’t be opened. Please try again in a minute.' }, 502); }
}

// ---------- Stripe's signed calls ----------
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
export async function stripeSignatureOk(raw, header, secret, now = Date.now()) {
  const parts = Object.fromEntries(String(header || '').split(',').map((x) => x.split('=')).filter((x) => x.length === 2 && x[0] !== 'v1'));
  const sigs = String(header || '').split(',').filter((x) => x.startsWith('v1=')).map((x) => x.slice(3));
  const t = Number(parts.t);
  if (!t || !sigs.length || Math.abs(now / 1000 - t) > 300) return false;
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const want = hex(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`${t}.${raw}`)));
  return sigs.some((s) => s.length === want.length && [...s].reduce((a, c, i) => a | (c.charCodeAt(0) ^ want.charCodeAt(i)), 0) === 0);
}

// ---------- license keys, in the same form the apps (sc-license.js) and the Admin app use ----------
// p: the apps it unlocks; c: the client, so a newer key (a renewal, or an added app) replaces the older one in the apps;
// exp: the day it stops (none for a one-time license); upd: updates included until this day.
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export async function makeKey(env, { to, c, seats, exp, upd, p, addons = [], src = 'web' }) {
  const der = Uint8Array.from(atob(String(env.LICENSE_SIGNING_KEY).trim()), (ch) => ch.charCodeAt(0));
  let k;
  try { k = await crypto.subtle.importKey('pkcs8', der, { name: 'Ed25519' }, false, ['sign']); }
  catch { k = await crypto.subtle.importKey('pkcs8', der, { name: 'NODE-ED25519', namedCurve: 'NODE-ED25519' }, false, ['sign']); }
  const id = 'WEB-' + hex(crypto.getRandomValues(new Uint8Array(4))).toUpperCase();
  const payload = { v: 1, id, to, ...(c ? { c } : {}), seats, ...(exp ? { exp } : {}), ...(upd ? { upd } : {}), ...(p?.length ? { p } : {}),
    ...(addons.length ? { f: addons } : {}), iat: ymd(Date.now()), src };
  const body = new TextEncoder().encode(JSON.stringify(payload));
  const sig = await crypto.subtle.sign(k.algorithm.name === 'Ed25519' ? 'Ed25519' : { name: 'NODE-ED25519' }, k, body);
  return { payload, key: `UPS2-${b64url(body)}.${b64url(sig)}` };
}

export async function sendMail(env, msg) {
  if (!env.RESEND_API_KEY) return false;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.CONTACT_FROM || 'Showcaller Studio <hello@showcallerstudio.com>', ...msg }),
  });
  if (!r.ok) console.log('resend', r.status, await r.text().catch(() => ''));
  return r.ok;
}
const team = (env) => String(env.CONTACT_TO || '').split(',').map((x) => x.trim()).filter(Boolean);
const tellTeam = (env, subject, text) => (team(env).length ? sendMail(env, { to: team(env), subject, text }) : false);

// ---------- invoices: the same shapes on old and new Stripe API versions ----------
const invSubscription = (inv) => idOf(inv.subscription) || idOf(inv.parent?.subscription_details?.subscription);
const invSubMeta = (inv) => inv.subscription_details?.metadata || inv.parent?.subscription_details?.metadata || {};
const linePrice = (l) => l.price || l.pricing?.price_details?.price || null; // object (old versions) or id (2025-03-31 on)
async function invPaymentIntent(env, inv) {
  if (inv.payment_intent) return idOf(inv.payment_intent);
  try {
    const x = await stripe(env, 'GET', `/invoices/${inv.id}`, { 'expand[]': 'payments' });
    return idOf(x.payments?.data?.find((p) => p.status === 'paid')?.payment?.payment_intent) || null;
  } catch { return null; }
}
// The catalog items on an invoice, with how many computers and the period each line covers
async function catalogLines(env, inv) {
  let lines = inv.lines?.data || [];
  if (inv.lines?.has_more) lines = (await stripe(env, 'GET', `/invoices/${inv.id}/lines`, { limit: '100' })).data;
  const out = [];
  for (const l of lines) {
    let pr = linePrice(l);
    if (!pr) continue;
    if (typeof pr === 'string' || pr.lookup_key === undefined) pr = await stripe(env, 'GET', `/prices/${idOf(pr)}`);
    const item = itemFromLookup(pr.lookup_key);
    if (item) out.push({ item, ...CATALOG[item], qty: Math.max(1, Number(l.quantity) || 1), periodEnd: (l.period?.end || 0) * 1000 });
  }
  return out;
}
// The Checkout page this invoice came from, if any (for the name typed on it)
async function sessionFor(env, { pi, sub }) {
  const q = pi ? { payment_intent: pi } : sub ? { subscription: sub } : null;
  if (!q) return null;
  try { return (await stripe(env, 'GET', '/checkout/sessions', { ...q, limit: '1' })).data?.[0] || null; } catch { return null; }
}

// What one paid invoice's key unlocks, and until when
export function keyTerms(lines, { start, now = Date.now() }) {
  const p = [...new Set(lines.flatMap((l) => l.p))], addons = [...new Set(lines.flatMap((l) => l.f || []))];
  const seats = Math.max(...lines.map((l) => l.qty));
  const ends = lines.map((l) => (l.kind === 'license' ? null
    : l.kind === 'yearly' ? ymd((l.periodEnd || Date.parse(addYear(now))) + GRACE_DAYS * DAY)
    : ymd(Date.parse((start || ymd(now)) + 'T00:00:00Z') + (l.days - 1) * DAY)));
  const exp = ends.includes(null) ? null : ends.sort().at(-1);
  const upd = lines.some((l) => l.kind === 'license') ? addYear(now) : null;
  return { p, addons, seats, exp, upd };
}

// A paid invoice with catalog items: make the key once (it's kept on the invoice, so a repeated call sends nothing new)
export async function fulfilInvoice(env, invoice) {
  const inv = await stripe(env, 'GET', `/invoices/${invoice.id}`); // fresh: a retried event still shows the invoice before its key
  if (inv.metadata?.license_key) return { done: false, key: inv.metadata.license_key };
  if (inv.status !== 'paid') return { pending: true };
  const lines = await catalogLines(env, inv);
  if (!lines.length) return { skipped: true }; // not a Showcaller license (a Sessions subscription, say)
  const sub = invSubscription(inv), pi = await invPaymentIntent(env, inv);
  const cs = await sessionFor(env, { pi: sub ? null : pi, sub: inv.billing_reason === 'subscription_create' ? sub : null });
  const meta = { ...invSubMeta(inv), ...(cs?.metadata || {}), ...(inv.metadata || {}) };
  const named = meta.licensee || (cs?.custom_fields || []).find((f) => f.key === 'licensee')?.text?.value;
  const email = inv.customer_email || cs?.customer_details?.email || '';
  const to = clean(named || inv.customer_name || cs?.customer_details?.name || email || 'Showcaller customer', 60);
  const terms = keyTerms(lines, { start: meta.start });
  // A sandbox (test card) purchase still sends a real signed key, so it only runs 3 days: a test payment never buys a license
  if (inv.livemode === false) { const t3 = ymd(Date.now() + 3 * DAY); if (!terms.exp || terms.exp > t3) terms.exp = t3; }
  const { payload, key } = await makeKey(env, { to, c: inv.customer ? `stripe:${idOf(inv.customer)}` : null, ...terms });
  // Kept on the invoice (and its payment): the thank-you page reads it, the Admin app imports it, and it's never made twice
  const md = { 'metadata[license_key]': key, 'metadata[license_id]': payload.id, 'metadata[licensee]': to, 'metadata[exp]': terms.exp || 'never' };
  await stripe(env, 'POST', `/invoices/${inv.id}`, md);
  if (pi) await stripe(env, 'POST', `/payment_intents/${pi}`, md).catch((e) => console.log('pi metadata', e.message));

  const renewal = inv.billing_reason === 'subscription_cycle';
  const what = `${lines.map((l) => l.name).join(' + ')}, ${terms.seats} computer${terms.seats === 1 ? '' : 's'}`;
  const amount = `${(inv.currency || 'usd').toUpperCase()} ${((inv.amount_paid || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
  const until = terms.exp ? `ends ${terms.exp}` : `never ends; updates included until ${terms.upd}`;
  const steps = ['Open the app (or Showcaller Hub) on the computer.', 'Go to Settings → License.', 'Paste the whole key below (it starts with UPS2-) and press Save.'];
  const portal = sub && env.PORTAL_URL ? `\nTo change your card, see invoices or stop renewing: ${env.PORTAL_URL}\n` : '';
  const intro = renewal ? `Thank you for renewing. Here is your key for the new year: it replaces last year's.` : `Thank you for buying ${lines.map((l) => l.name).join(' + ')}.`;
  const text = `${intro}\n\n${what}\nLicensed to: ${to}\nKey ${payload.id}, ${until}\n\nTo enter it:\n${steps.map((x, i) => `${i + 1}. ${x}`).join('\n')}\n\n${key}\n${portal}\n`
    + `If the app isn't installed yet, reply to this email and we'll send the installer.\n\nShowcaller Studio, Gotham Media House`;
  const html = `<div style="font:15px/1.6 system-ui,sans-serif;max-width:560px">`
    + `<p>${esc(intro)}</p>`
    + `<p><b>${esc(what)}</b><br>Licensed to ${esc(to)}<br>Key ${esc(payload.id)}, ${esc(until)}</p>`
    + `<p>To enter it:</p><ol>${steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>`
    + `<p style="font:13px/1.5 ui-monospace,Menlo,monospace;word-break:break-all;background:#f3f3f1;padding:12px;border-radius:6px">${esc(key)}</p>`
    + (portal ? `<p><a href="${esc(env.PORTAL_URL)}">Change your card, see invoices or stop renewing</a></p>` : '')
    + `<p>If the app isn’t installed yet, reply to this email and we’ll send the installer.</p><p>Showcaller Studio, Gotham Media House</p></div>`;
  const t = team(env);
  if (email) await sendMail(env, { to: [email], ...(t.length ? { reply_to: t[0] } : {}), subject: `Your ${lines[0].name} license key (${payload.id})`, text, html });
  if (t.length) await sendMail(env, { to: t, ...(email ? { reply_to: email } : {}), subject: `${renewal ? 'Renewed' : 'Sold online'}: ${what} to ${to} (${amount})`,
    text: `${what}\nLicensed to: ${to}\nBuyer: ${inv.customer_name || ''} <${email}>\nPaid: ${amount}\nKey ${payload.id}, ${until}\nStripe: https://dashboard.stripe.com/invoices/${inv.id}\n\nIn the Admin app, Sales → Import from Stripe adds it with the sale filled in.\n\n${key}\n` });
  return { done: true, key };
}

// Money taken back (a refund, a dispute, a fraud warning): the key isn't cancelled on its own, because only the Admin
// app can sign the cancelled-keys list. Tell the team which key it was, so they can cancel it there.
async function moneyBack(env, ev) {
  const o = ev.data.object;
  const charge = ev.type === 'charge.refunded' ? o : await stripe(env, 'GET', `/charges/${idOf(o.charge)}`).catch(() => null);
  if (ev.type === 'charge.refunded' && !o.refunded) return; // a part refund keeps the key
  const pi = idOf(charge?.payment_intent);
  const md = pi ? (await stripe(env, 'GET', `/payment_intents/${pi}`).catch(() => ({}))).metadata || {} : {};
  if (!md.license_id) return; // not a license sale (a Sessions subscription, say)
  const what = { 'charge.refunded': 'Refunded in full', 'charge.dispute.created': 'Disputed by the buyer', 'radar.early_fraud_warning.created': 'Fraud warning from the card issuer' }[ev.type];
  await tellTeam(env, `${what}: key ${md.license_id} (${md.licensee || ''})`,
    `${what}.\nKey ${md.license_id} for ${md.licensee || ''}\nStripe: https://dashboard.stripe.com/payments/${pi}\n\n`
    + `If the money isn't coming back, cancel the key in the Admin app (Cancel key), so it stops working in the apps.\n`);
}

export async function webhook(request, env) {
  if (!env.STRIPE_WEBHOOK_SECRET || !env.STRIPE_SECRET_KEY) return json({ error: 'Not set up' }, 503);
  const raw = await request.text();
  if (!(await stripeSignatureOk(raw, request.headers.get('Stripe-Signature'), env.STRIPE_WEBHOOK_SECRET))) return json({ error: 'Bad signature' }, 400);
  let ev; try { ev = JSON.parse(raw); } catch { return json({ error: 'Bad body' }, 400); }
  try {
    // Showcaller Sessions subscriptions (sessions-accounts.js) carry the account in their metadata
    if (isSessionsEvent(ev)) { await sessionsBilling(env, ev); return json({ received: true }); }
    const o = ev.data?.object || {};
    switch (ev.type) {
      case 'invoice.paid':
        if (!env.LICENSE_SIGNING_KEY) return json({ error: 'Not set up' }, 503);
        await fulfilInvoice(env, o); break;
      case 'invoice.payment_failed':
        // Stripe retries the card and emails the buyer (Billing → Revenue recovery settings); the team hears once
        if (o.attempt_count === 1 && (await catalogLines(env, o)).length) await tellTeam(env, `Renewal payment failed: ${o.customer_name || o.customer_email || ''}`,
          `Stripe is retrying it. The key keeps working until ${GRACE_DAYS} days after the paid year ends.\nhttps://dashboard.stripe.com/invoices/${o.id}\n`);
        break;
      case 'customer.subscription.deleted':
        if (o.metadata?.item) await tellTeam(env, `Yearly plan ended: ${o.metadata.item}`,
          `The subscription stopped renewing. The last key ends on its own date, so nothing needs cancelling.\nhttps://dashboard.stripe.com/subscriptions/${o.id}\n`);
        break;
      case 'charge.refunded': case 'charge.dispute.created': case 'radar.early_fraud_warning.created':
        await moneyBack(env, ev); break;
      default: // checkout.session.completed and the rest: the key comes from invoice.paid
    }
  } catch (e) { console.log('webhook', ev.type, e.message); return json({ error: 'Try again' }, 500); } // Stripe retries
  return json({ received: true });
}

// Showcaller Sessions: a subscription's state goes onto its account (the app is locked without an active one)
const isSessionsEvent = (ev) => { const o = ev.data?.object || {}; return !!(o.metadata?.sessions_acct || o.subscription_details?.metadata?.sessions_acct) && /^(checkout\.session\.completed|customer\.subscription\.(created|updated|deleted))$/.test(ev.type); };
export async function sessionsBilling(env, ev) {
  let sub = ev.data.object;
  if (ev.type === 'checkout.session.completed') { if (!sub.subscription) return; sub = await stripe(env, 'GET', `/subscriptions/${encodeURIComponent(sub.subscription)}`); }
  const a = sub.metadata?.sessions_acct; if (!/^[a-f0-9]{32}$/.test(a || '')) return;
  const end = sub.current_period_end || sub.items?.data?.[0]?.current_period_end || 0;
  const plan = { status: sub.status, until: end * 1000, customer: sub.customer, sub: sub.id, cancelAt: sub.cancel_at ? sub.cancel_at * 1000 : 0 };
  const r = await env.SESSIONS_ROOM.get(env.SESSIONS_ROOM.idFromName(`acct:${a}`)).fetch(new Request('https://acct.sessions/plan', { method: 'POST', body: JSON.stringify(plan) }));
  if (!r.ok) throw new Error(`account ${r.status}`);
}

// The thank-you page: shows the key once the payment has gone through
export async function orderStatus(request, env) {
  const id = new URL(request.url).searchParams.get('s') || '';
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(id) || !env.STRIPE_SECRET_KEY) return json({ error: 'No such order' }, 404);
  try {
    const s = await stripe(env, 'GET', `/checkout/sessions/${id}`, { 'expand[0]': 'payment_intent', 'expand[1]': 'invoice' });
    const md = s.invoice?.metadata?.license_key ? s.invoice.metadata : s.payment_intent?.metadata || {};
    if (!md.license_key) return json({ pending: true, paid: s.payment_status === 'paid' });
    return json({ key: md.license_key, id: md.license_id, to: md.licensee, exp: md.exp === 'never' ? 'never (one-time license)' : md.exp, email: s.customer_details?.email || '' });
  } catch (e) { console.log('order', e.message); return json({ error: 'That order couldn’t be looked up.' }, 502); }
}

export const storeOpen = (request, env) => json({ open: storeLive(env) });

// The Buy page's list. Amounts come from Stripe (so a price changed there shows here without a deploy), kept 5 minutes;
// without a key, or if Stripe can't be reached, the catalog's own amounts are shown instead.
let priceCache = { at: 0, key: '', amounts: null };
async function stripeAmounts(env) {
  if (!env.STRIPE_SECRET_KEY) return {};
  if (priceCache.amounts && priceCache.key === env.STRIPE_SECRET_KEY && Date.now() - priceCache.at < 300e3) return priceCache.amounts;
  const items = Object.keys(CATALOG), amounts = {};
  for (let i = 0; i < items.length; i += 10) { // Stripe takes at most 10 lookup keys a call
    const p = { active: 'true', limit: '100' };
    items.slice(i, i + 10).forEach((it, j) => { p[`lookup_keys[${j}]`] = lookupKey(it); });
    const l = await stripe(env, 'GET', '/prices', p);
    for (const pr of l.data || []) {
      const it = itemFromLookup(pr.lookup_key);
      if (it && pr.unit_amount != null) amounts[it] = { usd: pr.unit_amount / 100, currency: pr.currency };
    }
  }
  priceCache = { at: Date.now(), key: env.STRIPE_SECRET_KEY, amounts };
  return amounts;
}
export async function prices(request, env) {
  let amounts = {};
  try { amounts = await stripeAmounts(env); } catch (e) { console.log('prices', e.message); }
  const items = Object.entries(CATALOG).filter(([, c]) => c.sell !== false)
    .map(([item, c]) => ({ item, name: c.name, kind: c.kind, days: c.days || null, usd: amounts[item]?.usd ?? c.usd, currency: amounts[item]?.currency || 'usd', p: c.p, f: c.f || [] }));
  // Founding (launch) prices: a promotion code in Stripe that buyers type at checkout; the Buy page shows it and the price with it
  const off = Number(env.FOUNDING_PERCENT);
  const promo = env.FOUNDING_CODE && off > 0 && off < 100 ? { code: clean(env.FOUNDING_CODE, 40), off, until: clean(env.FOUNDING_UNTIL, 40) || null } : null;
  return json({ open: storeLive(env), test: String(env.STRIPE_SECRET_KEY || '').startsWith('sk_test_'), items, promo });
}
