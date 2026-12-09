// Community, reports and moderation — runs the real SQL (node:sqlite as a D1 stand-in)
// and real RS256 tokens (a test key instead of Google's / Cloudflare's).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handle } from '../src/index.js';
import { _clearKeyCache } from '../src/auth.js';
import { reporterWeight } from '../src/reports.js';
import { retention } from '../src/retention.js';
import { _resetWordCache } from '../src/moderate.js';
import { processDeletions, _clearAdminToken } from '../src/firebaseAdmin.js';

const DAY = 24 * 3600 * 1000;
const MIGRATION = ['0001_community.sql', '0002_review2.sql'].map((f) => readFileSync(new URL('../migrations/' + f, import.meta.url), 'utf8')).join('\n');

// ---------- D1 stand-in ----------
class Stmt {
  constructor(db, sql, args = []) { this.db = db; this.sql = sql; this.args = args; }
  bind(...a) { return new Stmt(this.db, this.sql, a.map((v) => (v === undefined ? null : v))); }
  async first() { return this.db.prepare(this.sql).get(...this.args) ?? null; }
  async all() { return { results: this.db.prepare(this.sql).all(...this.args) }; }
  runSync() { const r = this.db.prepare(this.sql).run(...this.args); return { meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } }; }
  async run() { return this.runSync(); }
}
function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(MIGRATION);
  return {
    raw: db,
    prepare: (sql) => new Stmt(db, sql),
    batch: async (stmts) => {
      db.exec('BEGIN');
      try { const r = stmts.map((s) => s.runSync()); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
  };
}
// Real D1 is a network round trip; add small random delays so concurrent requests interleave.
function slowDb(db) {
  const wait = () => new Promise((r) => setTimeout(r, Math.random() * 4));
  const wrap = (st) => ({
    bind: (...a) => wrap(st.bind(...a)),
    first: async () => { await wait(); return st.first(); },
    all: async () => { await wait(); return st.all(); },
    run: async () => { await wait(); return st.run(); },
    runSync: () => st.runSync()
  });
  return { raw: db.raw, prepare: (sql) => wrap(db.prepare(sql)), batch: async (s) => { await wait(); return db.batch(s); } };
}
function memKV() {
  const m = new Map();
  return { get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => { m.set(k, v); } };
}

// ---------- tokens ----------
const enc = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
const keys = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const other = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = Object.assign(await crypto.subtle.exportKey('jwk', keys.publicKey), { kid: 'k1', alg: 'RS256', use: 'sig' });
const fetcher = async () => new Response(JSON.stringify({ keys: [jwk] }), { headers: { 'cache-control': 'max-age=3600' } });

async function sign(claims, key = keys.privateKey) {
  const head = enc({ alg: 'RS256', kid: 'k1', typ: 'JWT' }) + '.' + enc(claims);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(head));
  return head + '.' + Buffer.from(sig).toString('base64url');
}
const sec = () => Math.floor(Date.now() / 1000);
const fbToken = (uid, extra = {}) => sign(Object.assign({
  iss: 'https://securetoken.google.com/hisn-test', aud: 'hisn-test', sub: uid, iat: sec(), exp: sec() + 3600,
  email: uid + '@mail.test', email_verified: true, firebase: { sign_in_provider: 'password' }
}, extra));
const accessToken = (email, extra = {}) => sign(Object.assign({
  iss: 'https://team.cloudflareaccess.com', aud: ['aud1'], email, iat: sec(), exp: sec() + 3600
}, extra));

// ---------- harness ----------
function setup() {
  _clearKeyCache();
  _resetWordCache();
  const events = [];
  const env = {
    DB: d1(),
    FIREBASE_PROJECT_ID: 'hisn-test', ACCESS_TEAM_DOMAIN: 'team.cloudflareaccess.com', ACCESS_AUD: 'aud1',
    ADMIN_EMAILS: 'boss@hisn.test', REPORT_THRESHOLD: '10'
  };
  const deps = { fetcher, broadcast: async (e, room, ev) => { events.push({ room, ev }); } };
  const call = async (path, { token, body, method, device = 'device_' + (token ? token.slice(-12).replace(/[^A-Za-z0-9]/g, 'x') : 'anon0000'), access } = {}) => {
    const headers = { 'content-type': 'application/json', 'x-device-id': device };
    if (token) headers.authorization = 'Bearer ' + token;
    if (access) headers['cf-access-jwt-assertion'] = access;
    const res = await handle(new Request('https://hisn.test' + path, { method: method || (body ? 'POST' : 'GET'), headers, body: body ? JSON.stringify(body) : undefined }), env, deps);
    const ct = res.headers.get('content-type') || '';
    return { status: res.status, body: ct.includes('json') ? await res.json() : await res.text() };
  };
  // Two test forts (one per gender), big enough for many reporters, pre-filled to 30 members
  // so the report threshold is the full-fort value (10).
  const raw = env.DB.raw;
  for (const [id, g] of [['gm', 'm'], ['gf', 'f']]) {
    raw.prepare("INSERT INTO rooms (id, kind, gender, name, code, cap, created_at) VALUES (?, 'fort', ?, ?, ?, 500, 0)").run(id, g, 'حصن ' + id, 'HSN-T' + id, );
    for (let i = 0; i < 30; i++) {
      const r = raw.prepare('INSERT INTO users (uid, gender, name, created_at) VALUES (?, ?, ?, 0)').run('filler_' + id + i, g, 'filler_' + id + '_' + i);
      raw.prepare('INSERT INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, 0)').run(id, Number(r.lastInsertRowid));
    }
  }
  // A named member of the test fort: verified and older than a day, unless told otherwise.
  const member = async (uid, { gender = 'm', fresh = false, verified = true, device, noGroup = false } = {}) => {
    const token = await fbToken(uid, { email_verified: verified });
    const name = 'عضو_' + uid.replace(/[^a-z0-9]/gi, '').slice(0, 10) + '_' + (10 + (uid.length * 7) % 90);
    const r = await call('/v1/me/name', { token, body: { name, gender }, device });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    if (!fresh) env.DB.raw.prepare('UPDATE users SET created_at = ? WHERE uid = ?').run(Date.now() - 3 * DAY, uid);
    const id = env.DB.raw.prepare('SELECT id FROM users WHERE uid = ?').get(uid).id;
    if (!noGroup) env.DB.raw.prepare('INSERT INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, 0)').run(gender === 'm' ? 'gm' : 'gf', id);
    return { token, uid, name, id, ref: 'u' + id, device: device || 'device_' + uid };
  };
  return { env, call, member, events, deps, sql: (q, ...a) => env.DB.raw.prepare(q).all(...a) };
}

