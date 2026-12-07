# Showcaller Studio website

The public site for Showcaller Studio (formerly StageWall) by Gotham Media House. Plain static files, no build step.

- `public/`: the site itself (`index.html`, `media/`, icons, `_headers`)
- `worker.js`: serves `public/` and handles the demo request form at `/api/contact`
- `contact.js`: the form handler (sends the request through Resend)
- `gmh-inquiry.js`: the gothammediahouse.com project inquiry form handler (see below)
- `multiview.js`, `tools.js`: the free apps' sign-up forms and version checks (see below)
- `store.js`, `catalog.js`: buying online through Stripe Checkout, Billing and Invoicing (license key made and emailed after payment); `scripts/stripe-catalog.mjs` makes the Products and Prices in Stripe
- `public/thanks.html`: the page after paying, which shows the key
- `wrangler.jsonc`: the Cloudflare Worker settings

Hosted as a Cloudflare Worker (stagewallstudio) connected to this repo: every push to `main` deploys.

## Demo request form

The form emails each request through [Resend](https://resend.com), with the visitor as Reply-To. Set these in Cloudflare → Workers & Pages → stagewallstudio → Settings → Variables and secrets:

- `RESEND_API_KEY` (secret): a Resend API key
- `CONTACT_TO`: where requests go (comma-separate several)
- `CONTACT_FROM`: the sender, e.g. `Showcaller Studio <hello@gothammediahouse.com>`; its domain must be verified in Resend (defaults to hello@showcallerstudio.com)

## gothammediahouse.com inquiry form

The project inquiry form on gothammediahouse.com (a static GitHub Pages site) posts to `/api/gmh-inquiry` on this Worker (`gmh-inquiry.js`), so it can reuse the Resend settings above. Only requests from gothammediahouse.com are allowed by CORS. Inquiries are sent from the `CONTACT_FROM` address under the name "Gotham Media House website" to `info@gothammediahouse.com`; set `GMH_INQUIRY_TO` to send them somewhere else.
## Buying online (Stripe Billing and Invoicing)

Nothing is on sale yet: the Worker only opens checkout with a live key once `STORE_OPEN` is `yes` (a `sk_test_` key always works, for trying it). What's sold is in `catalog.js`; the prices themselves live in Stripe, found by lookup key (`sc_switcher`, `sc_screens` …).

- **One-time licenses** (Switcher, Compact, Replay, ISO, Playback, Graphics, Stream, Suite): Checkout in payment mode, with a paid invoice as the receipt. The key never ends and says updates are included for a year (`upd`).
- **Showcaller Screens yearly**: a Stripe Billing subscription. Each paid year sends a new key that ends 14 days after that year, and replaces the old one in the apps (same client, `c`).
- **Screens rentals** (week, month): one-time, the key ends after the rental.
- **Invoices** (churches, schools): make the invoice in Stripe → Invoicing with catalog prices. When it's paid, the key is made and emailed the same way. Put `licensee` (the name on the key) or `start` (a rental's first show day) in the invoice's metadata if needed.

Every key is made from the `invoice.paid` webhook, kept on the invoice in Stripe (and its payment), emailed to the buyer with a copy to `CONTACT_TO`, and shown on the thank-you page. Refunds in full, disputes and fraud warnings email the team the key's id, to cancel in the Admin app.

Setting it up in the Showcaller Studio Stripe account (test mode first, then live):

1. Stripe → Developers → API keys: the **Secret key** goes in `STRIPE_SECRET_KEY` (secret) in Cloudflare. Never paste it in chat or commit it. Sessions subscriptions use the same key.
2. On your Mac: `STRIPE_SECRET_KEY=sk_test_… node scripts/stripe-catalog.mjs --apply` makes the Products and Prices (with tax codes) and checks Stripe Tax. Without `--apply` it only shows what it would do.
3. Stripe → Developers → Webhooks → Add endpoint `https://showcallerstudio.com/api/stripe-webhook` with the events listed at the top of `store.js`. Its **Signing secret** goes in `STRIPE_WEBHOOK_SECRET` (secret).
4. `LICENSE_SIGNING_KEY` (secret): the one line in `web-store-key-for-cloudflare.txt` in the private Admin folder. Never put it anywhere else.
5. Stripe → Settings → Billing → Customer portal: turn on the login link and put it in `PORTAL_URL` (text), so yearly buyers can change their card or stop renewing.
6. Stripe → Tax: head office address and a registration for each place you must collect tax. With none, Stripe adds no tax.
7. To open the store: `STORE_OPEN` = `yes` (text).

`npm test` runs the store's tests (no packages needed).

## Showcaller Multiview (free download)

`public/multiview/` is the page for the free multiviewer app; `multiview.js` handles its download form (`POST /api/multiview`) and the version check the app makes (`GET /api/multiview/latest`). The form emails the visitor the download links and sends a note to `CONTACT_TO`, using the Resend settings above. The links and version come from Multiview's newest published release (the same list the Hub uses, as `/download/multiview/<platform>`), unless the variables below are set. Only with neither does it collect emails for a waiting list.

- `MULTIVIEW_VERSION`: the current version, e.g. `1.4.1`. Copies of the app older than this show "Update available".
- `MULTIVIEW_MAC_ARM_URL`, `MULTIVIEW_MAC_INTEL_URL`, `MULTIVIEW_WIN_URL` (optional): public download links for each installer (any https link, e.g. a Cloudflare R2 bucket or a Google Drive file shared with "Anyone with the link").
- `MULTIVIEW_NOTES` (optional): one line on what's new, shown in the app's update note.

## Free tools

`public/tools/` lists the free tools; `public/led-wall-calculator/` is the LED wall calculator (all in the page, nothing sent to the Worker). The panel presets and their sources are at the top of its script: keep a source note on any you add.

