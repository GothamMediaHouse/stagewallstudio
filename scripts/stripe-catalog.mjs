// Makes (or brings up to date) the store's Products and Prices in Stripe, from catalog.js. Safe to run again.
// Run it on your Mac, with the Showcaller Studio account's secret key, test key first:
//   STRIPE_SECRET_KEY=sk_test_… node scripts/stripe-catalog.mjs          (shows what it would do)
//   STRIPE_SECRET_KEY=sk_test_… node scripts/stripe-catalog.mjs --apply  (does it)
// Each item becomes a Product with the id sc_<item> and one Price with the lookup key sc_<item>. A changed price is made
// as a new Price that takes over the lookup key (the old one is archived), so subscriptions already running keep theirs.
// Prices are tax-exclusive (Stripe Tax adds sales tax or VAT on top where you're registered).
import { CATALOG, lookupKey, TAX_LICENSE, TAX_YEARLY } from '../catalog.js';

const KEY = process.env.STRIPE_SECRET_KEY, APPLY = process.argv.includes('--apply');
if (!KEY) { console.error('Set STRIPE_SECRET_KEY first (sk_test_… to try it).'); process.exit(1); }

async function stripe(method, path, params) {
  const body = params ? new URLSearchParams(params).toString() : undefined;
  const r = await fetch(`https://api.stripe.com/v1${path}${method === 'GET' && body ? `?${body}` : ''}`, {
    method, headers: { Authorization: `Bearer ${KEY}`, ...(method === 'GET' ? {} : { 'Content-Type': 'application/x-www-form-urlencoded' }) },
    body: method === 'GET' ? undefined : body,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(`Stripe ${r.status}: ${j.error?.message || 'no detail'}`); e.status = r.status; throw e; }
  return j;
}

console.log(`${KEY.startsWith('sk_live_') ? 'LIVE' : 'Test'} mode${APPLY ? '' : ' (dry run: add --apply to make changes)'}\n`);
for (const [item, c] of Object.entries(CATALOG)) {
  const id = lookupKey(item), cents = c.usd * 100, yearly = c.kind === 'yearly';
  const tax_code = yearly ? TAX_YEARLY : TAX_LICENSE;
  let product = null;
  try { product = await stripe('GET', `/products/${id}`); } catch (e) { if (e.status !== 404) throw e; }
  const desc = c.kind === 'license' ? 'One-time license, one year of updates included.' : yearly ? 'Yearly license, renews each year. Updates and support included.' : `License key for ${c.days} days from the first show day.`;
  if (!product) {
    console.log(`+ product ${id}: ${c.name}`);
    if (APPLY) product = await stripe('POST', '/products', { id, name: c.name, description: desc, tax_code, 'metadata[item]': item });
  } else if (product.name !== c.name || product.tax_code !== tax_code || !product.active) {
    console.log(`~ product ${id}: ${c.name}`);
    if (APPLY) product = await stripe('POST', `/products/${id}`, { name: c.name, description: desc, tax_code, active: 'true' });
  }
  const have = (await stripe('GET', '/prices', { 'lookup_keys[]': id, active: 'true', limit: '1' })).data[0];
  const same = have && have.unit_amount === cents && have.currency === 'usd' && !!have.recurring === yearly && have.product === id;
  if (same) { console.log(`  ${id}: $${c.usd}${yearly ? '/yr' : ''} ✓`); continue; }
  console.log(`+ price ${id}: $${c.usd}${yearly ? '/yr' : ''}${have ? ` (was $${have.unit_amount / 100})` : ''}`);
  if (!APPLY) continue;
  await stripe('POST', '/prices', { product: id, currency: 'usd', unit_amount: String(cents), tax_behavior: 'exclusive', lookup_key: id, transfer_lookup_key: 'true',
    ...(yearly ? { 'recurring[interval]': 'year' } : {}), 'metadata[item]': item });
  if (have) await stripe('POST', `/prices/${have.id}`, { active: 'false' });
}

// Stripe Tax only collects where the account is registered; with no registration it silently collects nothing
try {
  const s = await stripe('GET', '/tax/settings');
  const regs = (await stripe('GET', '/tax/registrations', { status: 'active', limit: '100' })).data;
  console.log(`\nStripe Tax: settings ${s.status}, ${regs.length} active registration${regs.length === 1 ? '' : 's'}${regs.length ? `: ${regs.map((r) => `${r.country}${r.country_options?.us?.state ? `-${r.country_options.us.state}` : ''}`).join(', ')}` : ''}`);
  if (s.status !== 'active') console.log('  Add the head office address in Stripe → Tax → Settings, or no tax is worked out.');
  if (!regs.length) console.log('  No registrations yet: Stripe adds no tax to any sale until you add one (Stripe → Tax → Registrations).');
} catch (e) { console.log(`\nCouldn't read Stripe Tax settings: ${e.message}`); }