// ---------- auth ----------
test('auth: Firebase token is required and fully checked', async () => {
  const { call } = setup();
  assert.equal((await call('/v1/me')).status, 401);
  assert.equal((await call('/v1/me', { token: await fbToken('a1', { exp: sec() - 10 }) })).status, 401, 'expired');
  assert.equal((await call('/v1/me', { token: await fbToken('a1', { aud: 'other-project' }) })).status, 401, 'audience');
  assert.equal((await call('/v1/me', { token: await fbToken('a1', { iss: 'https://evil.test' }) })).status, 401, 'issuer');
  const forged = await sign({ iss: 'https://securetoken.google.com/hisn-test', aud: 'hisn-test', sub: 'a1', iat: sec(), exp: sec() + 60 }, other.privateKey);
  assert.equal((await call('/v1/me', { token: forged })).status, 401, 'wrong key');
  const ok = await call('/v1/me', { token: await fbToken('a1') });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.mustRename, false);
  assert.ok(!JSON.stringify(ok.body).includes('a1@mail.test'), 'email is never returned');
});

// ---------- names ----------
test('names: unique across spellings, gender set once, rules on the server', async () => {
  const { call } = setup();
  const t1 = await fbToken('n1');
  const t2 = await fbToken('n2');
  assert.equal((await call('/v1/me/name', { token: t1, body: { name: 'صقر_العزم_27' } })).body.error, 'gender_required');
  assert.equal((await call('/v1/me/name', { token: t1, body: { name: 'صقر_العزم_27', gender: 'm' } })).status, 200);
  assert.equal((await call('/v1/me/name', { token: t2, body: { name: 'صقر العزم 27', gender: 'm' } })).body.error, 'name_taken');
  assert.equal((await call('/v1/me/name', { token: t2, body: { name: 'كلمني_واتس_0101', gender: 'm' } })).body.error, 'name_contact');
  assert.equal((await call('/v1/me/name', { token: t2, body: { name: 'حصن_الرسمي_1', gender: 'm' } })).body.error, 'name_reserved');
  assert.equal((await call('/v1/me/name', { token: t1, body: { name: 'فارس_الهدوء_31' } })).status, 200);
  assert.equal((await call('/v1/me/name', { token: t2, body: { name: 'صقر_العزم_27', gender: 'm' } })).status, 200, 'old name freed on rename');
  const s = await call('/v1/name-suggest', { token: t2, body: { gender: 'f' } });
  assert.ok(s.body.name);
});

// ---------- messages ----------
test('messages: groups only (no global room), server re-check is not a warning, latest 100 only', async () => {
  const { call, member, sql } = setup();
  const a = await member('m_a');
  const f = await member('f_a', { gender: 'f' });
  assert.equal((await call('/v1/rooms/world-m/messages', { token: a.token })).status, 404, 'no global room');
  assert.equal((await call('/v1/rooms/gm/messages', { token: a.token, body: { text: 'صباح الخير يا شباب' } })).status, 200);
  assert.equal((await call('/v1/rooms/gf/messages', { token: a.token, body: { text: 'hi' } })).status, 403);
  assert.equal((await call('/v1/rooms/gm/messages', { token: f.token })).status, 403);
  const bad = await call('/v1/rooms/gm/messages', { token: a.token, body: { text: 'انت غ ب ي' } });
  assert.equal(bad.status, 422);
  assert.equal(bad.body.error, 'blocked');
  const crisis = await call('/v1/rooms/gm/messages', { token: a.token, body: { text: 'عايز اموت' } });
  assert.equal(crisis.body.error, 'support');
  assert.equal(sql('SELECT COUNT(*) AS n FROM messages')[0].n, 1, 'blocked messages are not stored');
  assert.equal(sql('SELECT COUNT(*) AS n FROM warnings')[0].n, 0, 'a check never gives a warning');
  for (let i = 0; i < 120; i++) sql("INSERT INTO messages (room_id, user_id, text, created_at) VALUES ('gm', ?, ?, ?)", a.id, 'رسالة ' + i, Date.now() - 60000);
  const list = await call('/v1/rooms/gm/messages', { token: a.token });
  assert.equal(list.body.messages.length, 100);
  assert.equal(list.body.messages[99].text, 'رسالة 119');
});

// ---------- reports ----------
test('reports: hidden for the reporter at once, duplicates refused, needs_help is not a report', async () => {
  const { call, member, sql } = setup();
  const author = await member('au1');
  const r1 = await member('re1');
  const r2 = await member('re2');
  const sent = await call('/v1/rooms/gm/messages', { token: author.token, body: { text: 'رسالة فيها كلام وحش' } });
  const id = sent.body.message.id;
  const rep = await call('/v1/reports', { token: r1.token, body: { target_type: 'message', target_id: id, reason: 'insult' }, device: r1.device });
  assert.equal(rep.status, 200);
  assert.equal((await call('/v1/reports', { token: r1.token, body: { target_type: 'message', target_id: id, reason: 'insult' }, device: r1.device })).body.error, 'already_reported');
  assert.equal((await call('/v1/reports', { token: author.token, body: { target_type: 'message', target_id: id, reason: 'insult' } })).body.error, 'own_content');
  const seenByReporter = (await call('/v1/rooms/gm/messages', { token: r1.token })).body.messages.map((m) => m.id);
  const seenByOther = (await call('/v1/rooms/gm/messages', { token: r2.token })).body.messages.map((m) => m.id);
  assert.ok(!seenByReporter.includes(id), 'gone for the reporter');
  assert.ok(seenByOther.includes(id), 'still there for others below the threshold');
  const help = await call('/v1/reports', { token: r2.token, body: { target_type: 'message', target_id: id, reason: 'needs_help' }, device: r2.device });
  assert.equal(help.body.kind, 'help');
  assert.equal(sql('SELECT COUNT(*) AS n FROM reports')[0].n, 1, 'needs_help files no report');
  const me1 = await call('/v1/me', { token: author.token });
  assert.equal(me1.body.supportCard, true);
  assert.equal((await call('/v1/me', { token: author.token })).body.supportCard, false, 'shown once');
  assert.ok(!JSON.stringify(me1.body).includes('re2'), 'never says who flagged');
});

