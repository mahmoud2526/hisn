// Accounts, names, groups (forts + private groups) and their messages. No global room.
// Spec: claude/hisn-community-moderation-spec.md
import { localNameCheck, nameKey, randomName } from './names.js';
import { moderate, loadWords } from './moderate.js';
import { localCheck, mentionsContactApp } from './localFilter.js';

export const DAY = 24 * 3600 * 1000;
export const ROOM_LIMIT = 100;          // a room shows the latest 100 messages
export const BAN_DAYS = [7, 14, 30, 90]; // 1st ban 7 days, then longer; stays at 90 after that

export class HttpError extends Error {
  constructor(status, code, extra) { super(code); this.status = status; this.code = code; this.extra = extra || null; }
}

export const now = () => Date.now();
const one = (db, sql, ...args) => db.prepare(sql).bind(...args).first();
const all = async (db, sql, ...args) => (await db.prepare(sql).bind(...args).all()).results || [];
const run = (db, sql, ...args) => db.prepare(sql).bind(...args).run();
export { one, all, run };

export function publicId(id) { return 'u' + id; }
export function displayName(u) { return u.temp_name || u.name || ('عضو_' + u.id); }
export function isBanned(u, t = now()) { return !!(u.banned_until && u.banned_until > t); }

export async function uidHash(uid) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('hisn:' + uid));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Finds or creates the user row for a verified Firebase identity.
// A deleted account is never re-created from an old token (410 account_deleted).
export async function userFor(env, ident) {
  const db = env.DB;
  let u = await one(db, 'SELECT * FROM users WHERE uid = ?', ident.uid);
  if (!u) {
    if (await one(db, 'SELECT 1 AS ok FROM deleted_accounts WHERE uid_hash = ?', await uidHash(ident.uid))) throw new HttpError(410, 'account_deleted');
    await run(db, 'INSERT OR IGNORE INTO users (uid, verified, created_at) VALUES (?, ?, ?)', ident.uid, ident.verified ? 1 : 0, now());
    u = await one(db, 'SELECT * FROM users WHERE uid = ?', ident.uid);
  } else if (ident.verified && !u.verified) {
    await run(db, 'UPDATE users SET verified = 1 WHERE id = ?', u.id);
    u.verified = 1;
  }
  return u;
}

// ---------- me ----------
export async function getMe(env, u) {
  const db = env.DB;
  const warnings = await all(db, 'SELECT id, reason, created_at FROM warnings WHERE user_id = ? AND revoked = 0 ORDER BY id DESC LIMIT 10', u.id);
  const ban = isBanned(u) ? await one(db, 'SELECT id, level, until FROM bans WHERE user_id = ? AND lifted_by IS NULL ORDER BY id DESC LIMIT 1', u.id) : null;
  const appeals = await all(db, 'SELECT id, kind, ref_id, status FROM appeals WHERE user_id = ? ORDER BY id DESC LIMIT 10', u.id);
  // Support card: shown once, never says who flagged or that anyone was contacted.
  const help = await one(db, 'SELECT id FROM help_flags WHERE user_id = ? AND shown = 0 AND created_at > ? ORDER BY id LIMIT 1', u.id, now() - 7 * DAY);
  if (help) await run(db, 'UPDATE help_flags SET shown = 1 WHERE user_id = ?', u.id);
  const member = await one(db, 'SELECT r.id, r.kind, r.name, r.icon, r.color, r.code FROM room_members m JOIN rooms r ON r.id = m.room_id WHERE m.user_id = ?', u.id);
  return {
    id: publicId(u.id),
    name: u.name,
    displayName: displayName(u),
    gender: u.gender,
    mustRename: !!u.must_rename,
    tempName: u.temp_name,
    warnings: u.warnings,
    warningsList: warnings,
    ban: ban ? { id: ban.id, level: ban.level, until: ban.until } : null,
    appeals,
    group: member || null,
    supportCard: !!help
  };
}

