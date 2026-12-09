// Hisn server — Cloudflare Worker + D1 + Durable Objects. No AI service anywhere:
// the helper and the message/name checks run on the phone; this server re-checks with rules,
// stores community messages, handles reports and runs the moderation panel.
// Spec: claude/hisn-community-moderation-spec.md
//
// App (Authorization: Bearer <Firebase ID token>, X-Device-Id: random id kept on the phone)
//   GET  /v1/me                         profile, warnings, ban, must_rename, support card
//   POST /v1/me/name {name, gender?}    claim / change name (unique)
//   POST /v1/name-check {name}          {ok, reason}
//   POST /v1/name-suggest {gender}      {name}
//   (no global room: rooms are groups only — forts up to 30 and private groups)
//   GET  /v1/rooms/:id/messages?before= latest 100 (reported-by-me and removed ones hidden)
//   POST /v1/rooms/:id/messages {text}
//   GET  /v1/rooms/:id/live             WebSocket (listen only)
//   POST /v1/groups {name, kind, icon, color} | /v1/groups/join {code} | /v1/groups/leave
//   POST /v1/reports {target_type, target_id, reason}
//   POST /v1/appeals {kind, ref_id, text}
//   POST /v1/blocks {user, block}        hide a member's messages for me only
//   POST /v1/cheer/need | POST /v1/cheer/send {preset} | GET /v1/cheer/inbox   (ready-made messages only)
//   POST /v1/stats/clean-day {day, counted} | POST /v1/stats/clean-day/stop | GET /v1/stats/today?day=
//   POST /v1/delete-my-data             -> {ok, firebase: 'deleted' | 'queued'}
// Every /v1 call may carry X-Firebase-AppCheck (checked per APP_CHECK = off | monitor | enforce).
// Public (no account needed, device-limited)
//   POST /v1/blocklist {since}
// Panel (Cloudflare Access + roles)
//   GET /admin  ·  /admin/api/...
import { blocklistSince } from './blocklist.js';
import { verifyFirebase } from './auth.js';
import {
  HttpError, userFor, getMe, setName, checkNameFor, suggestName, listMessages, sendMessage,
  createGroup, joinGroup, leaveGroup, deleteMyData, fileAppeal, roomAccess, setBlock, publicId
} from './community.js';
import { fileReport } from './reports.js';
import { needCheer, sendCheer, cheerInbox, countCleanDay, stopCounting, todayCount } from './cheer.js';
import { processDeletions } from './firebaseAdmin.js';
import { appCheckMode, checkAppCheck } from './appCheck.js';
import { requireRole, roleFor, queue, caseDetail, decideCase, listAppeals, decideAppeal, userAction, listModerators, addModerator, removeModerator, auditLog } from './admin.js';
import { broadcast as roomBroadcast } from './room.js';
import { retention } from './retention.js';
import { ADMIN_PAGE } from './adminPage.js';

export { RoomHub } from './room.js';

const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
});

function today() {
  return new Date().toISOString().slice(0, 10);
}

// Daily counter in D1 (KV's free tier allows only 1,000 writes a day, about 500 chat messages).
// Without a database, no limit is enforced.
export async function takeQuota(env, who, kind, limit) {
  if (!env.DB || !limit || !who) return { ok: true, remaining: null };
  const key = `q:${kind}:${who}:${today()}`;
  const row = await env.DB.prepare('INSERT INTO rate_counters (key, n, expires_at) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET n = n + 1 RETURNING n')
    .bind(key, Date.now() + 48 * 3600 * 1000).first();
  const used = row ? row.n : 1;
  return used > limit ? { ok: false, remaining: 0 } : { ok: true, remaining: limit - used };
}

async function readBody(request) {
  if (request.method !== 'POST' && request.method !== 'DELETE') return {};
  try { return (await request.json()) || {}; } catch (e) { throw new HttpError(400, 'bad_json'); }
}