test('reports: 10 accounts on one phone cannot delete a message; 10 real reporters do', async () => {
  const { call, member, events, sql } = setup();
  const author = await member('au2');
  const id = (await call('/v1/rooms/gm/messages', { token: author.token, body: { text: 'رسالة مزعجة' } })).body.message.id;
  for (let i = 0; i < 10; i++) {
    const s = await member('sock' + i, { fresh: true, verified: false, device: 'same_phone_1' });
    await call('/v1/reports', { token: s.token, body: { target_type: 'message', target_id: id, reason: 'spam' }, device: 'same_phone_1' });
  }
  assert.equal(sql('SELECT state FROM messages WHERE id = ?', id)[0].state, 'visible', 'sock puppets are not enough');
  assert.ok(JSON.parse(sql('SELECT signals FROM cases')[0].signals).includes('shared_device'));

  const id2 = (await call('/v1/rooms/gm/messages', { token: author.token, body: { text: 'رسالة تانية مخالفة' } })).body.message.id;
  for (let i = 0; i < 9; i++) {
    const r = await member('real' + i);
    await call('/v1/reports', { token: r.token, body: { target_type: 'message', target_id: id2, reason: 'insult' }, device: r.device });
  }
  assert.equal(sql('SELECT state FROM messages WHERE id = ?', id2)[0].state, 'visible', '9 is below 10');
  const last = await member('real9');
  await call('/v1/reports', { token: last.token, body: { target_type: 'message', target_id: id2, reason: 'insult' }, device: last.device });
  assert.equal(sql('SELECT state FROM messages WHERE id = ?', id2)[0].state, 'removed', 'deleted for everyone at 10');
  assert.ok(events.some((e) => e.ev.type === 'removed' && e.ev.id === id2));
  const bystander = await member('by1');
  assert.ok(!(await call('/v1/rooms/gm/messages', { token: bystander.token })).body.messages.some((m) => m.id === id2));
  const own = (await call('/v1/rooms/gm/messages', { token: author.token })).body.messages.find((m) => m.id === id2);
  assert.equal(own.removed, true);
  assert.equal(own.text, null);
  assert.equal(sql("SELECT COUNT(*) AS n FROM warnings")[0].n, 0, 'reports alone never warn');
});

test('report weight: verified + older than a day counts 1, fresh or unverified counts half, trust moves it', () => {
  const t = Date.now();
  assert.equal(reporterWeight({ verified: 1, created_at: t - 2 * DAY, upheld: 0, decided: 0 }, t), 1);
  assert.equal(reporterWeight({ verified: 0, created_at: t - 2 * DAY, upheld: 0, decided: 0 }, t), 0.5);
  assert.equal(reporterWeight({ verified: 1, created_at: t - 1000, upheld: 0, decided: 0 }, t), 0.5);
  assert.ok(reporterWeight({ verified: 1, created_at: t - 2 * DAY, upheld: 0, decided: 20 }, t) < 0.7);
  assert.ok(reporterWeight({ verified: 1, created_at: t - 2 * DAY, upheld: 20, decided: 20 }, t) > 1.3);
});

// ---------- moderation ----------
async function removedCase(h, author, text, tag) {
  const id = (await h.call('/v1/rooms/gm/messages', { token: author.token, body: { text } })).body.message.id;
  for (let i = 0; i < 10; i++) {
    const r = await h.member(tag + i);
    await h.call('/v1/reports', { token: r.token, body: { target_type: 'message', target_id: id, reason: 'insult' }, device: r.device });
  }
  return h.sql("SELECT id FROM cases WHERE target_type = 'message' AND target_id = ?", id)[0].id;
}

test('moderation: only moderators warn; 2nd warning = chat ban 7 days, then 14; banned can read, not send', async () => {
  const h = setup();
  const { call, member, sql } = h;
  const admin = await accessToken('boss@hisn.test');
  const mod = await accessToken('mod@hisn.test');
  assert.equal((await call('/admin/api/queue')).status, 401, 'no Access token');
  assert.equal((await call('/admin/api/queue', { access: mod })).status, 403, 'not in roles');
  assert.equal((await call('/admin/api/moderators', { access: admin, body: { email: 'mod@hisn.test' } })).status, 200);
  assert.equal((await call('/admin/api/moderators', { access: mod, body: { email: 'x@hisn.test' } })).status, 403, 'moderator cannot add moderators');

  const author = await member('bad1');
  const c1 = await removedCase(h, author, 'كلام مسيء أول', 'w1r');
  const q = await call('/admin/api/queue', { access: mod });
  assert.equal(q.body.cases.length, 1);
  const detail = await call('/admin/api/case/' + c1, { access: mod });
  assert.deepEqual(detail.body.actions, ['no_warning', 'remove', 'warn']);
  assert.ok(!JSON.stringify(detail.body).includes('@'), 'no emails in the case');
  assert.ok(!JSON.stringify(detail.body).includes('dev_'), 'no device ids in the case');
  assert.equal(detail.body.author.id, author.ref);

  let d = await call('/admin/api/case/' + c1 + '/decide', { access: mod, body: { action: 'warn', note: 'شتيمة' } });
  assert.equal(d.body.warnings, 1);
  assert.equal(d.body.ban, null);
  assert.equal((await call('/admin/api/case/' + c1 + '/decide', { access: mod, body: { action: 'warn' } })).body.error, 'already_decided');

  const c2 = await removedCase(h, author, 'كلام مسيء تاني', 'w2r');
  d = await call('/admin/api/case/' + c2 + '/decide', { access: mod, body: { action: 'warn' } });
  assert.ok(d.body.ban, 'second warning bans');
  const days = Math.round((d.body.ban.until - Date.now()) / DAY);
  assert.equal(days, 7);
  const me = await call('/v1/me', { token: author.token });
  assert.equal(me.body.warnings, 0, 'warnings reset after the ban');
  assert.ok(me.body.ban && me.body.ban.level === 1);
  assert.equal((await call('/v1/rooms/gm/messages', { token: author.token, body: { text: 'سلام' } })).body.error, 'banned');
  assert.equal((await call('/v1/rooms/gm/messages', { token: author.token })).status, 200, 'can still read');

  // moderator cannot lift; admin can
  assert.equal((await call('/admin/api/user/' + author.ref, { access: mod, body: { action: 'lift_ban' } })).status, 403);
  assert.equal((await call('/admin/api/user/' + author.ref, { access: admin, body: { action: 'lift_ban' } })).status, 200);
  assert.equal((await call('/v1/rooms/gm/messages', { token: author.token, body: { text: 'رجعت' } })).status, 200);

  // next ban is longer
  const c3 = await removedCase(h, author, 'إساءة تالتة', 'w3r');
  await call('/admin/api/case/' + c3 + '/decide', { access: mod, body: { action: 'warn' } });
  const c4 = await removedCase(h, author, 'إساءة رابعة', 'w4r');
  d = await call('/admin/api/case/' + c4 + '/decide', { access: mod, body: { action: 'warn' } });
  assert.equal(Math.round((d.body.ban.until - Date.now()) / DAY), 14);
  assert.ok(sql("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'auto_ban'")[0].n === 2);
  const log = await call('/admin/api/log', { access: admin });
  assert.ok(log.body.log.length > 0);
  assert.equal((await call('/admin/api/log', { access: mod })).status, 403, 'log is admin only');
});

