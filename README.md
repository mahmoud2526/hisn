# حصن (Hisn)

## تبني التطبيق من غير ما تسطّب حاجة (GitHub Actions)
1. ارفع الفولدر ده كله على repository **خاص (Private)** على GitHub.
2. تاب **Actions** هيشغّل `debug-apk` لوحده (5–10 دقايق).
3. افتح آخر run ← **Artifacts** ← `hisn-debug-apk` ← فكّه ← ابعت الـ APK للموبايل وسطّبه.
4. أي تعديل ترفعه بيطلّع APK جديد. لو البناء فشل: افتح الـ run الأحمر وانسخ الخطأ.

بالـ Flutter على جهازك بدل كده: `flutter create --org com.hisn --project-name hisn --platforms android .` جوه الفولدر (مش بيكتب فوق ملفاتنا)، وبعدين `flutter run --flavor play`.

## Hisn — helper, Screen Guard, community and moderation

Two editions from one codebase (Update 21): **Hisn** on Google Play (`--flavor play`) and **Hisn+** on GitHub Releases (`--flavor github`). Same server, accounts and groups. See `android/SETUP.md`.

Spec for the community, reports and moderation: project doc `claude/hisn-community-moderation-spec.md`.

| Part | Where it runs | Folder |
|---|---|---|
| 1. Helper | **On the phone, offline**: scripted replies that branch (urge, slip, encouragement, plan, feelings, app questions, crisis first). No AI model, nothing sent. | `lib/ai/helper/` |
| 2. Screen Guard (explicit images on screen) | 100% on the phone, TFLite | `android/.../screenguard/`, `lib/ai/screen_guard/`, `tools/convert_model.py` |
| 3. Message and name checks | **On the phone, offline**: word filter + two separate checks (abuse, sexual). Clear or unclear → not sent, the user edits. Never a warning. The server checks again with the same rules. | `lib/ai/moderation/`, `server/src/classify.js`, `server/src/moderate.js` |
| 4. Groups, reports, encouragement wall | Server: Cloudflare Worker + D1 + Durable Objects. Firebase ID token on every call. **No global chat** (Update 19): group chat only (forts up to 30, private groups), plus ready-made encouragement and a daily counter. | `server/src/community.js`, `reports.js`, `cheer.js`, `room.js` |
| 5. Moderation panel | `/admin` behind Cloudflare Access + roles (admin, moderator) | `server/src/admin.js`, `adminPage.js` |

## Server
```bash
cd server
npm install
npm test                                        # 50 tests: rules, auth, reports, moderation, races, deletion, App Check (no network)
npx wrangler d1 migrations apply hisn --remote   # 0001 + 0002 (Update 22)
npx wrangler login
npx wrangler d1 create hisn                     # paste the id into wrangler.toml
npx wrangler d1 migrations apply hisn --remote
npx wrangler kv namespace create WORDS          # and BLOCKLIST; paste the ids (rate limits are in D1)
# wrangler.toml: FIREBASE_PROJECT_ID, ACCESS_TEAM_DOMAIN, ACCESS_AUD, ADMIN_EMAILS
npx wrangler deploy
```
Cloudflare Zero Trust → Access → add an application for `<worker host>/admin*`, allow only the admin and moderator emails, and copy its AUD tag into `ACCESS_AUD`. The Worker checks the Access token too.
**MFA for moderators (Update 22):** in the Access policy add a *Require* rule "Authentication method → mfa" (or sign in through an identity provider that enforces 2-step, e.g. Google with 2-Step Verification), and set the session duration to 24 h or less.

Word lists (moderators extend them without an app release), one entry per line:
`npx wrangler kv key put --binding=WORDS abuse_hard --path=lists/abuse_hard.txt` (also `abuse_soft`, `abuse_directed`, `sexual_hard`, `sexual_soft`, `wordlist`).
Never add words people use about the habit itself ("porn", "relapse"); `test/classify.test.js` has a list of normal recovery talk that must stay allowed.

Rules in code:
- Report threshold: a third of the group, at least 3 and at most `REPORT_THRESHOLD` (10), but never more than the other members: a group of 2 needs 1 report, a group of 3 needs 2. The message is then deleted for everyone. It disappears for each reporter right away.
- Urgent: ONE report for sexual content, contact (luring outside Hisn) or a threat, from a verified account, puts the case at the top of the queue. The moderator can remove it with or without a warning.
- A moderator decision and its penalty are one D1 batch: all of it happens, or none of it.
- "Delete my account": the server deletes the data AND the Firebase sign-in account (service account secrets `FIREBASE_SA_EMAIL`, `FIREBASE_SA_KEY`), retrying every 30 minutes until Firebase confirms.
- App Check: `APP_CHECK = off | monitor | enforce`, `FIREBASE_PROJECT_NUMBER`, `APP_CHECK_APP_IDS` (both editions).
- Only moderators give warnings. The 2nd warning is a chat ban: 7 days, then 14, 30 and 90. A banned user can read but can't send.
- Retention runs daily from the cron trigger (`retention.js`).

## Flutter
The app is at the repo root (`lib/`, `pubspec.yaml`). First screens: `lib/app/hisn_app.dart` (days, helper, Screen Guard status). Next: Firebase, groups, encouragement. pubspec: `http`, `web_socket_channel`, `firebase_auth`, `google_sign_in`. Files: `community/group_chat_client.dart`, `community/cheer_client.dart`.
```dart
final auth = AuthService();
final api = HisnApi(baseUrl: 'https://hisn-ai.<you>.workers.dev', deviceId: savedId, idToken: auth.idToken);
final lists = ClassifierLists(listsFromBlocklistSync);
final chat = GroupChatClient(api, LocalFilter(wordsFromServer), CombinedClassifier(lists));
final r = await chat.send(myGroupId, text);             // groups only: there is no global chat
if (r.status != SendStatus.sent) showNotice(r.noticeAr);

final cheer = CheerClient(api);                        // encouragement wall: ready-made messages only
await cheer.askForCheer();                             // "I need encouragement" for 6 hours
await cheer.send('strong');                            // reaches whoever asked and got the least
final today = await cheer.todayClean();                // "2,340 had a clean day today"

final helper = ScriptedHelper(religious: style == 'religious', streakDays: 23);
var turn = helper.start();            // text + quick-reply chips
turn = helper.onText('عندي رغبة قوية'); // or helper.onChip(chip.id); chip.action opens a screen
await ScreenGuard.configure(watchedPackages: ScreenGuard.defaultWatched, threshold: 0.6);
```

## Android
See `android/SETUP.md`.

## Not verified here
- The server is unit-tested with Node, using real SQL through a SQLite stand-in for D1 and real RS256 tokens. The migration was applied to a local D1 with wrangler. The Worker has not been deployed, and the Durable Object live rooms have not been run.
- The Dart and Kotlin code could not be compiled here (no Flutter/Android SDK). Build it in Android Studio and fix anything the compiler flags. `text_classifier.dart` mirrors `server/src/classify.js`, which is the tested version.
- Before launch:
  - Add Firebase App Check.
  - Grow the word lists with moderators.
  - Measure false positives on real Egyptian and Gulf messages, Arabizi and misspellings.
  - Run the abuse and deletion tests in the spec.