`tools.js` handles the "Get notified" forms on the tools page (`POST /api/notify` with `tool`: `multiview`, `timer`, `testkit` or `companion`) and emails `CONTACT_TO` saying which tool, using the Resend settings above. `multiview` goes through the Multiview handler, so it behaves as the form on `/multiview/` does; `/api/multiview` is unchanged. It also answers the version checks the coming apps make, in the same shape as `/api/multiview/latest`:

- `GET /api/timer/latest`: version from `TIMER_VERSION` (and `TIMER_NOTES`), `null` until set
- `GET /api/testkit/latest`: version from `TESTKIT_VERSION` (and `TESTKIT_NOTES`), `null` until set

## App updates (one click)

Every Showcaller app (Multiview, Timer, Test Kit, Replay, ISO, Switcher, NDI Webcam) asks `GET /api/<app>/latest` on start and from Help → Check for Updates. When `public/updates/<app>/latest.json` is there, the answer also carries a signed update zip: the app shows "Update available", downloads the zip, checks its signature against the update key, installs it and restarts. Settings and licenses stay. `updates.js` handles this; for Multiview, Timer and Test Kit a newer zip wins over the older Cloudflare variables above.

To publish an update:

1. On the Mac, in the app's folder (e.g. `Documents/Showcaller/Showcaller Timer`): `node sc-update.js pack . "../../Showcaller Studio Admin (keep private)/update-key.pem"`. It makes `<name>-update-<version>.zip` in `Documents/Showcaller/Releases` from the files in the app's `build.files`, signs it, and prints its `sha256` and `size`.
2. Here: put the zip in `public/updates/<app>/` and write `public/updates/<app>/latest.json`:
   `{ "version": "1.6.3", "notes": "One line on what's new", "zip": "/updates/<app>/<file>.zip", "sha256": "…", "size": 123456 }`
3. Push to `main`. Apps see it within five minutes.

Update zips hold only the app's own code (no Electron, no libraries), so they're small, but each must stay under Cloudflare's 25 MB asset limit. An update that adds a new library needs a full rebuild instead; the app says so and points to the download page. Keep a zip's old versions out of the repo: delete the previous zip when you add a new one.

The update key is `update-key.pem` in "Showcaller Studio Admin (keep private)", the same key as Showcaller Screens' updates. Without it no app can be updated, so keep a backup.

## Showcaller Hub

Showcaller Hub (the app that installs and updates every Showcaller app and holds the one license key) reads `/hub/catalog.json`, which `hub.js` makes from `public/hub/apps.json` (the apps in the order the Hub shows them) plus this repo's GitHub Releases: the newest release tagged `<app>-<version>` (e.g. `timer-1.6.4`) gives that app's `buildVersion` and `builds`, from assets named `Showcaller-<Name>-<version>-mac-arm64.zip`, `…-mac-x64.zip` and `…-win-x64.exe` (sha256 from GitHub's asset digest). Full downloads are too big for the site (Cloudflare's 25 MB limit), which is why they live on Releases; `Publish to the Hub.command` (Releases folder on the Mac) uploads them, and the catalog picks them up within 10 minutes, no commit needed. `/download/<app>/<platform>` redirects to the newest one (for Download buttons). Without a download for a platform the Hub's button opens the app's `page` instead. Updates still come from `/api/<app>/latest` above; the Hub itself checks `/api/hub/latest`. An optional `GITHUB_TOKEN` secret raises GitHub's limit on how often the list is read.

## Showcaller Intercom from anywhere

Crew can join the director's intercom from any network (mobile data included) through this site. The director's
computer connects out to `/intercom/host` (one Durable Object per room, `intercom.js`, class `IntercomRoom`); crew open
`https://showcallerstudio.com/i/<room>/<key>`, which serves the crew page in `public/intercom/crew/` (a copy of the
Intercom app's `renderer/crew.*`, re-copy when those change). The room only passes messages through; the director's
computer still checks every key. Sound goes direct where it can and through Cloudflare TURN where it can't.

TURN setup (optional but recommended, without it only STUN is used): Cloudflare dashboard → Realtime → TURN Server →
create a key, then set the Worker secrets `TURN_KEY_ID` and `TURN_KEY_API_TOKEN`
(`npx wrangler secret put TURN_KEY_ID`, same for the token).

## Showcaller Sessions (remote recording, beta)

Riverside-style remote recording for editing (`sessions.js`, Durable Object class `SessionRoom`, R2 binding `SESSIONS`).
Guests open `https://showcallerstudio.com/s/<room>` (the page in `public/sessions/guest/`); the Showcaller Sessions app
on the studio computer hosts the room at `/sessions/host` (the first computer to use a room owns it, by its secret).
Everyone sees and hears each other through a small WebRTC call (TURN as for Intercom, when set up), and each guest's
browser records its own camera and mic in full quality, in 2-second pieces, uploaded with `PUT /sessions/up` and kept
in the browser until this site confirms each piece's SHA-256. The app lists, downloads and deletes pieces through
`/sessions/api/*` (header `X-Session-Secret`). The page's `core.js`, `room-ui.js` and `sessions.css` are shared with
the app (`renderer/` in the Showcaller Sessions folder); keep the copies identical.

**Setup before this deploys** (the deploy fails without the bucket): Cloudflare dashboard → R2 → Create bucket
`showcaller-sessions` (location automatic). Optional: R2 → the bucket → Settings → Object lifecycle rules → delete
objects after 90 days, as a safety net for sessions nobody downloads (the app deletes its own takes once they're down).
Pieces live at `r/<room>/<take>/<pid>/<v|a|m>/<000000>`.