async function app(request, env, url, deps) {
  const device = (request.headers.get('x-device-id') || '').slice(0, 64);
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(device)) throw new HttpError(400, 'device');
  const p = url.pathname;
  const m = request.method;

  const acMode = appCheckMode(env);
  if (acMode !== 'off') {
    const ac = await checkAppCheck(request, env, deps);
    if (!ac.ok) {
      console.warn('app_check_fail', acMode, ac.error); // code only
      if (acMode === 'enforce') throw new HttpError(401, 'app_check');
    }
  }

  if (p === '/v1/blocklist' && m === 'POST') {
    const q = await takeQuota(env, device, 'blocklist', Number(env.BLOCKLIST_DAILY_LIMIT) || 12);
    if (!q.ok) throw new HttpError(429, 'daily_limit');
    const body = await readBody(request);
    const r = await blocklistSince(env, body.since);
    return json(r, r.error ? 503 : 200);
  }
  if (p === '/v1/helper') return json({ error: 'helper_runs_on_device' }, 410);

  let ident;
  try { ident = await verifyFirebase(request, env, deps); } catch (e) { throw new HttpError(401, 'sign_in_required'); }
  // userFor throws 410 account_deleted for a deleted account's old token
  const u = await userFor(env, ident);
  const ctx = { device, takeQuota, broadcast: deps.broadcast || roomBroadcast };

  if (p === '/v1/me' && m === 'GET') return json(await getMe(env, u));
  if (p === '/v1/me/name' && m === 'POST') return json(await setName(env, u, await readBody(request)));
  if (p === '/v1/name-check' && m === 'POST') {
    const q = await takeQuota(env, device, 'name', Number(env.NAME_DAILY_LIMIT) || 40);
    if (!q.ok) throw new HttpError(429, 'daily_limit');
    return json(await checkNameFor(env, String((await readBody(request)).name || '').slice(0, 60), u.id));
  }
  if (p === '/v1/name-suggest' && m === 'POST') {
    const n = await suggestName(env, (await readBody(request)).gender || u.gender);
    return n ? json({ name: n }) : json({ error: 'try_again' }, 503);
  }
  const room = /^\/v1\/rooms\/([A-Za-z0-9_-]{2,40})\/(messages|live)$/.exec(p);
  if (room && room[2] === 'messages' && m === 'GET') return json(await listMessages(env, u, room[1], url.searchParams.get('before')));
  if (room && room[2] === 'messages' && m === 'POST') return json(await sendMessage(env, u, room[1], await readBody(request), ctx));
  if (room && room[2] === 'live' && m === 'GET') {
    await roomAccess(env, u, room[1]);
    if (!env.ROOMS) throw new HttpError(503, 'live_not_configured');
    return env.ROOMS.get(env.ROOMS.idFromName(room[1])).fetch('https://room/connect', { headers: { upgrade: 'websocket', 'x-hisn-user': publicId(u.id) } });
  }
  if (p === '/v1/groups' && m === 'POST') return json(await createGroup(env, u, await readBody(request)));
  if (p === '/v1/groups/join' && m === 'POST') return json(await joinGroup(env, u, await readBody(request), ctx));
  if (p === '/v1/groups/leave' && m === 'POST') return json(await leaveGroup(env, u, ctx));
  if (p === '/v1/blocks' && m === 'POST') return json(await setBlock(env, u, await readBody(request)));
  if (p === '/v1/reports' && m === 'POST') {
    // a moderator reporting from the app removes at once (their Firebase email must be in roles)
    let role = null;
    if (ident.email && ident.verified) { try { role = await roleFor(env, ident.email); } catch (e) { role = null; } }
    return json(await fileReport(env, u, await readBody(request), Object.assign({ role }, ctx)));
  }
  if (p === '/v1/appeals' && m === 'POST') return json(await fileAppeal(env, u, await readBody(request)));
  if (p === '/v1/cheer/need' && m === 'POST') return json(await needCheer(env, u, ctx));
  if (p === '/v1/cheer/send' && m === 'POST') return json(await sendCheer(env, u, await readBody(request), ctx));
  if (p === '/v1/cheer/inbox' && m === 'GET') return json(await cheerInbox(env, u));
  if (p === '/v1/stats/clean-day' && m === 'POST') return json(await countCleanDay(env, u, await readBody(request)));
  if (p === '/v1/stats/clean-day/stop' && m === 'POST') return json(await stopCounting(env, u));
  if (p === '/v1/stats/today' && m === 'GET') return json(await todayCount(env, url.searchParams.get('day')));
  if (p === '/v1/delete-my-data' && m === 'POST') {
    await deleteMyData(env, u, ctx);
    // try the Firebase deletion now; if it fails it stays queued and the cron retries
    const r = await processDeletions(env, { uid: ident.uid, fetcher: deps.fetcher || fetch });
    return json({ ok: true, firebase: r.deleted ? 'deleted' : 'queued' });
  }
  throw new HttpError(404, 'not_found');
}

