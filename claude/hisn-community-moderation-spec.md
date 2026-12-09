# Hisn — groups, reports and moderation spec (Updates 18–22)

Date: 2026-10-20, updated 2026-10-22 (Update 19: no global chat) and 2026-12-09 (Update 22: atomic decisions, urgent reports, tiny groups, Firebase deletion, counter off by default, App Check). Status: decisions locked with Mahmoud before writing code. Code follows this file; change this file first if a rule changes.

## 1. Decisions

| # | Decision |
|---|---|
| D1 | **Helper = scripted only**, fully on the phone and offline. Branches: urge, guilt after a slip, needs encouragement, needs a practical plan, plus crisis rules. No chat model for now. An optional download may come later, only after tests on mid-range and weak phones show it is needed. |
| D2 | **Two separate on-device checks**: an abuse check and a sexual-content check, plus contact and self-harm rules. Phase 1 is a normalizer plus word lists and rules. Phase 2 is a small TFLite classifier, after a labelled Arabic and Egyptian dataset exists. Both work offline. |
| D3 | **Clear and unclear hits are both not published.** The user sees why and can edit. **No warning comes from a check.** Nothing is sent to the server about a blocked message. |
| D4 | **Warnings come from moderators only**, never from the AI and never from user reports by themselves. **2 warnings mean a chat ban**: the user can still read their group but can't send messages, and the group still handles their approvals. **1st ban 7 days, then 14, 30, 90.** Warnings reset to 0 after each ban. App protection keeps working. Only the admin can lift a ban early. The user can appeal each warning or ban once. |
| D5 | **Backend: Cloudflare Workers + D1 + Durable Objects.** Firebase Auth is used for sign-in only. Every request carries a Firebase ID token that the Worker verifies. This replaces the shared app key. Firebase App Check is verified in the Worker too (`APP_CHECK = off / monitor / enforce`, both editions' app ids). |
| D6 | **Roles**: `admin` (Mahmoud, bootstrapped from `ADMIN_EMAILS`) and `moderator`. The admin adds and removes moderators. The panel sits behind Cloudflare Access, and the Worker verifies the Access JWT too. The Access policy requires MFA. |
| D7 | **Reporting a message hides it for the reporter at once.**<br>When the weighted reports reach **a third of the group**, the message **is deleted for everyone** and the case goes to the moderators' queue. The threshold is at least 3 and at most 10, so a full fort needs 10.<br>The message stays deleted whatever the moderator decides. The moderator only decides: **warning or no warning**.<br>Below the threshold, reports are collected and shown in «تحت الحد». Only members of the group can report its messages and names.<br>**Urgent (Update 22):** ONE report for sexual content, contact (luring outside Hisn) or a threat, from a verified account, puts the case at the top of the queue without deleting it for everyone. The moderator can remove it with or without a warning. |
| D8 | **Names are decided on the server.** A temporary name is applied by the server for everyone, never by the reporter's phone. The owner can appeal and must pick a new name. |
| D9 | **"This person needs help" is a separate path.** It causes no hide, mute or warning. The author later sees a gentle support card that does not say anyone reported them or contacted them. |
| D10 | **Retention is enforced by a daily cron** in D1 (see section 6), and account deletion removes or anonymises data (see section 7). |
| D11 | **No global chat (Update 19).** People talk only inside their fort (up to 30) or private group.<br>The Community tab is replaced by **«التشجيع»**:<br>• A daily counter («يوم في التعافي»), a number only. **Off by default** (Update 22); the day is the phone's local day.<br>• An encouragement wall with **ready-made messages only**: no free text, and the sender is never stored.<br>«محتاج تشجيع» puts you in the pool for 6 hours. Each message goes to the same-gender person who asked and has received the least. |

## 2. Report weighting (anti-abuse)

- **One report per reporter per target.** This is enforced by a UNIQUE constraint.
- **Rate limit:** 10 reports per user per day, and 30 per device per day.
- **Where counters live:** all rate counters are in D1 (`rate_counters`), not KV. KV's free tier allows only 1,000 writes a day.
- **Reporter weight** = `base × trust`:
  - `base` is 1.0 for a verified account (Google, or email confirmed with the code). It is 0.5 when the account is not verified, or is less than 24 hours old.
  - `trust` = `0.5 + (upheld + 1) / (decided + 2)`, clamped to 0.6–1.5. Reporters whose reports are usually rejected count for less.
- **Delete-for-everyone threshold:** `need = min(3, n − 1)` accounts and devices; threshold = `min(REPORT_THRESHOLD (10), max(need, ceil(n / 3)))`, where n is the group size. A group of 2 needs 1 report, 3 needs 2, 6 needs 3, 30 needs 10. If every other member reported, report weight doesn't matter. A brand-new or unverified account counts as half, so fresh accounts on one phone can't delete a message.
- **Ignored or immediate:**
  - Reports from the author on their own message are ignored.
  - A moderator's own report hides the item immediately and opens a case.
- **Suspicious signals are logged on the case for the moderator, not acted on automatically:**
  - many reporters created in the same hour;
  - one device behind several accounts;
  - a burst of reports within 2 minutes.

## 3. Moderation actions

| Action | Who | Effect |
|---|---|---|
| no_warning | moderator | Case closed. A message already deleted by the threshold stays deleted; an urgent one below the threshold stays visible. Reporters' `decided` goes up (not `upheld`). |
| remove | moderator | The message is deleted for everyone, with no warning. |
| warn | moderator | Warning for the author. Reporters' `upheld` goes up.<br>At the **2nd warning a chat ban is applied automatically** in the same step: 7 days, then 14, 30 and 90. Warnings go back to 0. |
| force_rename | moderator | A temporary name is set by the server, `must_rename` = 1, and the old name is released and blocked for a year. |
| restore_name | moderator | Removes the temporary name; the original name comes back. |
| ban / lift_ban | admin | Manual ban (next level) or lifting a ban early. |
| add_moderator / remove_moderator | admin | Changes the roles table. |
| decide_appeal | moderator (warning) / admin (ban) | Accept: the warning or ban is revoked. Reject: closed. |

Every action is written to `audit_log`: actor, action, target internal id, case id, time and a short note.

**Atomic (Update 22):** a decision and all its effects (message removal, name changes, warning, automatic ban, reporter trust, audit rows) run as ONE `DB.batch`. The first statement claims the case with a random `decision_token`; every other statement only acts while the case holds that token. A failure rolls back everything and the case stays open.

## 4. What a moderator sees (minimum needed)

- **The message:** the reported text, plus up to 2 messages before and 2 after in the same group, with nicknames.
- **The author:** internal id (`u123`), nickname, current warnings and past removed count.
- **The reports:** count, reasons and total weight. **Reporter identities are not shown**, only "3 reporters, 2 devices", plus any suspicious signals.
- **Never shown:**
  - email, Firebase uid, device id
  - streak, day log, slip answers
  - anything from the encouragement wall

## 5. Data model (D1)

See `server/migrations/0001_community.sql`. Tables:
- users
- names
- blocked_names
- rooms (fort / private only)
- room_members
- messages
- cases
- reports
- warnings
- bans
- appeals
- roles
- help_flags
- audit_log
- cheer_needs, cheers (encouragement wall; no sender column)
- clean_days (daily counter)
- rate_counters
- firebase_deletions (uid kept only until Firebase confirms the account is deleted)
- `0002_review2.sql`: `cases.decision_token`, `cases.urgent`, `firebase_deletions`

## 6. Retention (daily cron)

| Data | Kept |
|---|---|
| Group messages | 30 days (the room shows only the latest 100) |
| Open cases and reports | Until decided |
| Decided cases, reports and their message snapshots | 90 days after the decision, then deleted |
| help_flags | 7 days |
| Encouragement received | 7 days |
| «محتاج تشجيع» requests | 1 day |
| Daily counter rows | 3 days (phone-local days span ±1 day of UTC) |
| Rate counters | 48 hours |
| audit_log | 1 year, with no message text (only ids and the action) |
| Appeals | 90 days after the decision |
| D1 Time Travel (point-in-time restore) | 30 days on the Workers Paid plan, 7 on free (check before launch). Deleted rows can be restored within it; say so in the privacy policy. |
| Deleted-account tombstone (uid hash) | 30 days, and longer while the Firebase deletion is still pending |
| firebase_deletions | Until Firebase confirms (retries 5 min → 24 h) |
| Worker logs | Error codes and status only, never text |

## 7. Account deletion

- Deleted:
  - messages
  - name row
  - warnings
  - appeals
  - help_flags about the user
  - cheers received, cheer requests and counter rows
  - group membership
  - the user row
- Reports the user filed: `reporter_id` set to NULL; the weight already counted stays.
- Reports and cases about the user's messages: the snapshot text is deleted (also where their message appears as context in someone else's case). The case keeps only the action.
- **The Firebase sign-in account is deleted by the server** (Identity Toolkit, service account), not by the phone. If Firebase fails, the uid waits in `firebase_deletions` and a 30-minute cron retries. The response says `firebase: deleted | queued`; on `queued` the phone also tries.
- Bans end when the account is deleted. This is a known gap: a banned person can make a new account. It is accepted for now, and device-level limits make it harder.