test('moderation: no_warning keeps the message deleted; reporters lose trust', async () => {
  const h = setup();
  const admin = await accessToken('boss@hisn.test');
  const author = await h.member('ok1');
  const c = await removedCase(h, author, 'رأي مختلف بس مش مسيء', 'nw');
  await h.call('/admin/api/case/' + c + '/decide', { access: admin, body: { action: 'no_warning' } });
  const msg = h.sql("SELECT m.state FROM messages m JOIN cases c ON c.target_id = m.id WHERE c.id = ?", c)[0];
  assert.equal(msg.state, 'removed');
  assert.equal(h.sql('SELECT warnings FROM users WHERE id = ?', author.id)[0].warnings, 0);
  assert.equal(h.sql("SELECT decided, upheld FROM users WHERE uid = 'nw0'")[0].upheld, 0);
});

test('names: reports -> temporary name set by the server; restore or force rename; appeal', async () => {
  const h = setup();
  const admin = await accessToken('boss@hisn.test');
  const owner = await h.member('nm1');
  for (let i = 0; i < 10; i++) {
    const r = await h.member('nr' + i);
    await h.call('/v1/reports', { token: r.token, body: { target_type: 'name', target_id: owner.ref, reason: 'insult' }, device: r.device });
  }
  let me = await h.call('/v1/me', { token: owner.token });
  assert.ok(me.body.tempName && me.body.tempName.startsWith('عضو_مؤقت_'));
  assert.equal(me.body.mustRename, true);
  assert.equal((await h.call('/v1/rooms/gm/messages', { token: owner.token, body: { text: 'سلام' } })).body.error, 'must_rename');
  const caseId = h.sql("SELECT id FROM cases WHERE target_type = 'name'")[0].id;
  await h.call('/admin/api/case/' + caseId + '/decide', { access: admin, body: { action: 'force_rename' } });
  const other = await h.member('nm2');
  assert.equal((await h.call('/v1/me/name', { token: other.token, body: { name: owner.name } })).body.error, 'name_taken', 'removed name is blocked for everyone');
  assert.equal((await h.call('/v1/appeals', { token: owner.token, body: { kind: 'name', text: 'الاسم ده اسمي الحقيقي' } })).status, 200);
  assert.equal((await h.call('/v1/appeals', { token: owner.token, body: { kind: 'name', text: 'تاني مرة لو سمحت' } })).body.error, 'already_appealed');
  const ap = await h.call('/admin/api/appeals', { access: admin });
  await h.call('/admin/api/appeal/' + ap.body.appeals[0].id + '/decide', { access: admin, body: { accept: true } });
  me = await h.call('/v1/me', { token: owner.token });
  assert.equal(me.body.mustRename, false);
  assert.equal(me.body.displayName, owner.name);
});

test('appeals: an accepted warning appeal removes the warning', async () => {
  const h = setup();
  const admin = await accessToken('boss@hisn.test');
  const author = await h.member('ap1');
  const c = await removedCase(h, author, 'كلام اتفهم غلط', 'apr');
  await h.call('/admin/api/case/' + c + '/decide', { access: admin, body: { action: 'warn' } });
  const w = (await h.call('/v1/me', { token: author.token })).body.warningsList[0];
  await h.call('/v1/appeals', { token: author.token, body: { kind: 'warning', ref_id: w.id, text: 'كنت بهزر مع صاحبي' } });
  const ap = (await h.call('/admin/api/appeals', { access: admin })).body.appeals[0];
  await h.call('/admin/api/appeal/' + ap.id + '/decide', { access: admin, body: { accept: true } });
  assert.equal((await h.call('/v1/me', { token: author.token })).body.warnings, 0);
});

// ---------- groups ----------
test('groups: create, join by code, one group at a time, members only', async () => {
  const { call, member } = setup();
  const a = await member('g_a', { noGroup: true });
  const b = await member('g_b', { noGroup: true });
  const c = await member('g_c', { noGroup: true });
  const f = await member('g_f', { gender: 'f', noGroup: true });
  const g = await call('/v1/groups', { token: a.token, body: { name: 'شلة الجامعة', kind: 'private' } });
  assert.equal(g.status, 200);
  assert.equal((await call('/v1/groups', { token: a.token, body: { name: 'جروب تاني' } })).body.error, 'already_in_group');
  assert.equal((await call('/v1/groups/join', { token: f.token, body: { code: g.body.code } })).body.error, 'bad_code', 'other gender cannot see it');
  assert.equal((await call('/v1/groups/join', { token: b.token, body: { code: g.body.code } })).status, 200);
  assert.equal((await call('/v1/rooms/' + g.body.id + '/messages', { token: b.token, body: { text: 'أهلا يا جماعة' } })).status, 200);
  assert.equal((await call('/v1/rooms/' + g.body.id + '/messages', { token: c.token })).status, 403);
  assert.equal((await call('/v1/groups', { token: c.token, body: { name: 'كلمني واتس' } })).body.error, 'group_name');
});

// ---------- privacy ----------
test('delete my data: messages, name, warnings gone; filed reports stay counted without the reporter', async () => {
  const h = setup();
  const a = await h.member('del1');
  const b = await h.member('del2');
  const id = (await h.call('/v1/rooms/gm/messages', { token: a.token, body: { text: 'رسالة سرية شوية' } })).body.message.id;
  const idb = (await h.call('/v1/rooms/gm/messages', { token: b.token, body: { text: 'رسالة من التاني' } })).body.message.id;
  await h.call('/v1/reports', { token: a.token, body: { target_type: 'message', target_id: idb, reason: 'spam' }, device: a.device });
  await h.call('/v1/reports', { token: b.token, body: { target_type: 'message', target_id: id, reason: 'spam' }, device: b.device });
  assert.equal((await h.call('/v1/delete-my-data', { token: a.token, body: {} })).status, 200);
  const dump = JSON.stringify(['users', 'names', 'messages', 'cases', 'reports', 'warnings', 'appeals', 'help_flags'].map((t) => h.sql('SELECT * FROM ' + t)));
  assert.ok(!dump.includes('"del1"'), 'uid gone: ' + dump.slice(0, 600));
  assert.ok(!dump.includes('رسالة سرية'), 'text gone, also from case snapshots');
  assert.ok(!dump.includes(a.name), 'name gone');
  assert.equal(h.sql('SELECT COUNT(*) AS n FROM reports WHERE reporter_id IS NULL')[0].n, 1, 'their report stays, anonymous');
});