// ---------- names ----------
export async function nameAvailable(env, raw, userId) {
  const key = nameKey(raw);
  if (await one(env.DB, 'SELECT key FROM blocked_names WHERE key = ?', key)) return false;
  const row = await one(env.DB, 'SELECT user_id FROM names WHERE key = ?', key);
  return !row || row.user_id === userId;
}

export async function checkNameFor(env, raw, userId) {
  const words = await loadWords(env);
  const local = localNameCheck(raw, { words });
  if (!local.ok) return { ok: false, reason: local.reason };
  if (!(await nameAvailable(env, raw, userId))) return { ok: false, reason: 'taken' };
  return { ok: true, reason: null };
}

// Claim or change the name. Gender is set once (it decides the rooms) and can't be changed here.
export async function setName(env, u, body) {
  const db = env.DB;
  const raw = String((body && body.name) || '').trim().slice(0, 60);
  const c = await checkNameFor(env, raw, u.id);
  if (!c.ok) throw new HttpError(409, 'name_' + c.reason);
  let gender = u.gender;
  if (!gender) {
    if (!body || (body.gender !== 'm' && body.gender !== 'f')) throw new HttpError(400, 'gender_required');
    gender = body.gender;
  }
  const key = nameKey(raw);
  try {
    await db.batch([
      db.prepare('DELETE FROM names WHERE user_id = ?').bind(u.id),
      db.prepare('INSERT INTO names (key, user_id, display, created_at) VALUES (?, ?, ?, ?)').bind(key, u.id, raw, now()),
      db.prepare('UPDATE users SET name = ?, temp_name = NULL, must_rename = 0, gender = ? WHERE id = ?').bind(raw, gender, u.id)
    ]);
  } catch (e) {
    // UNIQUE(key) lost a race with someone else
    throw new HttpError(409, 'name_taken');
  }
  return { ok: true, name: raw };
}

export async function suggestName(env, gender, rand = Math.random) {
  for (let i = 0; i < 25; i++) {
    const n = randomName(gender === 'f' ? 'f' : 'm', rand);
    if (await nameAvailable(env, n, -1)) return n;
  }
  return null;
}

// ---------- rooms ----------
export async function roomAccess(env, u, roomId) {
  const room = await one(env.DB, 'SELECT * FROM rooms WHERE id = ?', roomId);
  if (!room) throw new HttpError(404, 'room_not_found');
  if (room.gender !== u.gender) throw new HttpError(403, 'room_forbidden');
  const m = await one(env.DB, 'SELECT 1 AS ok FROM room_members WHERE room_id = ? AND user_id = ?', roomId, u.id);
  if (!m) throw new HttpError(403, 'not_member');
  return room;
}

// HSN-XXXX-XXXX from 32 letters/digits without look-alikes (no I, O, 0, 1): about 10^12 codes.
const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function joinCode() {
  const b = crypto.getRandomValues(new Uint8Array(8));
  const c = Array.from(b, (x) => CODE_ABC[x % 32]).join('');
  return 'HSN-' + c.slice(0, 4) + '-' + c.slice(4);
}