## 8. API (Worker)

- **App endpoints:** every `/v1/*` endpoint except `/v1/blocklist` requires `Authorization: Bearer <Firebase ID token>`. Rooms are groups only, and there is no world room.
  - `GET  /v1/me` — profile, warnings, ban, `must_rename`, pending support card, group
  - `POST /v1/me/name` — claim or rename (rules + UNIQUE)
  - `GET  /v1/rooms/:room/messages?before=` — latest 100. Hidden ones are removed; the author still sees their own, marked.
  - `POST /v1/rooms/:room/messages` — server re-check, ban check, rate limit, insert, broadcast through the room's Durable Object
  - `GET  /v1/rooms/:room/live` — WebSocket (Durable Object)
  - `POST /v1/groups` · `/v1/groups/join {code}` · `/v1/groups/leave`
  - `POST /v1/reports` `{target_type: message|name, target_id, reason}`. Reason is one of: insult, sexual, spam, contact, **threat**, impersonation, other, **needs_help**. sexual / contact / threat are urgent.
  - `POST /v1/appeals` `{kind: warning|ban|name, ref_id, text}`
  - `POST /v1/cheer/need` · `POST /v1/cheer/send {preset}` · `GET /v1/cheer/inbox`
  - `POST /v1/stats/clean-day {day, counted}` (only if the user turned «احسبني في العدّاد» on; `counted:false` undoes today) · `POST /v1/stats/clean-day/stop` (deletes all my rows) · `GET /v1/stats/today?day=`
  - `POST /v1/delete-my-data` → `{ok, firebase: deleted|queued}`
