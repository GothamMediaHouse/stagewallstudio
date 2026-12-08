// node --test test/  stats.js: where a click came from, the Hub reports as counts, web store sales from a fake Stripe
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromWhere, installSummary, salesSummary } from '../stats.js';

test('fromWhere: site page, other site, direct', () => {
  assert.equal(fromWhere('https://showcallerstudio.com/multiview/join/#x'), '/multiview/');
  assert.equal(fromWhere('https://www.showcallerstudio.com/'), '/');
  assert.equal(fromWhere('https://www.google.com/search?q=x'), 'google.com');
  assert.equal(fromWhere(''), 'direct');
});

test('installSummary: counts only, nothing identifying', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  const s = installSummary([
    { install: 'a', first: '2026-12-07T00:00:00Z', last: '2026-12-08T00:00:00Z', country: 'US', platform: 'mac-arm64', hub: '1.16.0', apps: { multiview: '2.13.2', timer: '1.7.15' }, keys: [{ id: 'UPS-1', to: 'Client' }] },
    { install: 'b', first: '2026-10-01T00:00:00Z', last: '2026-10-02T00:00:00Z', country: 'GB', platform: 'win-x64', hub: '1.15.2', apps: { multiview: '2.12.4' }, keys: [] },
  ], now);
  assert.equal(s.total, 2); assert.equal(s.active7, 1); assert.equal(s.new30, 1); assert.equal(s.licensed, 1);
  assert.deepEqual(s.apps.multiview.versions, { '2.13.2': 1, '2.12.4': 1 });
  assert.equal(s.apps.multiview.active30, 1);
  assert.ok(!JSON.stringify(s).includes('Client') && !JSON.stringify(s).includes('UPS-1'));
});

test('salesSummary: license invoices only, renewals, refunds, founding uses, no names', async () => {
  globalThis.fetch = async (url) => {
    const u = new URL(url), p = u.pathname.replace('/v1', '');
    const ok = (j) => new Response(JSON.stringify(j), { status: 200 });
    if (p === '/invoices') return ok({ has_more: false, data: [
      { id: 'in_1', metadata: { license_id: 'WEB-1' }, amount_paid: 34930, currency: 'usd', status_transitions: { paid_at: 1765195200 }, billing_reason: 'subscription_create', total_discount_amounts: [{ amount: 14970 }], customer_name: 'Secret Buyer', customer_address: { country: 'US' }, payment_intent: 'pi_1', lines: { data: [{ description: '1 × Showcaller Switcher Compact', quantity: 2 }] } },
      { id: 'in_2', metadata: { license_id: 'WEB-2' }, amount_paid: 59000, currency: 'usd', created: 1765195200, billing_reason: 'subscription_cycle', lines: { data: [{ description: '1 × Showcaller Screens + LED (at $980.00 / year)', quantity: 1 }] }, payment_intent: 'pi_2' },
      { id: 'in_3', metadata: {}, amount_paid: 1000, lines: { data: [] } },
    ] });
    if (p === '/refunds') return ok({ data: [{ status: 'succeeded', amount: 59000, payment_intent: 'pi_2' }, { status: 'succeeded', amount: 5, payment_intent: 'pi_other' }] });
    if (p === '/promotion_codes') return ok({ data: [{ code: 'FOUNDING', times_redeemed: 1, max_redemptions: 50, active: true }] });
    return new Response('{}', { status: 404 });
  };
  const s = await salesSummary({ STRIPE_SECRET_KEY: 'rk_live_x', FOUNDING_CODE: 'FOUNDING' }, { cached: false, now: Date.parse('2026-12-08T12:00:00Z') });
  assert.equal(s.sales.length, 2); assert.equal(s.live, true);
  const sw = s.sales.find((x) => x.items[0] === 'switcher-compact');
  assert.equal(sw.seats, 2); assert.equal(sw.discounted, true); assert.equal(sw.country, 'US');
  assert.deepEqual(s.sales.find((x) => x.renewal).items, ['screens-led']);
  assert.equal(s.refunded, 59000); assert.equal(s.refunds, 1);
  assert.deepEqual(s.promo, { code: 'FOUNDING', used: 1, max: 50, active: true });
  assert.ok(!JSON.stringify(s).includes('Secret Buyer') && !JSON.stringify(s).includes('pi_'));
});
