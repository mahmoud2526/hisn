# Hisn — privacy audit and data map

Date: 2026-10-20, updated 2026-10-22 (Update 19: no global chat; encouragement wall and daily counter) and 2026-12-09 (Updates 21–22: two editions, counter off by default, server-side Firebase deletion, App Check). Scope: hisn-ai code (server, Flutter clients, Android Screen Guard) and the in-app privacy text in the design.

**This is a code and design review, not proof.** Nothing has been tested on a real phone yet. Every claim below needs the network test in `android/SETUP.md` before it is published.

## Data map (matches the code as written)

| Data | Where it goes | Evidence in code |
|---|---|---|
| **Screen images** (Screen Guard) | On the phone only. The screenshot is downscaled, run through the TFLite model and recycled at once. | `ScreenGuardService.kt`: no network code; `soft?.recycle()` and `hw.close()` |
| **On-screen text** (watched apps only) | Read in memory to look for "sensitive" labels. Not stored, not sent. | `textSignal()` |
| **Block events** | Package, layer, score and time, sent to Flutter only. Must stay local. | `ScreenGuardBridge.emitBlock` |
| **Helper chat** | **On the phone only, offline.** Scripted replies plus local knowledge and crisis rules. No model, no download, no request. Kept in memory and cleared when the chat closes. `/v1/helper` returns 410. | `scripted_helper.dart` |
| **Message checks before sending** | Word filter plus two separate on-device checks (abuse, sexual). A blocked message (clear or unclear) is **never sent**, gives no warning, and is not logged. | `text_classifier.dart`, `group_chat_client.dart` |
| **Group messages** | **There is no global chat.** Messages that pass go to the Hisn server (D1), so members of the same fort or private group can read them. The server re-checks with the same rules. The latest 100 are shown, and messages are deleted after 30 days. | `community.js`, `classify.js` |
| **Encouragement wall** | Asking sends only "I need encouragement" (internal id, kept 1 day). Sending sends only a preset id. **The sender is not stored at all.** The receiver sees "someone from Hisn" and the preset text. Received items are deleted after 7 days. | `cheer.js` (`cheers` has no sender column; a test checks this) |
| **Daily counter «يوم في التعافي»** | **Off by default.** Only if the person turns on «احسبني في العدّاد» (Settings → Privacy), the app sends "today is a day in recovery" for the phone's local date: user id + date, no details. Changing today's log removes it; turning the switch off deletes all the person's rows. Kept 3 days. The day log itself never leaves the phone. | `cheer.js` `countCleanDay`, `stopCounting` |
| **Reports** | Target id, reason, reporter internal id and device id (for anti-abuse counts). Only members of the group can report. Moderators never see who reported, any email or any device id. Deleted 90 days after the decision. | `reports.js`, `admin.js` |
| **Moderator view** | The reported text with 2 messages before and after, the nickname, warnings count and past removals. No email, uid, device, streak, day log, protection data or encouragement data. | `admin.js` `caseDetail` |
| **Nickname** | Checked on the phone (rules), then on the server (rules + UNIQUE in D1). Visible only inside your group. | `names.js`, `community.js` |
| **Account** | Firebase Auth (Google or email). The email is never shown to others. On deletion the server deletes the Firebase account too and keeps only the uid (in `firebase_deletions`) until Firebase confirms. | `auth_service.dart`, `firebaseAdmin.js` |
| **App Check token** | An integrity token from Play Integrity (Play edition) or the GitHub edition's provider, checked by the Worker. Not stored. | `appCheck.js`, `hisn_api.dart` |
| **GitHub edition updater** | Asks api.github.com for the latest release and downloads the APK and SHA256SUMS. No Hisn data is sent. | `update_checker.dart` |
| **Blocklist sync** | Sends only `{since: version}`. | `blocklist_sync.dart`, `blocklist.js` |
| **Family DNS layer** | Domain names go to a third-party DNS resolver. Disclosed in the app. | design (Protection) |
| **Day log, slip answers, risky time, report, widget** | On the phone only. Cloud backup is blocked through `data_extraction_rules.xml` and `backup_rules.xml`. | `android/.../res/xml` |
| **Device id** | A random 24-character id, not tied to the hardware. Used for rate limits (D1 `rate_counters`, 48 hours) and for counting distinct devices behind reports. Removed from reports when the reporter deletes their account. | `hisn_api.dart` |

## Fixed so far

1. **No AI model or service anywhere (Update 18).** The helper is scripted and works offline. Message checks are on-device rules. The server re-checks with the same rules.
2. **No global chat (Update 19).** This removes the riskiest data flow: strangers' messages. Moderation now covers group chats only.
3. **Server error logs carry only the error code and status.** Upstream response bodies and user text are not logged. A test checks this.
4. **`/v1/delete-my-data`** deletes:
   - messages
   - name
   - warnings
   - appeals
   - encouragement data
   - counter rows
   - group membership
   - the user row
   It also removes the user's text from other people's case snapshots. Reports the user filed stay counted without the reporter. A test checks this.
5. **Android backup.** `allowBackup=false`, data-extraction rules and full-backup rules. Sensitive local data does not go to Google Drive.
6. **In-app privacy text** (Settings, Privacy screen, Onboarding terms, helper guide) matches this map. It covers:
   - the scripted helper
   - no global chat
   - the encouragement wall with no sender
   - the counter toggle
7. **Privacy screen «خصوصيتك وبياناتك»:**
   - It lists what stays on the phone, what leaves it and what the group sees.
   - It explains every permission.
   - It offers see / download / delete actions.
   - It has a "Check it yourself" box.

## Still open (decisions and work)

- **D1 Time Travel.** Deleted rows can still be restored for up to 30 days (paid plan; 7 on free). Check before launch and state it in the privacy policy; test that restores are never used to bring back deleted accounts.
- ~~Counter default~~ — **decided (Update 22): off by default.**
- **Local recovery log encryption.** Encrypt the day log, slip answers and risky-time data on the phone (e.g. SQLCipher, key in Android Keystore).
- **Classifier accuracy.** Measure false positives on real Egyptian, Gulf and Arabizi text before launch. Normal recovery talk must stay allowed (see `test/classify.test.js`).
- **Bans and new accounts.** A banned person can make a new account. Accepted for now.
- **Fort season ranking (Update 17).** Needs a server endpoint that ranks forts by average clean days per member. It must use only counts, never app names or slip details.
- **Family DNS.** It is a third party that sees domain names. Choose: keep it with disclosure (as now), make it opt-in, or drop it.
- **App Check.** Verified in the Worker (Update 22); starts in `monitor`. Register both editions as Firebase apps.
- **Screen Guard model licence.** GantMan nsfw_model: check the licence of the weights and any third-party material before shipping. Don't use NudeNet in closed-source builds until the Ultralytics (AGPL) question is settled.
- **Play policy.** A prominent disclosure screen is required before the Accessibility settings open. A Play Console declaration is required for the Accessibility API and the VPN service.
- **Independent review.** Get a security review and publish a summary in the "Check it yourself" box.
- **Privacy policy.** Write it only after the network test, using this data map.
