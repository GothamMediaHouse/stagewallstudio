// What the online store sells, in one place. Stripe holds the real prices: each item here is a Product in Stripe with one
// Price found by its lookup key (sc_<item>), so the website never sends an amount and a price can change in Stripe
// without a deploy. `usd` is only for scripts/stripe-catalog.mjs, which makes the Products and Prices in a new Stripe
// account (the approved pricing plan, Claude Doc "Showcaller pricing plan"). Change a price in Stripe first, then here.
//
// kind:  license  one-time payment, the key never ends, one year of updates included (`upd` in the key)
//        yearly   Stripe Billing subscription, renews every year; each paid year sends a new key ending with that year
//        rental   one-time payment for a key that ends `days` after the first show day
// sell:  false keeps an item off the Buy page and out of checkout (still made in Stripe, so it can open later; flip it here to sell it)
// p:     what the key unlocks, the same product names sc-license.js and every app check (covers(k, 'switcher') …).
//        A Screens key (studio) also unlocks Timer Pro and Multiview Pro.
export const TAX_LICENSE = 'txcd_10202003'; // Downloadable Software - Business Use (Stripe product tax code)
export const TAX_YEARLY = 'txcd_10103101';  // Software as a service (SaaS) - electronic download - business use

export const CATALOG = {
  // Showcaller Screens (Studio): yearly, as clients already pay it. Add-ons are separate plans, so invoices name them.
  'screens':             { kind: 'yearly', usd: 590, name: 'Showcaller Screens', p: ['studio'] },
  'screens-led':         { kind: 'yearly', usd: 980, name: 'Showcaller Screens + LED', p: ['studio'], f: ['led'] },
  'screens-projection':  { kind: 'yearly', usd: 980, name: 'Showcaller Screens + Projection', p: ['studio'], f: ['projection'] },
  'screens-everything':  { kind: 'yearly', usd: 990, name: 'Showcaller Screens Everything', p: ['studio'], f: ['led', 'projection'] },
  'screens-week':        { kind: 'rental', usd: 79, days: 7, name: 'Showcaller Screens rental, one week', p: ['studio'], f: ['led', 'projection'] },
  'screens-month':       { kind: 'rental', usd: 149, days: 30, name: 'Showcaller Screens rental, one month', p: ['studio'], f: ['led', 'projection'] },
  // One-time licenses, one year of updates included
  'switcher':            { kind: 'license', usd: 499, name: 'Showcaller Switcher', p: ['switcher'] },
  'switcher-compact':    { kind: 'license', usd: 199, name: 'Showcaller Switcher Compact', p: ['switcher-compact'] },
  'replay':              { kind: 'license', usd: 399, name: 'Showcaller Replay', p: ['replay'] },
  'iso':                 { kind: 'license', usd: 199, name: 'Showcaller ISO', p: ['iso'] },
  'playback':            { kind: 'license', usd: 149, name: 'Showcaller Playback', p: ['playback'], sell: false },
  'graphics':            { kind: 'license', usd: 199, name: 'Showcaller Graphics', p: ['graphics'], sell: false },
  'stream':              { kind: 'license', usd: 99, name: 'Showcaller Stream', p: ['stream'], sell: false },
  // Timer Pro and Multiview Pro: from the next Timer and Multiview releases, those apps accept 'timer-pro' / 'multiview-pro' as well as a Screens key
  'suite':               { kind: 'license', usd: 1190, name: 'Showcaller Production Suite', p: ['switcher', 'replay', 'iso', 'playback', 'graphics', 'stream', 'timer-pro', 'multiview-pro'] },
};

export const lookupKey = (item) => `sc_${item.replace(/-/g, '_')}`;
export const itemFromLookup = (lk) => Object.keys(CATALOG).find((k) => lookupKey(k) === lk) || null;
