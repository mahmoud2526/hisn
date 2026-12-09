// Daily cleanup (spec section 6). Runs from the Worker's cron trigger.
import { DAY, now, run } from './community.js';

export async function retention(env, t = now()) {
  const db = env.DB;
  const r = {};
  const n = async (k, sql, ...args) => { const res = await run(db, sql, ...args); r[k] = (res.meta && res.meta.changes) || 0; };
  await n('messages', 'DELETE FROM messages WHERE created_at < ?', t - 30 * DAY);
  // decided cases (+ their reports and text snapshot) 90 days after the decision; open cases stay until decided
  await n('reports', "DELETE FROM reports WHERE case_id IN (SELECT id FROM cases WHERE status = 'decided' AND decided_at < ?)", t - 90 * DAY);
  await n('cases', "DELETE FROM cases WHERE status = 'decided' AND decided_at < ?", t - 90 * DAY);
  // an open case nobody decided in 60 days is closed and its text dropped (the message itself is long gone)
  await n('expiredCases', "UPDATE cases SET status = 'decided', decision = 'expired', decided_by = 'system', decided_at = ?, snapshot = NULL WHERE status = 'open' AND opened_at < ?", t, t - 60 * DAY);
  // the tombstone stays while Firebase has not confirmed the sign-in account is gone
  await n('deletedAccounts', 'DELETE FROM deleted_accounts WHERE deleted_at < ? AND uid_hash NOT IN (SELECT uid_hash FROM firebase_deletions)', t - 30 * DAY);
  await n('appeals', "DELETE FROM appeals WHERE status != 'open' AND decided_at < ?", t - 90 * DAY);
  await n('help', 'DELETE FROM help_flags WHERE created_at < ?', t - 7 * DAY);
  await n('audit', 'DELETE FROM audit_log WHERE created_at < ?', t - 365 * DAY);
  await n('blockedNames', 'DELETE FROM blocked_names WHERE created_at < ?', t - 365 * DAY);
  await n('bans', 'DELETE FROM bans WHERE until < ? AND created_at < ?', t, t - 365 * DAY);
  await n('cheerNeeds', 'DELETE FROM cheer_needs WHERE created_at < ?', t - DAY);
  await n('cheers', 'DELETE FROM cheers WHERE created_at < ?', t - 7 * DAY);
  await n('cleanDays', 'DELETE FROM clean_days WHERE day < ?', new Date(t - 3 * DAY).toISOString().slice(0, 10));
  await n('counters', 'DELETE FROM rate_counters WHERE expires_at < ?', t);
  return r;
}
