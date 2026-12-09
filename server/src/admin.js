// Moderation panel API (spec sections 3 and 4). Every call: Cloudflare Access JWT + an email in `roles`.
//   admin     = everything (bans, lifting bans, moderators, audit log)
//   moderator = queue, case decisions, warning/name appeals
import { verifyAccess } from './auth.js';
import { nameKey } from './names.js';
import { HttpError, BAN_DAYS, DAY, now, one, all, run, publicId, groupOf } from './community.js';

const ACTIONS = { message: ['no_warning', 'remove', 'warn'], name: ['restore_name', 'force_rename', 'warn'] };

export async function requireRole(request, env, opts = {}) {
  let who;
  try { who = await verifyAccess(request, env, opts); } catch (e) { throw new HttpError(401, 'access_required'); }
  return roleFor(env, who.email);
}

export async function roleFor(env, email) {
  const admins = String(env.ADMIN_EMAILS || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
  if (admins.includes(email)) {
    await run(env.DB, "INSERT OR IGNORE INTO roles (email, role, added_by, created_at) VALUES (?, 'admin', 'bootstrap', ?)", email, now());
    return { email, role: 'admin' };
  }
  const r = await one(env.DB, 'SELECT role FROM roles WHERE email = ?', email);
  if (!r) throw new HttpError(403, 'not_a_moderator');
  return { email, role: r.role };
}

function needAdmin(role) {
  if (role.role !== 'admin') throw new HttpError(403, 'admin_only');
}

async function audit(env, actor, action, targetType, targetId, caseId, note) {
  await run(env.DB, 'INSERT INTO audit_log (actor, action, target_type, target_id, case_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    actor, action, targetType || null, targetId == null ? null : targetId, caseId == null ? null : caseId, note ? String(note).slice(0, 300) : null, now());
}

function parseUser(v) {
  const m = /^u(\d+)$/.exec(String(v || ''));
  if (!m) throw new HttpError(400, 'bad_user');
  return Number(m[1]);
}

// ---------- queue ----------
export async function queue(env, role, url) {
  const below = url.searchParams.get('below') === '1';
  const rows = await all(env.DB,
    // main queue: deleted by the threshold OR urgent (one sexual / contact / threat report). "below": the rest.
    `SELECT id, target_type, weight, reporters, devices, hidden, urgent, signals, snapshot, opened_at FROM cases
      WHERE status = 'open' AND ${below ? 'hidden = 0 AND urgent = 0' : '(hidden = 1 OR urgent = 1)'}
      ORDER BY urgent DESC, weight DESC, opened_at LIMIT 100`);
  const out = [];
  for (const c of rows) {
    const reasons = await all(env.DB, 'SELECT reason, COUNT(*) AS n FROM reports WHERE case_id = ? GROUP BY reason ORDER BY n DESC', c.id);
    const snap = c.snapshot ? JSON.parse(c.snapshot) : {};
    out.push({
      id: c.id, type: c.target_type, urgent: !!c.urgent, weight: c.weight, reporters: c.reporters, devices: c.devices, removed: !!c.hidden,
      signals: JSON.parse(c.signals || '[]'), reasons,
      preview: String(snap.text || snap.name || '').slice(0, 80), openedAt: c.opened_at
    });
  }
  return { cases: out, below };
}

export async function caseDetail(env, role, id) {
  const c = await one(env.DB, 'SELECT * FROM cases WHERE id = ?', id);
  if (!c) throw new HttpError(404, 'not_found');
  const reasons = await all(env.DB, 'SELECT reason, COUNT(*) AS n FROM reports WHERE case_id = ? GROUP BY reason ORDER BY n DESC', c.id);
  let author = null;
  if (c.subject_user_id) {
    const u = await one(env.DB, 'SELECT id, name, temp_name, warnings, ban_count, banned_until FROM users WHERE id = ?', c.subject_user_id);
    if (u) {
      const removed = await one(env.DB, "SELECT COUNT(*) AS n FROM messages WHERE user_id = ? AND state = 'removed'", u.id);
      // Only what a moderator needs: no email, uid, device, streak or day log.
      author = { id: publicId(u.id), name: u.temp_name ? u.name + ' (مؤقتًا: ' + u.temp_name + ')' : u.name, warnings: u.warnings, bans: u.ban_count, bannedUntil: u.banned_until, removedMessages: removed.n };
    }
  }
  return {
    id: c.id, type: c.target_type, status: c.status, urgent: !!c.urgent, removed: !!c.hidden, weight: c.weight, reporters: c.reporters, devices: c.devices,
    signals: JSON.parse(c.signals || '[]'), reasons, snapshot: c.snapshot ? JSON.parse(c.snapshot) : null, author,
    decision: c.decision, decidedBy: c.decided_by, openedAt: c.opened_at, decidedAt: c.decided_at,
    actions: c.status === 'open' ? ACTIONS[c.target_type] : []
  };
}

// ---------- bans ----------
export async function applyBan(env, userId, byEmail, auto, note) {
  // one statement bumps the level, so two bans at once can't pick the same level
  const u = await one(env.DB, 'UPDATE users SET ban_count = ban_count + 1, warnings = 0 WHERE id = ? RETURNING id, ban_count', userId);
  if (!u) throw new HttpError(404, 'not_found');
  const level = u.ban_count;
  const until = now() + BAN_DAYS[Math.min(level, BAN_DAYS.length) - 1] * DAY;
  await run(env.DB, 'UPDATE users SET banned_until = ? WHERE id = ?', until, u.id);
  await run(env.DB, 'INSERT INTO bans (user_id, level, until, auto, by_email, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', u.id, level, until, auto ? 1 : 0, byEmail, note || null, now());
  await audit(env, byEmail, auto ? 'auto_ban' : 'ban', 'user', u.id, null, 'level ' + level);
  return { level, until };
}

async function liftBan(env, userId, byEmail, note) {
  await run(env.DB, 'UPDATE bans SET lifted_by = ? WHERE user_id = ? AND lifted_by IS NULL AND until > ?', byEmail, userId, now());
  await run(env.DB, 'UPDATE users SET banned_until = NULL WHERE id = ?', userId);
  await audit(env, byEmail, 'lift_ban', 'user', userId, null, note);
}

// ---------- decisions ----------
// The whole decision is ONE D1 batch (one transaction). The first statement claims the case and
// writes a random token; every other statement only acts while the case carries that token.
// So: two moderators at once -> only one batch does anything; a failure half-way -> D1 rolls the
// whole batch back and the case is still open, so the moderator can simply try again.
const banDaysSql = (lvl) => `(CASE WHEN ${lvl} <= 1 THEN ${BAN_DAYS[0]} WHEN ${lvl} = 2 THEN ${BAN_DAYS[1]} WHEN ${lvl} = 3 THEN ${BAN_DAYS[2]} ELSE ${BAN_DAYS[3]} END)`;

export async function decideCase(env, role, id, body, { broadcast } = {}) {
  const db = env.DB;
  const c = await one(db, 'SELECT * FROM cases WHERE id = ?', id);
  if (!c) throw new HttpError(404, 'not_found');
  if (c.status !== 'open') throw new HttpError(409, 'already_decided');
  const action = body && body.action;
  if (!ACTIONS[c.target_type].includes(action)) throw new HttpError(400, 'bad_action');
  const note = body && body.note ? String(body.note).slice(0, 300) : null;
  const top = await one(db, 'SELECT reason FROM reports WHERE case_id = ? GROUP BY reason ORDER BY COUNT(*) DESC LIMIT 1', c.id);
  const reason = (top && top.reason) || 'other';
  const t = now();
  const tok = crypto.randomUUID();
  const G = 'EXISTS (SELECT 1 FROM cases WHERE id = ? AND decision_token = ?)'; // guard: "this batch won the claim"
  const st = (sql, ...a) => db.prepare(sql).bind(...a);
  const upheld = action === 'warn' || action === 'force_rename';
  const uid = c.subject_user_id;
  const s = [st("UPDATE cases SET status = 'decided', decision = ?, decided_by = ?, decided_at = ?, decision_token = ? WHERE id = ? AND status = 'open'", action, role.email, t, tok, c.id)];
  const after = []; // live events, sent only if the batch committed

  if (c.target_type === 'message' && (action === 'warn' || action === 'remove')) {
    // the message stays deleted whatever the decision; an urgent / below-threshold one is deleted now
    const m = await one(db, 'SELECT room_id, state FROM messages WHERE id = ?', c.target_id);
    s.push(st(`UPDATE messages SET state = 'removed' WHERE id = ? AND ${G}`, c.target_id, c.id, tok));
    s.push(st(`UPDATE cases SET hidden = 1 WHERE id = ? AND ${G}`, c.id, c.id, tok));
    if (m && m.state !== 'removed') after.push([m.room_id, { type: 'removed', id: c.target_id }]);
  }
  if (c.target_type === 'name' && uid) {
    if (action === 'restore_name') {
      const u = await one(db, 'SELECT name FROM users WHERE id = ?', uid);
      s.push(st(`UPDATE users SET temp_name = NULL, must_rename = 0 WHERE id = ? AND ${G}`, uid, c.id, tok));
      const g = await groupOf(env, uid);
      if (u && u.name && g) after.push([g, { type: 'rename', author: publicId(uid), name: u.name }]);
    } else {
      // release the name, block it for everyone for a year, keep a temporary name until the owner picks one
      s.push(st(`INSERT OR IGNORE INTO blocked_names (key, created_at) SELECT key, ? FROM names WHERE user_id = ? AND ${G}`, t, uid, c.id, tok));
      s.push(st(`DELETE FROM names WHERE user_id = ? AND ${G}`, uid, c.id, tok));
      s.push(st(`UPDATE users SET must_rename = 1, temp_name = COALESCE(temp_name, 'عضو_مؤقت_' || (1000 + abs(random()) % 9000)) WHERE id = ? AND ${G}`, uid, c.id, tok));
    }
  }
  if (action === 'warn' && uid) {
    s.push(st(`INSERT INTO warnings (user_id, case_id, reason, note, by_email, created_at) SELECT ?, ?, ?, ?, ?, ? WHERE ${G}`, uid, c.id, reason, note, role.email, t, c.id, tok));
    s.push(st(`UPDATE users SET warnings = warnings + 1 WHERE id = ? AND ${G}`, uid, c.id, tok));
    s.push(st(`INSERT INTO audit_log (actor, action, target_type, target_id, case_id, note, created_at) SELECT ?, 'warn', 'user', ?, ?, ?, ? WHERE ${G}`, role.email, uid, c.id, note, t, c.id, tok));
    // 2 warnings -> chat ban (7, 14, 30, 90 days). Only the warning that reaches exactly 2 bans.
    s.push(st(`INSERT INTO bans (user_id, level, until, auto, by_email, note, created_at)
      SELECT id, ban_count + 1, ? + ${banDaysSql('ban_count + 1')} * ?, 1, ?, 'second warning', ? FROM users WHERE id = ? AND warnings = 2 AND ${G}`,
      t, DAY, role.email, t, uid, c.id, tok));
    s.push(st(`INSERT INTO audit_log (actor, action, target_type, target_id, case_id, note, created_at)
      SELECT ?, 'auto_ban', 'user', id, ?, 'level ' || (ban_count + 1), ? FROM users WHERE id = ? AND warnings = 2 AND ${G}`, role.email, c.id, t, uid, c.id, tok));
    s.push(st(`UPDATE users SET banned_until = ? + ${banDaysSql('ban_count + 1')} * ?, ban_count = ban_count + 1, warnings = 0
      WHERE id = ? AND warnings = 2 AND ${G}`, t, DAY, uid, c.id, tok));
  }
  s.push(st(`UPDATE users SET ${upheld ? 'upheld = upheld + 1, ' : ''}decided = decided + 1 WHERE id IN (SELECT reporter_id FROM reports WHERE case_id = ?) AND ${G}`, c.id, c.id, tok));
  s.push(st(`INSERT INTO audit_log (actor, action, target_type, target_id, case_id, note, created_at) SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${G}`,
    role.email, 'decide_' + action, c.target_type, c.target_id, c.id, note, t, c.id, tok));

  const res = await db.batch(s); // throws -> nothing was applied, case still open
  if (!res[0].meta || !res[0].meta.changes) throw new HttpError(409, 'already_decided');

  if (broadcast) for (const [room, ev] of after) { try { await broadcast(env, room, ev); } catch (e) { /* live update only */ } }
  let result = {};
  if (action === 'warn' && uid) {
    const u = await one(db, 'SELECT warnings FROM users WHERE id = ?', uid);
    const b = await one(db, 'SELECT level, until FROM bans WHERE user_id = ? AND created_at = ? AND auto = 1 ORDER BY id DESC LIMIT 1', uid, t);
    result = b ? { warnings: 2, ban: { level: b.level, until: b.until } } : { warnings: u ? u.warnings : 0, ban: null };
  }
  return Object.assign({ ok: true }, result);
}

// ---------- appeals ----------
export async function listAppeals(env, role) {
  const rows = await all(env.DB, "SELECT a.id, a.user_id, a.kind, a.ref_id, a.text, a.created_at FROM appeals a WHERE a.status = 'open' ORDER BY a.id LIMIT 100");
  return {
    appeals: rows
      .filter((a) => role.role === 'admin' || a.kind !== 'ban')
      .map((a) => ({ id: a.id, user: publicId(a.user_id), kind: a.kind, ref: a.ref_id, text: a.text, at: a.created_at }))
  };
}

export async function decideAppeal(env, role, id, body) {
  const a = await one(env.DB, 'SELECT * FROM appeals WHERE id = ?', id);
  if (!a) throw new HttpError(404, 'not_found');
  if (a.status !== 'open') throw new HttpError(409, 'already_decided');
  if (a.kind === 'ban') needAdmin(role);
  const accept = body && body.accept === true;
  if (accept) {
    if (a.kind === 'warning') {
      const w = await one(env.DB, 'SELECT * FROM warnings WHERE id = ? AND user_id = ? AND revoked = 0', a.ref_id, a.user_id);
      if (w) {
        await run(env.DB, 'UPDATE warnings SET revoked = 1 WHERE id = ?', w.id);
        await run(env.DB, 'UPDATE users SET warnings = MAX(0, warnings - 1) WHERE id = ?', a.user_id);
      }
    } else if (a.kind === 'ban') {
      await liftBan(env, a.user_id, role.email, 'appeal ' + a.id);
    } else if (a.kind === 'name') {
      // give the original name back if nobody took it meanwhile
      const u = await one(env.DB, 'SELECT id, name FROM users WHERE id = ?', a.user_id);
      if (u && u.name) {
        const key = nameKey(u.name);
        await run(env.DB, 'DELETE FROM blocked_names WHERE key = ?', key);
        await run(env.DB, 'INSERT OR IGNORE INTO names (key, user_id, display, created_at) VALUES (?, ?, ?, ?)', key, u.id, u.name, now());
      }
      await run(env.DB, 'UPDATE users SET temp_name = NULL, must_rename = CASE WHEN EXISTS (SELECT 1 FROM names WHERE user_id = users.id) THEN 0 ELSE 1 END WHERE id = ?', a.user_id);
    }
  }
  await run(env.DB, 'UPDATE appeals SET status = ?, decided_by = ?, decided_at = ? WHERE id = ?', accept ? 'accepted' : 'rejected', role.email, now(), a.id);
  await audit(env, role.email, accept ? 'appeal_accept' : 'appeal_reject', a.kind, a.ref_id, null, null);
  return { ok: true };
}

// ---------- users (admin) ----------
export async function userAction(env, role, ref, body) {
  needAdmin(role);
  const id = parseUser(ref);
  const action = body && body.action;
  const note = body && body.note ? String(body.note).slice(0, 300) : null;
  if (action === 'ban') return Object.assign({ ok: true }, await applyBan(env, id, role.email, false, note));
  if (action === 'lift_ban') { await liftBan(env, id, role.email, note); return { ok: true }; }
  throw new HttpError(400, 'bad_action');
}

// ---------- moderators (admin) ----------
export async function listModerators(env, role) {
  needAdmin(role);
  return { moderators: await all(env.DB, 'SELECT email, role, added_by, created_at FROM roles ORDER BY role, email') };
}

export async function addModerator(env, role, body) {
  needAdmin(role);
  const email = String((body && body.email) || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'bad_email');
  const r = body && body.role === 'admin' ? 'admin' : 'moderator';
  await run(env.DB, 'INSERT INTO roles (email, role, added_by, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET role = excluded.role', email, r, role.email, now());
  await audit(env, role.email, 'add_' + r, 'role', null, null, email);
  return { ok: true };
}

export async function removeModerator(env, role, email) {
  needAdmin(role);
  const e = String(email || '').toLowerCase();
  if (e === role.email) throw new HttpError(400, 'cannot_remove_self');
  await run(env.DB, 'DELETE FROM roles WHERE email = ?', e);
  await audit(env, role.email, 'remove_role', 'role', null, null, e);
  return { ok: true };
}

export async function auditLog(env, role) {
  needAdmin(role);
  return { log: await all(env.DB, 'SELECT id, actor, action, target_type, target_id, case_id, note, created_at FROM audit_log ORDER BY id DESC LIMIT 200') };
}