test('retention: old messages, decided cases and help flags are deleted; open cases stay', async () => {
  const h = setup();
  const a = await h.member('rt1');
  const t = Date.now();
  h.sql("INSERT INTO messages (room_id, user_id, text, created_at) VALUES ('gm', ?, 'قديمة', ?)", a.id, t - 31 * DAY);
  h.sql("INSERT INTO messages (room_id, user_id, text, created_at) VALUES ('gm', ?, 'جديدة', ?)", a.id, t - DAY);
  h.sql("INSERT INTO cases (target_type, target_id, status, snapshot, opened_at, decided_at) VALUES ('message', 1, 'decided', '{\"text\":\"x\"}', ?, ?)", t - 100 * DAY, t - 91 * DAY);
  h.sql("INSERT INTO cases (target_type, target_id, status, snapshot, opened_at) VALUES ('message', 2, 'open', '{\"text\":\"y\"}', ?)", t - 30 * DAY);
  h.sql('INSERT INTO help_flags (user_id, day, created_at) VALUES (?, ?, ?)', a.id, '2020-01-01', t - 8 * DAY);
  const r = await retention(h.env, t);
  assert.equal(r.messages, 1);
  assert.equal(r.cases, 1);
  assert.equal(r.help, 1);
  assert.equal(h.sql("SELECT COUNT(*) AS n FROM cases WHERE status = 'open'")[0].n, 1);
});

test('panel page: needs Access and a role; user text is never put in innerHTML', async () => {
  const { call } = setup();
  assert.equal((await call('/admin')).status, 401);
  const page = await call('/admin', { access: await accessToken('boss@hisn.test') });
  assert.equal(page.status, 200);
  assert.ok(page.body.includes('لوحة المشرفين'));
  assert.ok(!page.body.includes('innerHTML'));
});

test('reports in a small group: the threshold is a third of the group, at least 3', async () => {
  const h = setup();
  const a = await h.member('sg_a', { noGroup: true });
  const g = await h.call('/v1/groups', { token: a.token, body: { name: 'شلة صغيرة', kind: 'private' } });
  const others = [];
  for (let i = 0; i < 5; i++) {
    const m = await h.member('sg_' + i, { noGroup: true });
    await h.call('/v1/groups/join', { token: m.token, body: { code: g.body.code } });
    others.push(m);
  }
  const id = (await h.call('/v1/rooms/' + g.body.id + '/messages', { token: a.token, body: { text: 'رسالة مزعجة في الجروب' } })).body.message.id;
  for (let i = 0; i < 2; i++) await h.call('/v1/reports', { token: others[i].token, body: { target_type: 'message', target_id: id, reason: 'insult' }, device: others[i].device });
  assert.equal(h.sql('SELECT state FROM messages WHERE id = ?', id)[0].state, 'visible');
  await h.call('/v1/reports', { token: others[2].token, body: { target_type: 'message', target_id: id, reason: 'insult' }, device: others[2].device });
  assert.equal(h.sql('SELECT state FROM messages WHERE id = ?', id)[0].state, 'removed', '6 members -> 3 reports');
  const outsider = await h.member('sg_out');
  assert.equal((await h.call('/v1/reports', { token: outsider.token, body: { target_type: 'message', target_id: id, reason: 'insult' } })).status, 404, 'only members can report');
});

test('encouragement wall: presets only, no sender stored, goes to whoever asked and got the least', async () => {
  const h = setup();
  const needy = await h.member('ch_need');
  const needy2 = await h.member('ch_need2');
  const sender = await h.member('ch_send');
  const girl = await h.member('ch_girl', { gender: 'f' });
  assert.equal((await h.call('/v1/cheer/send', { token: sender.token, body: { preset: 'strong' } })).body.delivered, false, 'nobody asked yet');
  assert.equal((await h.call('/v1/cheer/send', { token: sender.token, body: { preset: 'free text here' } })).body.error, 'bad_preset');
  await h.call('/v1/cheer/need', { token: needy.token, body: {} });
  await h.call('/v1/cheer/need', { token: needy2.token, body: {} });
  for (const p of ['strong', 'wave', 'dua', 'proud']) await h.call('/v1/cheer/send', { token: sender.token, body: { preset: p } });
  const g = await h.call('/v1/cheer/send', { token: girl.token, body: { preset: 'sabr' } });
  assert.equal(g.body.delivered, false, 'girls reach girls only');
  const in1 = (await h.call('/v1/cheer/inbox', { token: needy.token })).body;
  const in2 = (await h.call('/v1/cheer/inbox', { token: needy2.token })).body;
  assert.equal(in1.cheers.length, 2, 'spread evenly');
  assert.equal(in2.cheers.length, 2);
  assert.equal(in1.asking, true);
  assert.equal((await h.call('/v1/cheer/inbox', { token: needy.token })).body.cheers.length, 0, 'seen once');
  const cols = h.sql("SELECT name FROM pragma_table_info('cheers')").map((c) => c.name);
  assert.ok(!cols.some((c) => /from|sender/.test(c)), 'no sender column');
  const self = await h.call('/v1/cheer/need', { token: sender.token, body: {} });
  assert.equal(self.status, 200);
});

test('counter: phone-local day, once per user per day, undo, stop deletes, other days refused', async () => {
  const h = setup();
  const a = await h.member('cd_a');
  const b = await h.member('cd_b');
  const day = new Date(Date.now() + 13 * 3600 * 1000).toISOString().slice(0, 10); // e.g. a +13h time zone
  await h.call('/v1/stats/clean-day', { token: a.token, body: { day, counted: true } });
  await h.call('/v1/stats/clean-day', { token: a.token, body: { day, counted: true } });
  await h.call('/v1/stats/clean-day', { token: b.token, body: { day, counted: true } });
  let t = await h.call('/v1/stats/today?day=' + day, { token: a.token });
  assert.equal(t.body.inRecovery, 2, 'once per user per day');
  assert.deepEqual(Object.keys(t.body).sort(), ['day', 'inRecovery'], 'a number only');
  await h.call('/v1/stats/clean-day', { token: b.token, body: { day, counted: false } });
  t = await h.call('/v1/stats/today?day=' + day, { token: a.token });
  assert.equal(t.body.inRecovery, 1, 'changing today\'s log removes the count');
  await h.call('/v1/stats/clean-day/stop', { token: a.token, body: {} });
  assert.equal(h.sql('SELECT COUNT(*) AS n FROM clean_days WHERE user_id = ?', a.id)[0].n, 0, 'turning it off deletes the rows');
  assert.equal((await h.call('/v1/stats/clean-day', { token: a.token, body: { day: '2020-01-01', counted: true } })).body.error, 'bad_day');
  assert.equal((await h.call('/v1/stats/clean-day', { token: a.token, body: {} })).body.error, 'bad_day');
});

