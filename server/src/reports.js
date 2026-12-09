// Reports (spec sections 2 and D7-D9).
//  - Reporting a message hides it for the reporter at once (listMessages skips it).
//  - When the weighted reports reach the group's threshold from enough accounts and devices, the message
//    is deleted for everyone and the case enters the moderators' queue. Threshold = a third of the group,
//    at most REPORT_THRESHOLD (10), at least 3 — but never more than the other members (n - 1), so a
//    group of 2 or 3 can still act. If every other member reported, report weight doesn't matter.
//  - Severity (Update 22): ONE report for sexual / contact (luring outside Hisn) / threat puts the case
//    at the top of the moderators' queue at once (urgent). It does not delete for everyone by itself.
//  - A name that reaches the threshold gets a temporary name for everyone (set here, on the server).
//  - "needs_help" is not a report: no case, no hide, no penalty. The author sees a support card once.
import { HttpError, DAY, now, one, all, run, publicId, groupOf } from './community.js';

export const REASONS = ['insult', 'sexual', 'spam', 'contact', 'threat', 'impersonation', 'other', 'needs_help'];
export const URGENT = ['sexual', 'contact', 'threat'];
export const MIN_ACCOUNTS = 3;
export const MIN_DEVICES = 3;

// accounts (and devices) needed: 3, or every other member in a group of 2-3
export function minReporters(members = 30) {
  return Math.max(1, Math.min(MIN_ACCOUNTS, members - 1));
}

export function threshold(env, members = 30) {
  const max = Number(env.REPORT_THRESHOLD) > 0 ? Number(env.REPORT_THRESHOLD) : 10;
  return Math.min(max, Math.max(minReporters(members), Math.ceil(members / 3)));
}

export function reporterWeight(u, t = now()) {
  const base = u.verified && t - u.created_at >= DAY ? 1 : 0.5;
  const trust = Math.min(1.5, Math.max(0.6, 0.5 + (u.upheld + 1) / (u.decided + 2)));
  return Math.round(base * trust * 100) / 100;
}

function parseUserRef(v) {
  const m = /^u(\d+)$/.exec(String(v || ''));
  return m ? Number(m[1]) : null;
}

export function tempName(rand = Math.random) {
  return 'عضو_مؤقت_' + (1000 + Math.floor(rand() * 9000));
}

async function snapshotFor(env, type, target) {
  if (type === 'name') return { name: target.name };
  const ctx = await all(env.DB,
    `SELECT m.id, m.user_id, m.text, m.created_at, us.name, us.temp_name FROM messages m JOIN users us ON us.id = m.user_id
      WHERE m.room_id = ? AND m.id BETWEEN ? AND ? AND m.state != 'removed' ORDER BY m.id`,
    target.room_id, target.id - 6, target.id + 6);
  const i = ctx.findIndex((x) => x.id === target.id);
  const around = ctx.slice(Math.max(0, i - 2), i + 3).map((x) => ({
    u: x.user_id, who: x.temp_name || x.name, text: x.text, at: x.created_at, target: x.id === target.id
  }));
  return { room: target.room_id, text: target.text, context: around };
}

function signalsOf(rows) {
  const s = [];
  const byDevice = new Map();
  rows.forEach((r) => { if (r.device) byDevice.set(r.device, (byDevice.get(r.device) || 0) + 1); });
  if ([...byDevice.values()].some((n) => n >= 2)) s.push('shared_device');
  const created = rows.map((r) => r.reporter_created_at).filter(Boolean).sort((a, b) => a - b);
  for (let i = 0; i + 2 < created.length; i++) if (created[i + 2] - created[i] < 3600000) { s.push('new_accounts_cluster'); break; }
  const times = rows.map((r) => r.created_at).sort((a, b) => a - b);
  for (let i = 0; i + 4 < times.length; i++) if (times[i + 4] - times[i] < 120000) { s.push('burst'); break; }
  if (rows.length >= 3 && rows.filter((r) => r.weight < 0.75).length * 2 > rows.length) s.push('mostly_unverified');
  return s;
}