async function admin(request, env, url, deps) {
  const p = url.pathname;
  const m = request.method;
  const role = await requireRole(request, env, deps);
  if (p === '/admin' || p === '/admin/') {
    return new Response(ADMIN_PAGE, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'" } });
  }
  const b = { broadcast: deps.broadcast || roomBroadcast };
  if (p === '/admin/api/me') return json(role);
  if (p === '/admin/api/queue' && m === 'GET') return json(await queue(env, role, url));
  let r;
  if ((r = /^\/admin\/api\/case\/(\d+)$/.exec(p)) && m === 'GET') return json(await caseDetail(env, role, Number(r[1])));
  if ((r = /^\/admin\/api\/case\/(\d+)\/decide$/.exec(p)) && m === 'POST') return json(await decideCase(env, role, Number(r[1]), await readBody(request), b));
  if (p === '/admin/api/appeals' && m === 'GET') return json(await listAppeals(env, role));
  if ((r = /^\/admin\/api\/appeal\/(\d+)\/decide$/.exec(p)) && m === 'POST') return json(await decideAppeal(env, role, Number(r[1]), await readBody(request)));
  if ((r = /^\/admin\/api\/user\/(u\d+)$/.exec(p)) && m === 'POST') return json(await userAction(env, role, r[1], await readBody(request)));
  if (p === '/admin/api/moderators' && m === 'GET') return json(await listModerators(env, role));
  if (p === '/admin/api/moderators' && m === 'POST') return json(await addModerator(env, role, await readBody(request)));
  if ((r = /^\/admin\/api\/moderators\/(.+)$/.exec(p)) && m === 'DELETE') return json(await removeModerator(env, role, decodeURIComponent(r[1])));
  if (p === '/admin/api/log' && m === 'GET') return json(await auditLog(env, role));
  throw new HttpError(404, 'not_found');
}

// deps (tests only): { fetcher, broadcast }
export async function handle(request, env, deps = {}) {
  const url = new URL(request.url);
  try {
    if (request.method === 'GET' && url.pathname === '/health') return json({ ok: true });
    if (url.pathname.startsWith('/admin')) return await admin(request, env, url, deps);
    if (url.pathname.startsWith('/v1/')) return await app(request, env, url, deps);
    return json({ error: 'not_found' }, 404);
  } catch (e) {
    if (e instanceof HttpError) return json(Object.assign({ error: e.code }, e.extra || {}), e.status);
    // Log only the error code: never request bodies or user text.
    console.error('handler_error', e && e.message, e && e.status);
    return json({ error: 'server' }, 500);
  }
}

export default {
  fetch: (request, env) => handle(request, env),
  // two cron triggers (wrangler.toml): daily cleanup, and the Firebase deletion queue every 30 minutes
  scheduled: (event, env, ctx) => ctx.waitUntil(event.cron === '*/30 * * * *' ? processDeletions(env) : Promise.all([retention(env), processDeletions(env)]))
};