test('rate limits live in D1 (not KV) and stop spam', async () => {
  const h = setup();
  const a = await h.member('rl_a');
  let last;
  for (let i = 0; i < 31; i++) last = await h.call('/v1/cheer/send', { token: a.token, body: { preset: 'strong' } });
  assert.equal(last.body.error, 'daily_limit');
  assert.ok(h.sql("SELECT n FROM rate_counters WHERE key LIKE 'q:cheer:%'")[0].n >= 31);
});

// ---------- regressions from the external review (2026-12) ----------
test('regression: a deleted account cannot come back with the old token', async () => {
  const h = setup();
  const a = await h.member('del_tok');
  assert.equal((await h.call('/v1/delete-my-data', { token: a.token, body: {} })).status, 200);
  const again = await h.call('/v1/me', { token: a.token });
  assert.equal(again.status, 410);
  assert.equal(again.body.error, 'account_deleted');
  assert.equal(h.sql("SELECT COUNT(*) AS n FROM users WHERE uid = 'del_tok'")[0].n, 0, 'no new row');
  assert.ok(!JSON.stringify(h.sql('SELECT * FROM deleted_accounts')).includes('del_tok'), 'only a hash is kept');
});

test('regression: two moderators deciding the same case at once give one warning only', async () => {
  const h = setup();
  const admin = await accessToken('boss@hisn.test');
  const author = await h.member('race_a');
  const c = await removedCase(h, author, 'كلام مسيء للسباق', 'rcr');
  h.env.DB = slowDb(h.env.DB);
  const [r1, r2] = await Promise.all([
    h.call('/admin/api/case/' + c + '/decide', { access: admin, body: { action: 'warn' } }),
    h.call('/admin/api/case/' + c + '/decide', { access: admin, body: { action: 'warn' } })
  ]);
  assert.deepEqual([r1.status, r2.status].sort(), [200, 409]);
  assert.equal(h.sql('SELECT COUNT(*) AS n FROM warnings WHERE user_id = ?', author.id)[0].n, 1);
  assert.equal(h.sql('SELECT warnings FROM users WHERE id = ?', author.id)[0].warnings, 1);
});

test('regression: a group cannot go over its cap when people join at the same time', async () => {
  const h = setup();
  const a = await h.member('cap_a', { noGroup: true });
  const g = await h.call('/v1/groups', { token: a.token, body: { name: 'جروب صغير جدا', kind: 'private' } });
  h.sql('UPDATE rooms SET cap = 2 WHERE id = ?', g.body.id);
  const joiners = [];
  for (let i = 0; i < 6; i++) joiners.push(await h.member('cap_' + i, { noGroup: true }));
  h.env.DB = slowDb(h.env.DB);
  const res = await Promise.all(joiners.map((m) => h.call('/v1/groups/join', { token: m.token, body: { code: g.body.code } })));
  assert.equal(h.sql('SELECT COUNT(*) AS n FROM room_members WHERE room_id = ?', g.body.id)[0].n, 2);
  assert.equal(res.filter((r) => r.status === 200).length, 1);
});

test('regression: a retried send (same client id) is stored once, and a live-delivery failure does not fail the send', async () => {
  const h = setup();
  const a = await h.member('idem_a');
  const deps = { fetcher, broadcast: async () => { throw new Error('do_down'); } };
  const send = () => handle(new Request('https://hisn.test/v1/rooms/gm/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-device-id': a.device, authorization: 'Bearer ' + a.token },
    body: JSON.stringify({ text: 'رسالة مرة واحدة بس', client_id: 'c-0001-abcd' })
  }), h.env, deps);
  const orig = console.error; console.error = () => {};
  const r1 = await send();
  const r2 = await send();
  console.error = orig;
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal((await r1.json()).message.id, (await r2.json()).message.id);
  assert.equal(h.sql("SELECT COUNT(*) AS n FROM messages WHERE text = 'رسالة مرة واحدة بس'")[0].n, 1);
});

test('regression: an unverified account can read but cannot send or join groups', async () => {
  const h = setup();
  const a = await h.member('unv_a', { verified: false });
  const s = await h.call('/v1/rooms/gm/messages', { token: a.token, body: { text: 'سلام عليكم' } });
  assert.equal(s.status, 403);
  assert.equal(s.body.error, 'verify_email');
  assert.equal((await h.call('/v1/rooms/gm/messages', { token: a.token })).status, 200);
  const b = await h.member('unv_b', { verified: false, noGroup: true });
  assert.equal((await h.call('/v1/groups', { token: b.token, body: { name: 'جروب جديد' } })).body.error, 'verify_email');
});

test('regression: word lists from KV are picked up without a redeploy (cache expires)', async () => {
  const h = setup();
  const kv = new Map();
  h.env.WORDS = { get: async (k) => (kv.has(k) ? kv.get(k) : null) };
  const a = await h.member('wl_a');
  assert.equal((await h.call('/v1/rooms/gm/messages', { token: a.token, body: { text: 'كلمة زفتكلمة جديدة' } })).status, 200);
  kv.set('wordlist', 'زفتكلمة');
  const realNow = Date.now;
  Date.now = () => realNow() + 10 * 60 * 1000;
  try {
    const r = await h.call('/v1/rooms/gm/messages', { token: a.token, body: { text: 'كلمة زفتكلمة تاني' } });
    assert.equal(r.status, 422);
  } finally { Date.now = realNow; }
});

test('regression: leaving a group closes its live connection', async () => {
  const h = setup();
  const a = await h.member('ws_a', { noGroup: true });
  const g = await h.call('/v1/groups', { token: a.token, body: { name: 'جروب الاتصال', kind: 'private' } });
  await h.call('/v1/groups/leave', { token: a.token, body: {} });
  const ev = h.events.find((e) => e.ev.type === 'evict');
  assert.ok(ev, 'evict sent');
  assert.equal(ev.room, g.body.id);
  assert.equal(ev.ev.user, a.ref);
  const { RoomHub } = await import('../src/room.js');
  const closed = [];
  const sockets = { u1: [{ close: (c) => closed.push('u1:' + c), send() {} }], u2: [{ close: (c) => closed.push('u2:' + c), send() {} }] };
  const hub = new RoomHub({ getWebSockets: (tag) => (tag ? sockets[tag] || [] : [...sockets.u1, ...sockets.u2]) });
  await hub.fetch(new Request('https://room/broadcast', { method: 'POST', body: JSON.stringify({ type: 'evict', user: 'u1' }) }));
  assert.deepEqual(closed, ['u1:4003']);
});