export async function createGroup(env, u, body) {
  const db = env.DB;
  requireProfile(u);
  requireVerified(u);
  if (await one(db, 'SELECT 1 AS ok FROM room_members WHERE user_id = ?', u.id)) throw new HttpError(409, 'already_in_group');
  const name = String((body && body.name) || '').trim().slice(0, 40);
  if (Array.from(name).length < 3) throw new HttpError(400, 'group_name');
  const words = await loadWords(env);
  if (localCheck(name, words).action !== 'allow' || mentionsContactApp(name)) throw new HttpError(400, 'group_name');
  const kind = body && body.kind === 'fort' ? 'fort' : 'private';
  const id = 'g' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  for (let i = 0; i < 8; i++) {
    const code = joinCode();
    try {
      await db.batch([
        db.prepare('INSERT INTO rooms (id, kind, gender, name, icon, color, code, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(id, kind, u.gender, name, String((body && body.icon) || 'shield').slice(0, 16), String((body && body.color) || '#5E3A1F').slice(0, 9), code, now()),
        db.prepare('INSERT INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?)').bind(id, u.id, now())
      ]);
      return { ok: true, id, code };
    } catch (e) { /* code collision: try another */ }
  }
  throw new HttpError(503, 'try_again');
}

export async function joinGroup(env, u, body, { takeQuota, device } = {}) {
  const db = env.DB;
  requireProfile(u);
  requireVerified(u);
  // every attempt counts, so codes can't be guessed by trying many
  if (takeQuota) {
    const q1 = await takeQuota(env, 'u' + u.id, 'join', 10);
    const q2 = await takeQuota(env, device, 'joindev', 20);
    if (!q1.ok || !q2.ok) throw new HttpError(429, 'too_many_tries');
  }
  const code = String((body && body.code) || '').trim().toUpperCase().replace(/\s/g, '');
  const room = await one(db, 'SELECT * FROM rooms WHERE code = ?', code);
  if (!room) throw new HttpError(404, 'bad_code');
  if (room.gender !== u.gender) throw new HttpError(404, 'bad_code'); // don't reveal other-gender groups
  let res;
  try {
    // check-and-insert in ONE statement, so two people joining at once can't go over the cap
    res = await run(db, `INSERT INTO room_members (room_id, user_id, joined_at)
      SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM room_members WHERE room_id = ?) < (SELECT cap FROM rooms WHERE id = ?)`,
    room.id, u.id, now(), room.id, room.id);
  } catch (e) {
    throw new HttpError(409, 'already_in_group'); // one group at a time (user_id UNIQUE)
  }
  if (!res.meta || !res.meta.changes) throw new HttpError(409, 'group_full');
  return { ok: true, id: room.id, name: room.name, kind: room.kind };
}

export async function groupOf(env, userId) {
  const r = await one(env.DB, 'SELECT room_id FROM room_members WHERE user_id = ?', userId);
  return r ? r.room_id : null;
}

// Closes the user's live connection to a room (the Durable Object closes sockets tagged with the user).
async function evict(env, broadcast, roomId, userId) {
  if (!roomId || !broadcast) return;
  try { await broadcast(env, roomId, { type: 'evict', user: publicId(userId) }); } catch (e) { console.error('evict_failed', e && e.message); }
}

export async function leaveGroup(env, u, { broadcast } = {}) {
  const g = await groupOf(env, u.id);
  await run(env.DB, 'DELETE FROM room_members WHERE user_id = ?', u.id);
  await evict(env, broadcast, g, u.id);
  return { ok: true };
}

// "Block this member" for me only.
export async function setBlock(env, u, body) {
  const m = /^u(\d+)$/.exec(String((body && body.user) || ''));
  if (!m || Number(m[1]) === u.id) throw new HttpError(400, 'bad_user');
  if (body.block === false) await run(env.DB, 'DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?', u.id, Number(m[1]));
  else {
    if (!(await one(env.DB, 'SELECT 1 AS ok FROM users WHERE id = ?', Number(m[1])))) throw new HttpError(404, 'not_found');
    await run(env.DB, 'INSERT OR IGNORE INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)', u.id, Number(m[1]), now());
  }
  return { ok: true };
}

// ---------- messages ----------
function requireProfile(u) {
  if (!u.name || !u.gender) throw new HttpError(409, 'need_name');
  if (u.must_rename) throw new HttpError(403, 'must_rename');
}

// Talking in a group needs a confirmed email (or Google). Reading does not.
function requireVerified(u) {
  if (!u.verified) throw new HttpError(403, 'verify_email');
}

// Latest 100 visible messages. Messages this user reported are hidden for them at once.
export async function listMessages(env, u, roomId, before) {
  await roomAccess(env, u, roomId);
  const rows = await all(env.DB,
    `SELECT m.id, m.user_id, m.text, m.state, m.created_at, us.name, us.temp_name
       FROM messages m JOIN users us ON us.id = m.user_id
      WHERE m.room_id = ? AND m.id < ?
        AND (m.state = 'visible' OR m.user_id = ?)
        AND NOT EXISTS (SELECT 1 FROM reports r WHERE r.target_type = 'message' AND r.target_id = m.id AND r.reporter_id = ?)
        AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocker_id = ? AND b.blocked_id = m.user_id)
      ORDER BY m.id DESC LIMIT ?`,
    roomId, Number(before) > 0 ? Number(before) : Number.MAX_SAFE_INTEGER, u.id, u.id, u.id, ROOM_LIMIT);
  return {
    messages: rows.reverse().map((m) => ({
      id: m.id,
      author: publicId(m.user_id),
      name: m.temp_name || m.name,
      text: m.state === 'removed' ? null : m.text,
      removed: m.state === 'removed', // only the author still sees their removed message (as a notice)
      mine: m.user_id === u.id,
      at: m.created_at
    }))
  };
}

export async function sendMessage(env, u, roomId, body, { broadcast, takeQuota, device }) {
  requireProfile(u);
  requireVerified(u);
  if (isBanned(u)) throw new HttpError(403, 'banned', { until: u.banned_until });
  await roomAccess(env, u, roomId);
  const text = String((body && body.text) || '').trim();
  const clientId = body && typeof body.client_id === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(body.client_id) ? body.client_id : null;
  const asMsg = (r) => ({ id: r.id, author: publicId(u.id), name: displayName(u), text: r.text, removed: r.state === 'removed', at: r.created_at });
  // a retry of a send that already went through returns the stored message (no duplicate)
  if (clientId) {
    const prev = await one(env.DB, 'SELECT id, text, state, created_at FROM messages WHERE user_id = ? AND client_id = ?', u.id, clientId);
    if (prev) return { ok: true, message: Object.assign({ mine: true }, asMsg(prev)) };
  }
  // short burst limit (5 per 30 s) + daily cap per account and per device
  const recent = await one(env.DB, 'SELECT COUNT(*) AS n FROM messages WHERE user_id = ? AND created_at > ?', u.id, now() - 30000);
  if (recent.n >= 5) throw new HttpError(429, 'slow_down');
  if (takeQuota) {
    const q1 = await takeQuota(env, 'u' + u.id, 'msg', Number(env.MESSAGE_DAILY_LIMIT) || 300);
    const q2 = await takeQuota(env, device, 'msgdev', (Number(env.MESSAGE_DAILY_LIMIT) || 300) * 2);
    if (!q1.ok || !q2.ok) throw new HttpError(429, 'daily_limit');
  }
  // The phone already checked; the server re-checks because a modified app could skip it.
  // A block here is NOT a warning (warnings come from moderators only).
  const m = await moderate(env, text);
  if (m.action === 'support') throw new HttpError(422, 'support');
  if (m.action === 'block') throw new HttpError(422, 'blocked', { reason: m.reason });
  const t = now();
  let id;
  try {
    const res = await run(env.DB, 'INSERT INTO messages (room_id, user_id, text, client_id, created_at) VALUES (?, ?, ?, ?, ?)', roomId, u.id, text, clientId, t);
    id = res.meta.last_row_id;
  } catch (e) {
    // two retries raced: the other one stored it
    const prev = clientId ? await one(env.DB, 'SELECT id, text, state, created_at FROM messages WHERE user_id = ? AND client_id = ?', u.id, clientId) : null;
    if (!prev) throw e;
    return { ok: true, message: Object.assign({ mine: true }, asMsg(prev)) };
  }
  const msg = { id, author: publicId(u.id), name: displayName(u), text, removed: false, at: t };
  // Live delivery is best effort: the message is stored, and the others get it on their next refresh.
  if (broadcast) {
    try { await broadcast(env, roomId, { type: 'message', message: msg }); } catch (e) { console.error('broadcast_failed', e && e.message); }
  }
  return { ok: true, message: Object.assign({ mine: true }, msg) };
}

// ---------- delete my data (spec section 7) ----------
export async function deleteMyData(env, u, { broadcast } = {}) {
  const db = env.DB;
  await evict(env, broadcast, await groupOf(env, u.id), u.id);
  // their messages quoted as context in other people's cases
  const quoted = await all(db, 'SELECT id, snapshot FROM cases WHERE snapshot LIKE ?', '%"u":' + u.id + ',%');
  for (const c of quoted) {
    const snap = JSON.parse(c.snapshot);
    snap.context = (snap.context || []).map((x) => (x.u === u.id ? { u: null, who: '—', text: '(اتمسحت مع الحساب)', at: x.at, target: x.target } : x));
    await run(db, 'UPDATE cases SET snapshot = ? WHERE id = ?', JSON.stringify(snap), c.id);
  }
  await db.batch([
    // reports this user filed stay counted, without the reporter
    db.prepare('UPDATE reports SET reporter_id = NULL, device = NULL WHERE reporter_id = ?').bind(u.id),
    // cases about this user's messages / name: drop the text, keep the action
    db.prepare('UPDATE cases SET snapshot = NULL, subject_user_id = NULL WHERE subject_user_id = ?').bind(u.id),
    db.prepare('DELETE FROM messages WHERE user_id = ?').bind(u.id),
    db.prepare('DELETE FROM names WHERE user_id = ?').bind(u.id),
    db.prepare('DELETE FROM warnings WHERE user_id = ?').bind(u.id),
    db.prepare('DELETE FROM bans WHERE user_id = ?').bind(u.id),
    db.prepare('DELETE FROM appeals WHERE user_id = ?').bind(u.id),
    db.prepare('DELETE FROM help_flags WHERE user_id = ?').bind(u.id),
    db.prepare('DELETE FROM room_members WHERE user_id = ?').bind(u.id),
    db.prepare('DELETE FROM cheer_needs WHERE user_id = ?').bind(u.id),
    db.prepare('DELETE FROM cheers WHERE to_user = ?').bind(u.id),
    db.prepare('DELETE FROM clean_days WHERE user_id = ?').bind(u.id),
    db.prepare('DELETE FROM user_blocks WHERE blocker_id = ? OR blocked_id = ?').bind(u.id, u.id),
    db.prepare('DELETE FROM users WHERE id = ?').bind(u.id),
    db.prepare('INSERT OR REPLACE INTO deleted_accounts (uid_hash, deleted_at) VALUES (?, ?)').bind(await uidHash(u.uid), now()),
    // the Firebase sign-in account is deleted by the server (firebaseAdmin.js), retried until it succeeds
    db.prepare('INSERT OR REPLACE INTO firebase_deletions (uid, uid_hash, attempts, next_try, created_at) VALUES (?, ?, 0, ?, ?)').bind(u.uid, await uidHash(u.uid), now(), now())
  ]);
  return { ok: true };
}

// ---------- appeals ----------
// One appeal per warning / ban / name decision.
export async function fileAppeal(env, u, body) {
  const kind = body && ['warning', 'ban', 'name'].includes(body.kind) ? body.kind : null;
  const text = String((body && body.text) || '').trim().slice(0, 500);
  if (!kind || text.length < 5) throw new HttpError(400, 'bad_appeal');
  let ref;
  if (kind === 'warning') {
    const w = await one(env.DB, 'SELECT id FROM warnings WHERE id = ? AND user_id = ? AND revoked = 0', Number(body.ref_id) || 0, u.id);
    if (!w) throw new HttpError(404, 'not_found');
    ref = w.id;
  } else if (kind === 'ban') {
    const b = await one(env.DB, 'SELECT id FROM bans WHERE user_id = ? AND lifted_by IS NULL AND until > ? ORDER BY id DESC LIMIT 1', u.id, now());
    if (!b) throw new HttpError(404, 'not_found');
    ref = b.id;
  } else {
    if (!u.must_rename) throw new HttpError(404, 'not_found');
    ref = u.id;
  }
  try {
    await run(env.DB, 'INSERT INTO appeals (user_id, kind, ref_id, text, created_at) VALUES (?, ?, ?, ?, ?)', u.id, kind, ref, text, now());
  } catch (e) {
    throw new HttpError(409, 'already_appealed');
  }
  return { ok: true };
}
