// Encouragement wall + "people with a clean day today" counter (decision Update 19, replaces the global chat).
//  - Only ready-made messages (preset ids). No free text, so nothing to moderate and no abuse.
//  - The sender is NOT stored. The receiver sees "someone from Hisn" and the preset text.
//  - "I need encouragement" puts you in the pool for 6 hours; senders reach the person who got the least.
//  - The counter («يوم في التعافي») is OFF unless the person turns it on; rows are deleted after 3 days.
import { HttpError, DAY, now, one, run } from './community.js';

// Texts live in the app (both genders, 10 languages); the server only knows the ids.
export const PRESETS = ['strong', 'wave', 'proud', 'together', 'one_day', 'dua', 'sabr'];
const NEED_TTL = 6 * 3600 * 1000;

export async function needCheer(env, u, { takeQuota } = {}) {
  if (!u.gender) throw new HttpError(409, 'need_name');
  if (takeQuota && !(await takeQuota(env, 'u' + u.id, 'need', 6)).ok) throw new HttpError(429, 'daily_limit');
  await run(env.DB, 'INSERT INTO cheer_needs (user_id, gender, received, created_at) VALUES (?, ?, 0, ?) ON CONFLICT(user_id) DO UPDATE SET created_at = excluded.created_at, received = 0',
    u.id, u.gender, now());
  return { ok: true, until: now() + NEED_TTL };
}

export async function sendCheer(env, u, body, { takeQuota } = {}) {
  const preset = body && PRESETS.includes(body.preset) ? body.preset : null;
  if (!preset) throw new HttpError(400, 'bad_preset');
  if (!u.gender) throw new HttpError(409, 'need_name');
  if (takeQuota && !(await takeQuota(env, 'u' + u.id, 'cheer', 30)).ok) throw new HttpError(429, 'daily_limit');
  // the person (same gender, not me) who asked in the last 6 hours and got the least so far
  const to = await one(env.DB,
    `SELECT user_id FROM cheer_needs WHERE gender = ? AND user_id != ? AND created_at > ? AND received < 20
      ORDER BY received ASC, random() LIMIT 1`, u.gender, u.id, now() - NEED_TTL);
  if (!to) return { ok: true, delivered: false }; // nobody is asking right now
  await run(env.DB, 'INSERT INTO cheers (to_user, preset, created_at) VALUES (?, ?, ?)', to.user_id, preset, now());
  await run(env.DB, 'UPDATE cheer_needs SET received = received + 1 WHERE user_id = ?', to.user_id);
  return { ok: true, delivered: true };
}

export async function cheerInbox(env, u) {
  const rows = await env.DB.prepare('SELECT id, preset, created_at FROM cheers WHERE to_user = ? AND seen = 0 ORDER BY id LIMIT 50').bind(u.id).all();
  const list = rows.results || [];
  if (list.length) await run(env.DB, 'UPDATE cheers SET seen = 1 WHERE to_user = ? AND id <= ?', u.id, list[list.length - 1].id);
  const need = await one(env.DB, 'SELECT created_at FROM cheer_needs WHERE user_id = ? AND created_at > ?', u.id, now() - NEED_TTL);
  return { cheers: list.map((c) => ({ preset: c.preset, at: c.created_at })), asking: !!need };
}

const utcDay = (t = now()) => new Date(t).toISOString().slice(0, 10);

// The day is the PHONE's local day ("today" for the person), not UTC. It must be a real date within
// one day of UTC today (time zones go from -12 to +14 hours), so nobody can fill other days.
export function checkDay(v, t = now()) {
  const d = String(v || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d + 'T00:00:00Z'))) throw new HttpError(400, 'bad_day');
  if (d < utcDay(t - DAY) || d > utcDay(t + DAY)) throw new HttpError(400, 'bad_day');
  return d;
}

// "Count me" is OFF by default (Update 22). When it is on, the app sends:
//   {day, counted: true}  after the person marks today as a day in recovery  (once per user per day)
//   {day, counted: false} if they change today's log afterwards                (the row is deleted)
export async function countCleanDay(env, u, body = {}) {
  const day = checkDay(body.day);
  if (body.counted === false) {
    await run(env.DB, 'DELETE FROM clean_days WHERE day = ? AND user_id = ?', day, u.id);
    return { ok: true, counted: false };
  }
  await run(env.DB, 'INSERT OR IGNORE INTO clean_days (day, user_id) VALUES (?, ?)', day, u.id);
  return { ok: true, counted: true };
}

// Turning "count me" off deletes every row of this person at once.
export async function stopCounting(env, u) {
  await run(env.DB, 'DELETE FROM clean_days WHERE user_id = ?', u.id);
  return { ok: true };
}

export async function todayCount(env, dayParam) {
  const day = dayParam ? checkDay(dayParam) : utcDay();
  const r = await one(env.DB, 'SELECT COUNT(*) AS n FROM clean_days WHERE day = ?', day);
  return { day, inRecovery: r ? r.n : 0 };
}

export { utcDay, NEED_TTL, DAY };