- **Panel endpoints:** every `/admin/*` endpoint requires a Cloudflare Access JWT, and the email must be in `roles`.
  - `GET  /admin/` — panel page
  - `GET  /admin/api/queue`, `GET /admin/api/case/:id`
  - `POST /admin/api/case/:id/decide` `{action, note}`
  - `GET  /admin/api/appeals`, `POST /admin/api/appeal/:id/decide`
  - `POST /admin/api/user/:id` `{action: ban|lift_ban}` (admin only)
  - `GET  /admin/api/log` (admin only)
  - `GET/POST/DELETE /admin/api/moderators` (admin only)

## 9. Before launch (tests)

- **Classifiers:** run them on a labelled set of Arabic, Egyptian, Arabizi and misspelled text. Track false positives (wrongly blocked) separately from misses.
- **Network test:** nothing about blocked messages or the helper leaves the phone.
- **Abuse test:**
  - Fresh accounts on one device cannot hide a message.
  - The same reporter cannot report twice.
  - People outside the group cannot report its messages.
- **Deletion test:** after account deletion, no row holds the user's text or uid, except the counted report weight.
- **Permission test:** a moderator cannot ban, unban or add moderators, and a non-role email gets 403.
- **Atomicity test:** a failure in the middle of a decision changes nothing, and a retry applies it once.
- **App Check:** run in `monitor` for at least a week of beta and read the failure counts before `enforce`.
