# حصن (Hisn) — Decisions update 3

Continues `claude/hisn-decisions-update-2.md` (Updates 1–18). Where they differ, this file wins. Updates 20–22 also override `claude/hisn-community-moderation-spec.md` and `claude/hisn-privacy-audit.md` where they differ, until those are rewritten.

## Update 19: no global chat, encouragement wall, daily counter (2026-10-22)
Full rules: `claude/hisn-community-moderation-spec.md` (D11).

- **The global chat was removed.** Reasons:
  - It was the riskiest part: strangers talking to people at their weakest moment, in a porn-recovery app.
  - It drove most of the moderation load and the scaling problem (one room for a million users can't work).
  - Google Play is strict with open user chat.
- **People talk only inside their fort (up to 30) or private group.**
  - Reports, warnings, bans and appeals now apply to group chats.
  - **Report threshold:** a third of the group, at least 3 and at most 10. A full fort needs 10 and a group of 6 needs 3, from at least 3 accounts on 3 devices.
  - Only members can report a group's messages or names.
  - Inviting to a private group is by code only.
- **New tab «التشجيع»** (replaces «المجتمع»):
  - **Daily counter:** «N كمّلوا يوم نضيف النهارده», a number only.
    - The app sends "one clean day today" once a day, only if Settings → Privacy → «احسبني في عدّاد يوم نضيف النهارده» is on (on by default; still to decide).
    - Rows are kept 2 days.
  - **«محتاج تشجيع»:** for 6 hours, anyone who taps a ready-made message reaches you. Delivery goes to the same-gender person who asked and has received the least.
  - **Encouragement wall:** 7 ready-made messages, 2 of them shown only to the Islamic style. **No free text, and the sender is not stored**, so there is nothing to moderate. Limit 30 a day.
- **Server:**
  - World rooms removed.
  - New `cheer.js`: `/v1/cheer/need|send|inbox`, `/v1/stats/clean-day|today`.
  - Rate limits moved from KV to D1 (`rate_counters`): KV's free tier allows only 1,000 writes a day, which would have stopped the chat at about 500 messages.
  - 33 server tests pass. The migration was applied to a local D1 with wrangler, and the Worker bundles.
- **Flutter:** `community/group_chat_client.dart` (was community_client) and `community/cheer_client.dart`. Not compiled here.
- **Design:**
  - Chat tabs are now المساعد · المجموعات · التشجيع.
  - Group messages have a ⋮ menu for reporting. The warning and ban banners live in the group view.
  - Settings, Privacy, Onboarding, Approvals and the moderation panel copy were updated.

## Other decisions in this round

- **Costs (Cloudflare, checked on its pricing page 2026-10-22):**
  - The free plan is enough for thousands of daily users.
  - At around 1M daily users the estimate was about $900–1,500 a month. The real limits there are a single big room and a single D1 database, both now avoided by having no global chat.
  - Moderators will cost more than the servers.
- **Screen Guard model licence:**
  - **GantMan nsfw_model:** MIT for the code. Check the weights and any third-party material before shipping, and credit it in an open-source licences screen.
  - **NudeNet:** PyPI says MIT, but its models are YOLOv8 (Ultralytics, AGPL-3.0 by their terms). Don't ship it in a closed-source build until that is settled: a legal opinion or an Ultralytics commercial licence.
  - **Long term:** our own detector, trained with a permissive framework (e.g. YOLOX, Apache-2.0) on images we are allowed to use.
- **Screen Guard limits found while reviewing the code:**
  - It reacts after the image is shown (about 1 s), so it can't hide it before it is seen. Prevention happens earlier, through DNS blocking, forced safe search and the text layer.
  - It probably misses videos, because scans wait for accessibility events.
  - YouTube is not in the watched list.
  - FLAG_SECURE apps return black screenshots.
  - Planned fixes:
    - Scan every ~1.5 s while video plays.
    - Add YouTube.
    - Show a full cover with «ارجع» and «تمرين تنفس».
  - Idea: a «متصفح حصن الآمن» that classifies images before they render.
- **Not yet in code (design only):**
  - VPN/DNS filter and forced safe search
  - approvals backend
  - uninstall protection, app locks, night mode and the settings guard
  - notifications
  - family mode
  - fort season endpoint
  - the Flutter app screens

## Update 20: fixes from the external review (2026-12-09)
An outside review ran the server tests (33/33) and found real bugs. Each one was first reproduced as a failing test, then fixed. **The server suite is now 45 tests, all passing.**

### Bugs fixed (server)

| Review finding | Fix |
|---|---|
| Deleting the account, then using the old token, re-created the account | `deleted_accounts` keeps only a SHA-256 of the uid for 30 days, and `userFor` returns **410 account_deleted**. The app now also deletes the Firebase user (`AuthService.deleteAccount`). |
| Two moderators deciding at once gave 2 warnings and 2 bans | The case is claimed first with one `UPDATE … WHERE status='open'`. Warning count and ban level use `UPDATE … RETURNING`. Only the warning that reaches exactly 2 bans. |
| Concurrent joins could exceed a group's cap | Check-and-insert in **one SQL statement**. |
| A retried send stored the message twice; a live-delivery failure failed the send | `client_id` with `UNIQUE(user_id, client_id)`: a retry returns the stored message. Live delivery is best effort, and the message stays saved. |
| Unverified email could chat | Sending messages, creating and joining groups need a verified email or Google. Reading does not. |
| New KV words not picked up | The word-list cache expires after 5 minutes. |
| WebSocket stayed open after leaving | Sockets are tagged with the user. Leaving or deleting the account sends `evict`, and the Durable Object closes that user's sockets (code 4003). |
| 4-digit join codes | Codes are now `HSN-XXXX-XXXX` from 32 characters (about 10¹²), with 10 join attempts per user a day and 20 per device. |
| Open reports kept text with no maximum | Open cases older than 60 days are closed as `expired` and their text is removed. |
| No way to block a member | `POST /v1/blocks`: their messages disappear for me only. Added to the member sheet in the design. Admin bans already existed (`/admin/api/user/:id`). |

### Filter (server `classify.js` + Dart port)
- **No longer blocked:**
  - Self-talk and quoted speech: «حاسس إني غبي», «صاحبي وصفني إني غبي», «I feel stupid after relapsing».
  - App names without a contact request: «مسحت واتساب عشان أركز».
  - Everyday insults left the always-blocked word list and are judged by context.
- **Still blocked:**
  - «انت غبي», «شايفك غبي».
  - Contact requests such as «كلمني واتس» and «ضيفني على سناب».
- **Crisis detection widened:** «مش عايز أعيش», «مبقتش عايز أكمل حياتي», «نفسي أموت», «don't want to live». It still doesn't catch «مش عايز أكمل في الشغل».
- **Names** still refuse every insult and sexual word, because a name has no context.

### Screen Guard (Kotlin, not compiled here)
- **Max wait:** scrolling no longer delays the scan forever. Settle is 400 ms, the maximum wait 900 ms, and the minimum gap about 0.9 s.
- **Videos:** a timer scan every 1.5 s while a watched app is in front, only while the screen is on.
- **Watched apps:** YouTube, Facebook and Snapchat were added.
- **Real status sent to the app:**
  - `on`
  - `image_off` (model missing)
  - `limited` (FLAG_SECURE app)
  - `off`
  The Protection screen must show it.
- **Overlay:** now 4 s.
- **Still true:** blocking happens about 1 s after an image appears. Prevention before display is DNS, forced safe search and the text layer.

### Review points not taken as-is
- **"The spec file is missing from the zip":** it lives in the project (`claude/hisn-community-moderation-spec.md`), on purpose.
- **"The community should be optional":** it already is. Protection, the helper and blocklist sync work without an account.
- **"App-level encryption of messages":** D1 already encrypts at rest, and moderators must read reported text. Application encryption would only protect database exports. Left as an option, not done.
- **Device id can be spoofed:** true and inherent. It is one anti-abuse signal among weights and account checks. **Firebase App Check is still to do.**

### Open and important
- **Google Play and «منع الحذف» (strong mode):** the review says Play does not allow using the Accessibility API to stop an adult from uninstalling or disabling it, outside allowed cases. This must be checked against the current Play policy before building it. It may need to become a friction step (wait or approval reminder) that never actually blocks, or be limited to family mode.
- Next phases from the review:
  - Full Flutter/Android project and real phones (battery, speed, model accuracy).
  - Arabic dataset and a context classifier.
  - Specialist review of the helper texts.
  - Closed beta with 30–50 adults.

## Update 21: two editions, one codebase (2026-12-09)
Decided by Mahmoud. Hisn will ship as two Android editions:

| | **Hisn** — Google Play | **Hisn+** — GitHub Releases |
|---|---|---|
| Flavor / app id | `play` · `com.hisn.app` | `github` · `com.hisn.app.advanced` |
| Built as | signed AAB | signed APK + `SHA256SUMS` + release notes |
| Updates | Play Store | its own updater (download → SHA-256 check → Android's installer asks the user) |
| Extra | — | detailed Screen Guard settings (threshold, `safeFloor`), custom blocklists, early features |

**Architecture**
- One shared Flutter/Kotlin codebase with Android product flavors `play` and `github`, separate app ids and signing keys.
- Same Firebase auth, Cloudflare server, groups, moderation and recovery features.
- Edition-only code stays out of the other build: Dart advanced code in `lib/features/advanced/`, imported only from `lib/main_github.dart`; Android code in `src/github/`. The Play manifest removes `REQUEST_INSTALL_PACKAGES`.

**Safety and privacy (both editions)**
- Respect Android's security controls and the person's informed consent. No hidden permissions, deceptive overlays or unauthorized device control.
- **Neither edition blocks an adult from uninstalling Hisn or turning protection off.** GitHub distribution doesn't get around Android's own limits. A real lock exists only in family mode (child's phone, official device-management APIs, parent authorization).
- All core recovery, privacy and safety features are in both editions. The Play edition is a complete recovery app, not a weak version.
- Recovery data moves between editions only by an explicit, encrypted export/import (Android treats them as two apps).
- Firebase App Check is set up separately per edition (each is its own Firebase app; the server lists both ids).

**Distribution**
- GitHub Actions: server tests → Flutter analyze/test → Screen Guard JVM tests → release builds on a `v*` tag. The GitHub APK is published to a public releases-only repo; the source can stay private until the security and licence review is done (long term: open-source the privacy-critical core, e.g. Screen Guard).
- Signing keys and server secrets never go in the repo (CI secrets; secret names can't start with `GITHUB_`, so the GitHub edition's are `ADV_*`).
- Both editions need Android developer verification. The review says Google announced (19 Nov 2026) that verification expands worldwide from January 2027, including apps installed outside the store. **Not checked by Claude** (web search was unavailable): confirm on developer.android.com before the first release.

**Priority:** prepare the two-flavor setup now, but build the shared core first and test Screen Guard on real phones before adding edition-only features.

**In code now:** `android/app/build.gradle.kts` (flavors, signing from `key.properties` or CI env), `src/play/AndroidManifest.xml`, `src/github/AndroidManifest.xml`, `src/github/.../update/ApkInstaller.kt`, `flutter/lib/core/edition.dart`, `main_play.dart`, `main_github.dart`, `features/advanced/update_checker.dart`, `.github/workflows/build.yml`. Not built here (no Flutter/Android SDK in this environment).

## Update 22: fixes from the second review (2026-12-09)
The server suite is now **50 tests, all passing**. Migration `0002_review2.sql` was applied to a local D1 with wrangler, and the Worker bundles (`wrangler deploy --dry-run`).

### P0 (server)
| Review finding | Fix |
|---|---|
| A moderator decision could be applied only half-way (case closed, penalty failed) | The whole decision is **one `DB.batch`** (one transaction). The first statement claims the case and writes a random `decision_token`; every other statement only acts while the case holds that token. A failure rolls everything back, so the case stays open and the moderator can retry. Test: the ban step fails once → nothing changed → retry works. |
| Serious reports waited for the threshold | **Severity:** ONE report for `sexual`, `contact` (luring outside Hisn) or the new `threat` reason, from a verified account, puts the case at the top of the queue (`urgent`). It doesn't delete for everyone by itself. New moderator action `remove` (delete without a warning). |
| Tiny groups could never reach the threshold | Accounts needed = `min(3, n − 1)`; threshold = `min(10, max(that, ⌈n/3⌉))`. A group of 2 needs 1 report, 3 needs 2. If every other member reported, report weight doesn't matter. |
| Firebase account deletion depended on the phone | The **server** deletes the Firebase user (Identity Toolkit `accounts:delete`, service-account JWT; secrets `FIREBASE_SA_EMAIL`, `FIREBASE_SA_KEY`). Failures go to `firebase_deletions` and retry with backoff (5 min → 24 h) from a 30-minute cron. The tombstone stays until Firebase confirms; the uid is dropped as soon as it does. Only error codes are stored. |

### Daily counter → «يوم في التعافي»
- **Off by default** (Settings → Privacy → «احسبني في عدّاد يوم في التعافي»). Nothing is sent while it's off.
- The day is the **phone's local day**; the server accepts only UTC today ± 1 day.
- Once per user per day (primary key). `counted: false` removes today's row when the log changes; `/v1/stats/clean-day/stop` deletes all the person's rows when they turn it off. Rows are kept 3 days.

### Security
- **App Check** verified in the Worker (`X-Firebase-AppCheck`): JWKS, issuer and audience with the project number, app id in `APP_CHECK_APP_IDS`. `APP_CHECK = off | monitor | enforce`; start with monitor. Tests cover off, monitor, both editions, unknown app, other project, expired and forged tokens.
- **Moderator MFA:** a Cloudflare Access policy rule (authentication method = MFA, session ≤ 24 h). Documented in the README; it's a dashboard setting, not code.
- Logs keep error codes only, never message text (unchanged, checked again).
- **Still open:** encrypt the local recovery log on the phone (e.g. SQLCipher with a key in Android Keystore); test deletion from D1 backups/Time Travel (D1 Time Travel keeps point-in-time history — 30 days on the paid plan, 7 on free — so "deleted" data can be restored for that long; state it in the privacy policy); per-data-type retention table in the privacy audit doc.

### Scaling
Keep one D1. Splitting later would move `messages` (and `rooms`/`room_members`) per group shard. Queries that join messages with users and must change then: `listMessages`, `snapshotFor` (reports), `deleteMyData`. Not refactored now, by the reviewer's advice.

### Screen Guard: adaptive scanning (`AdaptiveScan.kt`)
- Same screen (dHash distance ≤ 4) and it was safe → no model run.
- Full screen first; the three bands only when the score is "unsure" (between `safeFloor` 0.12 and the threshold).
- Video timer 1.5 s → 3 s → 6 s on a still screen; back to 1.5 s on any scroll or new window.
- Heat (`currentThermalStatus`): MODERATE or battery saver → ×2; SEVERE → ×3 and full screen only.
- JVM unit tests in `android/adaptive-test/` — **not run here** (Maven is blocked in this environment).

### Strong Mode → «تأخير مش قفل»
Per Update 21 and the review: no uninstall blocking for adults in either edition.
- Design: «منع الحذف» removed from the strong settings and from the permissions list; the Protection card is now «مسح حصن — براحتك»; the Settings security row reads «الإعدادات القوية (تأخير مش قفل)» in all 10 languages. Turning a strong setting off still needs the group's approval or a wait inside Hisn — friction only; the person can always uninstall or turn protection off in Android settings.
- Report reasons in the design: «طلب تواصل برّه حصن» and «تهديد» added; an urgent report shows «بلاغك راح للمشرفين على طول».

### Biggest remaining step
A real Flutter/Android app on real phones (the reviewer's top point). `android/SETUP.md` now starts with `flutter create` and the copy steps, and test items 10–12 cover battery, heat and small images in feeds.
