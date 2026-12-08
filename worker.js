// Showcaller Studio website: static files from public/, plus the demo request form, the feedback form (feedback.js), the online store,
// the gothammediahouse.com project inquiry form, the free Multiview app's download form and version check,
// the free tools page's waiting lists, every app's version check and one-click update (updates.js), and
// Showcaller Hub's app list with full downloads from GitHub releases (hub.js), and Showcaller Intercom's join-from-anywhere
// rooms (intercom.js), and which apps each Hub has installed, for the Admin app (installs.js), and the Showcaller Link
// relay, so a studio can let clients in without opening a port on its router (link-relay.js), and Showcaller Sessions'
// remote recording rooms, with each guest's recording uploaded to cloud storage for the studio Mac (sessions.js), and the
// web Admin behind Cloudflare Access: stats, making license keys (admin.js, public/admin/).
import { contact, json } from './contact.js';
import { feedback } from './feedback.js';
import { checkout, webhook, orderStatus, storeOpen, prices } from './store.js';
import { gmhInquiry } from './gmh-inquiry.js';
import { multiviewDownload, multiviewLatest } from './multiview.js';
import { toolNotify, timerLatest, testkitLatest } from './tools.js';
import { APPS, latestWithUpdate } from './updates.js';
import { hubCatalog, download, hubDownload } from './hub.js';
import { intercom, intercomPage } from './intercom.js';
import { hubReport, hubInstalls } from './installs.js';
import { linkRelay } from './link-relay.js';
import { sessions, sessionsPage, sessionsCleanup } from './sessions.js';
import { stats } from './stats.js';
import { adminApi } from './admin.js';

export { IntercomRoom } from './intercom.js';
export { HubInstalls } from './installs.js';
export { LinkRelay } from './link-relay.js';
export { SessionRoom } from './sessions.js';

const ROUTES = {
  '/api/contact': ['POST', contact],
  '/api/feedback': ['POST', feedback],
  '/api/checkout': ['POST', checkout],
  '/api/stripe-webhook': ['POST', webhook],
  '/api/order': ['GET', orderStatus],
  '/api/store': ['GET', storeOpen],
  '/api/prices': ['GET', prices],
  '/api/multiview': ['POST', multiviewDownload],
  '/api/multiview/latest': ['GET', latestWithUpdate('multiview', multiviewLatest)],
  '/api/notify': ['POST', toolNotify],
  '/api/timer/latest': ['GET', latestWithUpdate('timer', timerLatest)],
  '/api/testkit/latest': ['GET', latestWithUpdate('testkit', testkitLatest)],
  '/hub/catalog.json': ['GET', hubCatalog],
  '/api/hub-download': ['POST', hubDownload],
  '/api/hub/report': ['POST', hubReport],
  '/api/hub/installs': ['GET', hubInstalls],
  '/api/stats': ['GET', stats], // sales, installs and downloads for the Mac Admin app (stats.js); the web Admin uses /admin/api/stats
};
for (const app of Object.keys(APPS)) ROUTES[`/api/${app}/latest`] ||= ['GET', latestWithUpdate(app)];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/gmh-inquiry') return gmhInquiry(request, env); // handles its own CORS and methods
    // Showcaller Intercom: crew joining from anywhere (intercom.js)
    if (url.pathname === '/intercom/host' || url.pathname === '/intercom/ws') return intercom(request, env);
    if (/^\/i\/[a-z0-9]{8,24}\/(d\/)?[A-Za-z0-9_-]{8,60}\/?$/.test(url.pathname) && request.method === 'GET') return intercomPage(request, env);
    // Showcaller Link: studios and their clients meeting here, without a port opened at the studio (link-relay.js)
    if (url.pathname === '/link/relay/host' || url.pathname === '/link/relay/data' || url.pathname === '/link/relay/c') return linkRelay(request, env);
    // Showcaller Sessions: remote guests recorded for editing, pieces kept in cloud storage until the studio Mac downloads them (sessions.js)
    if (url.pathname === '/sessions' && request.method === 'GET') return Response.redirect(new URL('/sessions/account/', url), 302);
    if (url.pathname.startsWith('/sessions/') && !url.pathname.startsWith('/sessions/guest/')) return sessions(request, env);
    if (/^\/s\/[a-z0-9]{8,24}(\/edit\/t\d{2,4}|\/watch)?\/?$/.test(url.pathname) && request.method === 'GET') return sessionsPage(request, env);
    if (url.pathname.startsWith('/admin/api/')) return adminApi(request, env); // behind Cloudflare Access (admin.js)
    if (url.pathname === '/stats' || url.pathname.startsWith('/stats/')) return Response.redirect(new URL('/admin/#stats', url), 302);
    if (url.pathname.startsWith('/download/') && (request.method === 'GET' || request.method === 'HEAD')) return download(request, env, ctx);
    const route = ROUTES[url.pathname];
    if (route) {
      if (request.method !== route[0]) return json({ error: `Use ${route[0]}` }, 405);
      return route[1](request, env);
    }
    return env.ASSETS.fetch(request);
  },
  // nightly (wrangler.jsonc triggers): Sessions' cloud copies that nobody downloaded are deleted after 30 days
  async scheduled(event, env, ctx) {
    ctx.waitUntil(sessionsCleanup(env));
  },
};