test('regression: join codes are long and join attempts are rate limited', async () => {
  const h = setup();
  const a = await h.member('code_a', { noGroup: true });
  const g = await h.call('/v1/groups', { token: a.token, body: { name: 'جروب الكود', kind: 'private' } });
  assert.match(g.body.code, /^HSN-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  const b = await h.member('code_b', { noGroup: true });
  let last;
  for (let i = 0; i < 11; i++) last = await h.call('/v1/groups/join', { token: b.token, body: { code: 'HSN-AAAA-AAA' + (i % 9 + 2) } });
  assert.equal(last.status, 429);
});

test('regression: you can block a member so their messages disappear for you only', async () => {
  const h = setup();
  const a = await h.member('blk_a');
  const b = await h.member('blk_b');
  const c = await h.member('blk_c');
  const id = (await h.call('/v1/rooms/gm/messages', { token: b.token, body: { text: 'رسالة من ب' } })).body.message.id;
  assert.equal((await h.call('/v1/blocks', { token: a.token, body: { user: b.ref, block: true } })).status, 200);
  assert.ok(!(await h.call('/v1/rooms/gm/messages', { token: a.token })).body.messages.some((m) => m.id === id));
  assert.ok((await h.call('/v1/rooms/gm/messages', { token: c.token })).body.messages.some((m) => m.id === id));
  await h.call('/v1/blocks', { token: a.token, body: { user: b.ref, block: false } });
  assert.ok((await h.call('/v1/rooms/gm/messages', { token: a.token })).body.messages.some((m) => m.id === id));
});

test('regression: open cases do not keep message text forever', async () => {
  const h = setup();
  const t = Date.now();
  h.sql("INSERT INTO cases (target_type, target_id, status, snapshot, opened_at) VALUES ('message', 9, 'open', '{\"text\":\"قديم\"}', ?)", t - 61 * DAY);
  await retention(h.env, t);
  const c = h.sql('SELECT status, snapshot, decision FROM cases')[0];
  assert.equal(c.status, 'decided');
  assert.equal(c.decision, 'expired');
  assert.equal(c.snapshot, null);
});

// ---------- review #2 (Update 22) ----------
test('review2: a decision is all-or-nothing — a failure half-way changes nothing and a retry works', async () => {
  const h = setup();
  const admin = await accessToken('boss@hisn.test');
  const author = await h.member('atom_a');
  const c1 = await removedCase(h, author, 'إساءة أولى للاختبار', 'at1');
  assert.equal((await h.call('/admin/api/case/' + c1 + '/decide', { access: admin, body: { action: 'warn' } })).body.warnings, 1);
  const c2 = await removedCase(h, author, 'إساءة تانية للاختبار', 'at2');
  // make the ban step fail once, after the claim, the warning and the warning count already ran
  const real = h.env.DB;
  let fail = true;
  h.env.DB = {
    raw: real.raw,
    prepare: (sql) => {
      const st = real.prepare(sql);
      if (!sql.includes('INSERT INTO bans')) return st;
      const wrap = (x) => ({ bind: (...a) => wrap(x.bind(...a)), runSync: () => { if (fail) { fail = false; throw new Error('disk_io'); } return x.runSync(); }, run: async () => x.runSync(), first: () => x.first(), all: () => x.all() });
      return wrap(st);
    },
    batch: (s) => real.batch(s)
  };
  const bad = await h.call('/admin/api/case/' + c2 + '/decide', { access: admin, body: { action: 'warn' } });
  assert.equal(bad.status, 500);
  assert.equal(h.sql('SELECT status FROM cases WHERE id = ?', c2)[0].status, 'open', 'case still open');
  assert.equal(h.sql('SELECT warnings, ban_count FROM users WHERE id = ?', author.id)[0].warnings, 1, 'no half warning');
  assert.equal(h.sql('SELECT COUNT(*) AS n FROM warnings WHERE user_id = ?', author.id)[0].n, 1);
  assert.equal(h.sql('SELECT COUNT(*) AS n FROM bans')[0].n, 0);
  const ok = await h.call('/admin/api/case/' + c2 + '/decide', { access: admin, body: { action: 'warn' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.ban.level, 1);
  assert.equal(Math.round((ok.body.ban.until - Date.now()) / DAY), 7);
  const u = h.sql('SELECT warnings, ban_count, banned_until FROM users WHERE id = ?', author.id)[0];
  assert.deepEqual([u.warnings, u.ban_count], [0, 1]);
  assert.equal(u.banned_until, ok.body.ban.until);
  assert.equal(h.sql("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'auto_ban'")[0].n, 1);
});

test('review2: one sexual / contact / threat report goes to the urgent queue (not deleted for everyone yet)', async () => {
  const h = setup();
  const admin = await accessToken('boss@hisn.test');
  const author = await h.member('urg_a');
  const rep = await h.member('urg_r');
  const fresh = await h.member('urg_f', { verified: false });
  const other = await h.member('urg_o');
  const id = (await h.call('/v1/rooms/gm/messages', { token: author.token, body: { text: 'ابعتلي رقمك نكمل برا' } })).body.message.id;
  const id2 = (await h.call('/v1/rooms/gm/messages', { token: author.token, body: { text: 'رسالة تانية عادية' } })).body.message.id;
  await h.call('/v1/reports', { token: fresh.token, body: { target_type: 'message', target_id: id2, reason: 'threat' }, device: fresh.device });
  await h.call('/v1/reports', { token: rep.token, body: { target_type: 'message', target_id: id, reason: 'contact' }, device: rep.device });
  const q = await h.call('/admin/api/queue', { access: admin });
  assert.equal(q.body.cases.length, 1, 'an unverified account cannot make a case urgent');
  assert.equal(q.body.cases[0].urgent, true);
  assert.equal(q.body.cases[0].removed, false);
  const seen = (await h.call('/v1/rooms/gm/messages', { token: other.token })).body.messages.map((m) => m.id);
  assert.ok(seen.includes(id), 'one report does not delete for everyone');
  const d = await h.call('/admin/api/case/' + q.body.cases[0].id + '/decide', { access: admin, body: { action: 'remove' } });
  assert.equal(d.status, 200);
  assert.equal(h.sql('SELECT state FROM messages WHERE id = ?', id)[0].state, 'removed');
  assert.equal(h.sql('SELECT warnings FROM users WHERE id = ?', author.id)[0].warnings, 0, 'remove = no warning');
  assert.ok(h.events.some((e) => e.ev.type === 'removed' && e.ev.id === id));
});

test('review2: tiny groups can act — 2 members: 1 report, 3 members: 2 reports', async () => {
  const h = setup();
  const make = async (tag, size) => {
    const a = await h.member(tag + '_a', { noGroup: true });
    const g = await h.call('/v1/groups', { token: a.token, body: { name: 'جروب ' + tag, kind: 'private' } });
    const others = [];
    for (let i = 0; i < size - 1; i++) {
      const m = await h.member(tag + '_' + i, { noGroup: true });
      await h.call('/v1/groups/join', { token: m.token, body: { code: g.body.code } });
      others.push(m);
    }
    const id = (await h.call('/v1/rooms/' + g.body.id + '/messages', { token: a.token, body: { text: 'رسالة مزعجة هنا' } })).body.message.id;
    return { others, id };
  };
  const report = (m, id) => h.call('/v1/reports', { token: m.token, body: { target_type: 'message', target_id: id, reason: 'insult' }, device: m.device });
  const two = await make('tw', 2);
  await report(two.others[0], two.id);
  assert.equal(h.sql('SELECT state FROM messages WHERE id = ?', two.id)[0].state, 'removed', '2 members -> the other one is enough');
  const three = await make('th', 3);
  await report(three.others[0], three.id);
  assert.equal(h.sql('SELECT state FROM messages WHERE id = ?', three.id)[0].state, 'visible');
  await report(three.others[1], three.id);
  assert.equal(h.sql('SELECT state FROM messages WHERE id = ?', three.id)[0].state, 'removed', '3 members -> both others');
});

test('review2: the server deletes the Firebase account, retries from a queue, keeps the tombstone until then', async () => {
  const h = setup();
  _clearAdminToken();
  const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', keys.privateKey)).toString('base64');
  Object.assign(h.env, { FIREBASE_SA_EMAIL: 'deleter@hisn-test.iam.gserviceaccount.com', FIREBASE_SA_KEY: '-----BEGIN PRIVATE KEY-----\\n' + pkcs8 + '\\n-----END PRIVATE KEY-----' });
  let down = true;
  const calls = [];
  h.deps.fetcher = async (url, init) => {
    if (String(url).includes('oauth2.googleapis.com')) {
      const jwt = new URLSearchParams(init.body).get('assertion');
      calls.push('oauth:' + JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url')).iss);
      return new Response(JSON.stringify({ access_token: 'at1', expires_in: 3600 }));
    }
    if (String(url).includes('identitytoolkit')) {
      calls.push('delete:' + JSON.parse(init.body).localId + ':' + init.headers.authorization);
      return down ? new Response('{}', { status: 503 }) : new Response('{}');
    }
    return fetcher(url);
  };
  const a = await h.member('fbdel_a');
  const r = await h.call('/v1/delete-my-data', { token: a.token, body: {} });
  assert.equal(r.body.firebase, 'queued', 'Firebase was down');
  assert.ok(calls.includes('oauth:deleter@hisn-test.iam.gserviceaccount.com'));
  assert.ok(calls.includes('delete:fbdel_a:Bearer at1'));
  const q = h.sql('SELECT uid, attempts, last_error FROM firebase_deletions')[0];
  assert.deepEqual([q.uid, q.attempts, q.last_error], ['fbdel_a', 1, 'delete_503']);
  assert.equal((await h.call('/v1/me', { token: a.token })).status, 410, 'blocked while pending');
  // 40 days later the tombstone is still there, because Firebase never confirmed
  await retention(h.env, Date.now() + 40 * DAY);
  assert.equal(h.sql('SELECT COUNT(*) AS n FROM deleted_accounts')[0].n, 1);
  // not due yet -> nothing; due -> deleted and removed from the queue
  assert.equal((await processDeletions(h.env, { fetcher: h.deps.fetcher })).deleted, 0, 'backoff');
  down = false;
  const done = await processDeletions(h.env, { fetcher: h.deps.fetcher, t: Date.now() + 3600 * 1000 });
  assert.equal(done.deleted, 1);
  assert.equal(h.sql('SELECT COUNT(*) AS n FROM firebase_deletions')[0].n, 0, 'the uid is not kept after Firebase confirms');
  await retention(h.env, Date.now() + 40 * DAY);
  assert.equal(h.sql('SELECT COUNT(*) AS n FROM deleted_accounts')[0].n, 0);
});

test('review2: App Check — off by default, monitor lets through, enforce needs a valid token for an allowed app', async () => {
  const h = setup();
  const a = await h.member('ac_a');
  const acToken = (extra = {}) => sign(Object.assign({
    iss: 'https://firebaseappcheck.googleapis.com/123456', aud: ['projects/123456', 'projects/hisn-test'],
    sub: '1:123456:android:play', iat: sec(), exp: sec() + 3600
  }, extra));
  // send the App Check header directly (the harness call() has no option for it)
  const withAc = async (ac) => {
    const headers = { 'content-type': 'application/json', 'x-device-id': a.device, authorization: 'Bearer ' + a.token };
    if (ac) headers['x-firebase-appcheck'] = ac;
    const res = await handle(new Request('https://hisn.test/v1/me', { headers }), h.env, h.deps);
    return res.status;
  };
  assert.equal(await withAc(null), 200, 'off by default');
  Object.assign(h.env, { APP_CHECK: 'monitor', FIREBASE_PROJECT_NUMBER: '123456', APP_CHECK_APP_IDS: '1:123456:android:play,1:123456:android:github' });
  assert.equal(await withAc(null), 200, 'monitor only logs');
  h.env.APP_CHECK = 'enforce';
  assert.equal(await withAc(null), 401);
  assert.equal(await withAc(await acToken()), 200, 'Play edition');
  assert.equal(await withAc(await acToken({ sub: '1:123456:android:github' })), 200, 'GitHub edition');
  assert.equal(await withAc(await acToken({ sub: '1:999:android:other' })), 401, 'unknown app');
  assert.equal(await withAc(await acToken({ iss: 'https://firebaseappcheck.googleapis.com/999' })), 401, 'other project');
  assert.equal(await withAc(await acToken({ exp: sec() - 5 })), 401, 'expired');
  assert.equal(await withAc(await sign({ iss: 'https://firebaseappcheck.googleapis.com/123456', aud: ['projects/123456'], sub: '1:123456:android:play', iat: sec(), exp: sec() + 60 }, other.privateKey)), 401, 'forged');
});