// -> { ok, hidden } ; throws HttpError
export async function fileReport(env, u, body, { device, takeQuota, broadcast, role }) {
  const db = env.DB;
  if (!u.name) throw new HttpError(409, 'need_name');
  const type = body && body.target_type === 'name' ? 'name' : (body && body.target_type === 'message' ? 'message' : null);
  const reason = body && REASONS.includes(body.reason) ? body.reason : null;
  if (!type || !reason) throw new HttpError(400, 'bad_report');

  if (takeQuota) {
    const q1 = await takeQuota(env, 'u' + u.id, 'report', 10);
    const q2 = await takeQuota(env, device, 'reportdev', 30);
    if (!q1.ok || !q2.ok) throw new HttpError(429, 'report_limit');
  }

  // resolve the target
  let target;
  let subjectId;
  let roomId;
  if (type === 'message') {
    target = await one(db, 'SELECT * FROM messages WHERE id = ?', Number(body.target_id) || 0);
    if (!target) throw new HttpError(404, 'not_found');
    roomId = target.room_id;
    if (!(await one(db, 'SELECT 1 AS ok FROM room_members WHERE room_id = ? AND user_id = ?', roomId, u.id))) throw new HttpError(404, 'not_found');
    subjectId = target.user_id;
  } else {
    // names are only seen inside groups: you can report a name in your own group
    subjectId = parseUserRef(body.target_id);
    target = subjectId ? await one(db, 'SELECT * FROM users WHERE id = ?', subjectId) : null;
    roomId = await groupOf(env, u.id);
    if (!target || !target.name || !roomId || (await groupOf(env, subjectId)) !== roomId) throw new HttpError(404, 'not_found');
  }
  if (subjectId === u.id) throw new HttpError(400, 'own_content');

  if (reason === 'needs_help') {
    await run(db, 'INSERT OR IGNORE INTO help_flags (user_id, day, created_at) VALUES (?, ?, ?)', subjectId, new Date().toISOString().slice(0, 10), now());
    return { ok: true, kind: 'help' };
  }
  if (type === 'message' && target.state === 'removed') return { ok: true, hidden: true };

  // open (or reuse) the case
  let c = await one(db, "SELECT * FROM cases WHERE target_type = ? AND target_id = ? AND status = 'open'", type, target.id);
  if (!c) {
    const snap = JSON.stringify(await snapshotFor(env, type, target));
    await run(db, 'INSERT OR IGNORE INTO cases (target_type, target_id, subject_user_id, snapshot, opened_at) VALUES (?, ?, ?, ?, ?)', type, target.id, subjectId, snap, now());
    c = await one(db, "SELECT * FROM cases WHERE target_type = ? AND target_id = ? AND status = 'open'", type, target.id);
  }

  const size = await one(db, 'SELECT COUNT(*) AS n FROM room_members WHERE room_id = ?', roomId);
  const n = size ? size.n : 30;
  const T = threshold(env, n);
  const need = minReporters(n);
  const w = role ? T : reporterWeight(u);
  try {
    await run(db, 'INSERT INTO reports (case_id, target_type, target_id, reporter_id, device, reason, weight, reporter_created_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      c.id, type, target.id, u.id, device || null, reason, w, u.created_at, now());
  } catch (e) {
    throw new HttpError(409, 'already_reported');
  }

  const rows = await all(db, 'SELECT reporter_id, device, weight, reporter_created_at, created_at FROM reports WHERE case_id = ?', c.id);
  const weight = rows.reduce((a, r) => a + r.weight, 0);
  const reporters = new Set(rows.map((r) => r.reporter_id).filter(Boolean)).size;
  const devices = new Set(rows.map((r) => r.device).filter(Boolean)).size;
  const everyone = reporters >= n - 1 && devices >= n - 1; // all the other members reported it
  const reach = !c.hidden && (role || (reporters >= need && devices >= need && (weight >= T || everyone)));
  // urgent: a serious reason from a verified account (a fresh throwaway account can't jump the queue)
  const urgent = c.urgent || (URGENT.includes(reason) && (u.verified || role)) ? 1 : 0;
  await run(db, 'UPDATE cases SET weight = ?, reporters = ?, devices = ?, signals = ?, hidden = ?, urgent = ? WHERE id = ?',
    weight, reporters, devices, JSON.stringify(signalsOf(rows)), reach || c.hidden ? 1 : 0, urgent, c.id);

  if (reach) {
    if (type === 'message') {
      await run(db, "UPDATE messages SET state = 'removed' WHERE id = ?", target.id);
      if (broadcast) await broadcast(env, target.room_id, { type: 'removed', id: target.id });
    } else {
      const tn = tempName();
      await run(db, 'UPDATE users SET temp_name = ?, must_rename = 1 WHERE id = ?', tn, target.id);
      if (broadcast) await broadcast(env, roomId, { type: 'rename', author: publicId(target.id), name: tn });
    }
    await run(db, 'INSERT INTO audit_log (actor, action, target_type, target_id, case_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      role ? role.email : 'system', role ? 'moderator_report' : 'auto_remove', type, target.id, c.id, now());
  }
  return { ok: true, hidden: true };
}
