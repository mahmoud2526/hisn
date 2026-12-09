# حصن (Hisn) — Decisions update 2

Continues claude/safegate-decisions.md. Where the two differ, this file wins (e.g. the fixed "5 approvers" is now optional partners).

## Updates (2026-10-18, later the same day)

### Partners replace the fixed "five" (now optional)
- Accountability partners are **optional, 0–10**. Sources: contacts (invite via WhatsApp link) or **members of the global community** (tap a member → «ادعُه يبقى شريكك» → becomes a partner after accepting). Community partners talk in «مجموعتي» only: still no phone numbers/links/private DM.
- The user picks **required approvals (1..number of active partners)**. Adding a partner or raising the count is instant; removing a partner or lowering the count is a protected change that needs the current partners' approval.
- **No partners** → any loosening uses the 72-hour time-lock only, which nobody can shorten.
- Wording across screens changed from «الخمسة» to «شركاؤك»; Settings tighten/approver texts updated in all 10 languages.

### Profile & avatar
- Avatar builder (Profile screen): gender (ولد/بنت, filters options), 8 skins, hair styles + 8 colors + custom color picker, eyebrows (none/thin/natural/thick/arched, follow hair color), outfits (tshirt/hoodie/shirt/jacket; thobe removed) + 12 colors + custom picker, glasses/beard, head covers (cap, kufi, shemagh, headphones), 6 backgrounds.
- Avatar is a vector config (~200 bytes JSON), not an image — shown in Home, Settings, chat bubbles, approvals.

### Family mode
- Settings → family section → Parent dashboard + Child phone screens. For a child only **dad and mom** approve (no partners); one parent is enough for app-time requests, both for disabling protection or removing an app.
- Child requests an app from a searchable list of the apps locked on their phone (read via launcher-intent queries, not QUERY_ALL_PACKAGES). Global chat unavailable under 18. Transparency banner on the child phone; parents never see messages or screenshots.

### Home daily message
- «رسالة اليوم» now draws from the full library: 53 verses (30 original + 23 added on repentance, chastity/zina, paradise, hellfire/accountability), 10 hadith, 34 motivational lines, with topic chips. Each verse shows Arabic text + reference + «الشرح» simple explanation. The 23 added verses were also appended to the library doc and must be matched against a verified mushaf source before release.

### AI — code written (hisn-ai.zip)
- **Server:** Cloudflare Worker (free tier) — `/v1/helper` (Claude API, crisis flag, daily cap 30/device, scripted fallback in app) and `/v1/moderate` (phone-side normalizing filter re-run on server → Claude classifier → allow/review/block/support). 13 Node unit tests pass. Workers chosen because Firebase Functions need the paid Blaze plan for outbound API calls.
- **Flutter:** `lib/ai/` — HisnApi, HelperClient + ScriptedHelper, LocalFilter (Arabic normalization, spacing/tatweel/leet evasion) + ModerationClient, ScreenGuard channel.
- **Android:** Kotlin ScreenGuardService (text layer + Android 11+ screenshot → TFLite on-device, overlay via TYPE_ACCESSIBILITY_OVERLAY), NsfwClassifier (MobileNetV2 224, GantMan/nsfw_model layout, full screen + 3 bands), bridge, XML; `tools/convert_model.py` converts the open-source Keras model to float16 TFLite. Dart/Kotlin not compiled in the sandbox — build in Android Studio.
- No training of our own NSFW model (legal/ethical); use a pretrained open model and tune the threshold.
- Prototype chat helper calls Claude live (artifact sample capability) with scripted fallback.

## Update 3 — social, groups, protection rules (2026-10-18)

### Protection rules (who can loosen what)
- **Normal apps** the user locked (Facebook, Instagram, YouTube, games…): lock/unlock freely, no approval. Night mode (social apps at night) is also free to change.
- **Website filter, family DNS, Screen Guard, VPN/DNS-changer apps:** loosening needs partners' approval (or the 72-hour time-lock when there are no partners).
- **Forever blocked, no way to open even with approval:** 18+ apps, stranger video chat, dating/hookup, random live streaming with strangers, 18+ AI companions.
- **Uninstall protection (strong mode) is optional:** turning it on is instant; once on, turning it off needs partners' approval / time-lock.

### Gender separation
- Partners, friends, groups and the community room are same-gender only (men with men, women with women). Gender comes from the profile; community shows «مجتمع الشباب» or «مجتمع البنات».

### Community message menu
- ⋮ next to each name: add friend · add as partner · report.

### Groups (Chat → المجموعات)
- Groups worldwide, each with name, language, icon + color, members (max 30), average streak. Filter by language. One group at a time.
- Anyone can create a group, but the creator gets **no admin powers** (no kick, no deleting messages); moderation is by Hisn + reports. Group names must be unique.
- **7-day cooldown** after leaving before joining or creating another group.
- **Weekly challenge leaderboard:** points = members' clean days this week; top groups shown with their icons; your group's rank also shown on Home.

### Friends (Chat → الأصدقاء)
- Friend requests (from the community menu), accept/decline, text-only 1:1 chat with the same moderation (no numbers, links or outside-contact requests). Friends see each other's streak only.
- Home has «إنت وأصحابك»: a streak race with your friends plus an «شجّع» button.

### Home & notifications
- Home nudges «زوّد أمانك: انضم لمجموعة» when you are not in a group.
- Settings has a «إشعارات المجموعات والأصدقاء» section (10 languages): group messages, replies/mentions, weekly group rank, friend encouragement, friend requests/invites, join-a-group suggestion. Notifications never reveal activity.

### Avatar
- Added: face shape (round/oval/square), eyes (4 styles), mouth (4), facial hair (beard/mustache/goatee — boys only), glasses (round/square/sun), accessories (shoulder bag, backpack, necklace, scarf, earrings — earrings girls only), more hair (spiky, afro for boys; wavy, ponytail, braid, afro for girls). Display names must be unique (suggests an alternative).

## Update 4 — groups are the approvers; strong settings (2026-10-18)
Supersedes the partners/friends parts of update 3.
- **Chat has 3 tabs:** المساعد · المجموعات · المجتمع. The «شركائي» and «الأصدقاء» tabs and 1:1 friend chat were removed.
- **3 ways to use Hisn:**
  1. **Solo:** loosening any strong setting = 72-hour time-lock only.
  2. **Random clan:** auto-matched, same gender and language, up to 12 members; the clan handles approvals (3 approvals).
  3. **Private group:** create one and share its code with people you know, or join by code; up to 30 members; members handle approvals (2 approvals).
  A group with only you falls back to the 72-hour time-lock. One group at a time, a 7-day cooldown after leaving, no admin powers, a weekly points leaderboard with icons, and group chat with the same moderation rules.
- **Community ⋮ menu:** invite to my private group, or report. Clans are random, so there are no invites to clans.
- **Strong settings (Settings):** each item can be made «strong»: VPN lock + website filter, Screen Guard, uninstall protection, app locks & changes, night mode, 72-hour time-lock. Turning strong ON is instant; turning it OFF needs the group's approval (or 72h if solo). The 5 forever-blocked categories (18+, dating, stranger video chat, stranger live streams, adult AI companions) never open. Protection reads these flags (e.g. app locks become approval-only when «strong»).
- **Approvals:** reads the group summary; voters = your group's members; solo = time-lock only.
- **Home:** «إنت وكلانك/جروبك» streak race with encourage buttons, the weekly rank card, and a «ادخل كلان أو جروب» nudge when solo.
- **App picker from the phone:** Protection (you), the parent dashboard (lock an app on the child's phone; removing a lock needs both parents) and the child page («اقفل تطبيق بنفسك», instant; unlocking needs a parent) all pick from the phone's installed launcher apps with search.
- **AI helper:** taught habit-change and calming techniques (urge surfing, 10-minute rule, 4-7-8 / box breathing, 5-4-3-2-1 grounding, HALT, if-then plans, environment design, replacement list, chain analysis after a slip) plus a full app guide. The same knowledge was added to `server/src/prompts.js`. In the prototype it falls back to rich scripted replies within 2.5 s when the live model is unavailable, and shows a note saying so.

## Update 5 — "clan" is now called «حصن» (2026-10-18)
- Everywhere in the app, a clan is called **حصن** (plural حصون); in the other languages it is "Hisn". The groups option is now «انضم لحصن».
- «اعرض الحصون» shows 10 forts at a time, each with «انضم» (full ones show «مكتمل»). The list puts open ones and your language first. «ابحث مرة أخرى» shows the next 10, and there is a name search with a «بحث» button.
- **Join by code:** one «انضم بكود» box works for forts and private groups. Every fort and group has a code (HSN-xxxx), shown in its header to share with people you know.
- **Group icon color:** when creating a group, a custom color picker sits alongside the 6 preset colors.
- **Home «رسالة اليوم»:** the «الكل» chip was renamed «منوّعة».
- A "confirm" box appears before making any setting strong (Settings + Protection). It names your group, or says the 72-hour wait if you are solo.

## Update 6 — solo = 10-minute wait (2026-10-19)
- **Solo users** wait **10 minutes** (not 72 hours) before loosening any strong setting. Groups still approve; 72h is only the fallback when a group doesn't respond.
- **The wait screen** has a live 10:00 countdown, tips that rotate every 20 seconds (urge surfing, leave the room, 4-7-8 breathing, cold water, HALT, play the tape forward, message someone, move your body, remember why you started, cancel if not needed) and a «نصيحة تانية» button.
- **Istighfar:** when the message style is «ديني», the wait screen also shows «أستغفر الله العظيم وأتوب إليه» with a tap counter (target 100).
- **After 10 minutes the app asks again:** «لسه عايز توقف…؟». Choosing «لا، خلّي الحماية شغالة» shows praise; choosing «أيوه، كمّل» applies the change temporarily.
- **Updated texts:** Settings in 10 languages (strong settings, confirm box, tighten text), Protection, Chat, Approvals, the helper knowledge, and the server APP_GUIDE.
- **Groups tab:** cooldown and validation messages now appear inside the card the user clicked (fort, private group, code), each with a «تجربة: عدّى أسبوع» shortcut. Verified with the real Design runtime in headless Chromium: show forts, search, create group and join by code all work.
- **Daily message:** the category chips were removed. «تحفيزي» style shows motivational lines only. «ديني» style alternates a verse or hadith with a motivational line.
- **Hair:**
  - Rebuilt «جانبي» (a real side part), «كيرلي» (fuller curls) and «طويل» (straight locks over the shoulders).
  - Added for boys: لحد الكتف (medium), مرفوع لفوق (quiff), فرق في النص (curtain).
  - Added for girls: بوب, طويل كيرلي.

## Update 7 — locked by default, real unlock flow, lock notifications (2026-10-19)
- **Default is fully locked:** VPN/website filter, Screen Guard, uninstall protection, app locks, night mode and time-lock are all ON (storage key `hisn-strong-v2`, replacing the old v1 so earlier test data doesn't leave things open).
- **Turning off is always temporary**, and the full flow now changes real state:
  1. In Settings, switching a setting off opens «محتاج موافقة» → «اطلب الموافقة», which hands the request (key + name) to Approvals.
  2. Approvals shows «إيقاف «X» مؤقتًا» with a duration of 15, 30 or 60 minutes.
  3. With a group, the request completes after the required approvals. Solo, it completes after the 10-minute wait and «أيوه، كمّل».
  4. When it completes, an unlock entry `{key: until}` is written; Settings shows «متوقف مؤقتًا · يرجع يتقفل HH:MM» and Protection shows «متوقف لحد…».
  5. When the time is up, any open screen re-locks it automatically.
- **Re-lock early:** tapping the switch of a paused setting locks it again instantly.
- **Lock notifications:** a push-style banner («حصن · الآن») appears on Home, Settings, Protection and Approvals for:
  - a setting locked, an app locked, or uninstall protection turned on
  - a request sent or the 10-minute wait started
  - choosing to keep protection
  - a temporary unlock with its re-lock time
  - an automatic re-lock («رجع اتقفل تاني»)
  Settings has a «إشعارات القفل والفتح» switch (10 languages).
- **Verified end-to-end** in headless Chromium with the real Design runtime.

## Update 8: onboarding, commitment, emergency door, site exceptions, settings layout

- **First run**: terms and guidelines (agreement required), then a survey: name, gender, message style, filter level (basic / strong / max, recommended), protection type (solo / fort / private group), and commitment length of 15, 30, 60 or 90 days. Running setup again can only tighten: strong layers already on stay on, and a longer active commitment is kept.
- **Commitment**: no protection can be paused during the commitment. The only way out is the **emergency door**, a 10-minute wait with dhikr and tips. There is no group vote, but the group is notified. The commitment shows on Main (days left and %) and in Settings → Protection & commitment.
- **Site exceptions**: Protection → "+ اطلب استثناء". This opens one domain only and the rest of the filter keeps running.
  - Adding an exception needs group approval, or a 10-minute wait when solo or in a commitment (through the emergency door).
  - Removing one is instant.
  - Domains in the forever-blocked categories are refused.
- **Settings** is now collapsible sections with arrows:
  - Protection & commitment
  - Notifications
  - Hard times
  - Message style
  - Language
  - Privacy (show days to group, discreet notifications, fingerprint, data copy)
  - Family mode
  - Advanced (site exceptions, permissions, terms, setup again)
- **Competitors**:
  - BlockerX, Canopy and Covenant Eyes cover parts of this (blocking, uninstall lock, VPN-app blocking, a single accountability partner).
  - None combines group approvers, commitment with an emergency door, Arabic-first and faith-optional content.
  - On Android only one VPN runs at a time. That is why the strong mode blocks VPN apps and the VPN settings screen.

## Update 9: stats on Main, forts up to 30
- Daily check-in has 4 answers, each with a color: easy (green), medium (yellow), hard (red), slip (black). Days with no check-in are white.
- The «إحصائياتك» card sits under the counter and has two views:
  - **30 days:** a calendar of colored dots with the day number in each.
  - **All time:** a scatter chart. Each color is a row on the left (green at the top, black at the bottom), days run along the bottom, and unlogged days are left out. The share of each color shows at the top right. Tapping a dot shows that day.
- Forts now hold up to **30 members**, the same as private groups. Fort approvals stay at 3.

## Update 10: display names
- **Approach**: a mix of Reddit-style random names and the user's own name.
  - «اقترح اسم» gives a random nickname such as صقر_العزم_27 (masculine words for men, feminine for women). It is pre-approved.
  - The user can also type their own name.
  - Nicknames are encouraged for privacy.
- **Rules**:
  - 8 to 20 characters: letters, digits, `_`, `.` and spaces only.
  - No phone numbers, contact apps or handles.
  - Nothing that imitates Hisn or its staff (حصن, admin, مشرف…).
  - No bad words (Arabic, dialect, Arabizi, English, leetspeak).
  - The name must not already be taken.
- **AI review**: every typed name that passes the local rules is checked by the classifier, at sign-up and on rename (`POST /v1/name-check`). If the classifier is down, the name is allowed and queued for a human.
- **Report name**: the ⋮ menu in the community has a «إبلاغ عن الاسم» option. The name is checked at once; if it breaks the rules it is swapped for a temporary «عضو_مؤقت_####» and the owner is asked to choose a new name. The reporter stays anonymous.

## Update 11: no waiting between groups
- The 7-day wait after leaving a group has been removed. Users can join, leave and switch forts or private groups whenever they like. Leaving makes you solo, so any loosening goes back to the 10-minute wait.

## Update 12: upgrades
- **Risky time (Main)**:
  - The app finds the weekday with the highest share of hard and slip days over the last 12 weeks, combined with the start of the user's hardest-time window and the slip-analysis answers.
  - An alert goes out 1 hour before.
  - Auto-boost (on by default) lasts until 3 AM: grayscale screen, apps that lead to content locked, and any loosening waits 20 minutes instead of 10. This also applies in Approvals and shows in Protection.
- **Milestones**:
  - 7, 30, 90 and 365 days unlock bronze, silver and gold avatar frames and a Hisn shield.
  - Frames are chosen in Profile and shown around the avatar.
  - Earned frames are based on the longest streak; the next target is based on the current streak.
- **Slip analysis**:
  - After a slip is logged, the app asks 3 questions: what happened an hour before, where you were, how you felt.
  - It then gives a 3-step plan for tomorrow.
  - Answers stay on the phone and feed the risky-time insight.
- **Weekly report** (new Report screen):
  - This week vs last week: dots and per-color bars.
  - Insights: hardest day, easy days, logging, what comes before slips.
  - Next milestone.
  - "Send summary to group" shares numbers only.
- **Home-screen widget** (new Widget board plus Android code):
  - A small widget (days and today's dot) and a wide one (last week plus one-tap logging).
  - The widget text never names the app.
- **Blocklist sync**:
  - Protection shows the version, the count and today's additions, with "update now".
  - Server: `POST /v1/blocklist {since}` returns only the changes (KV deltas), or a snapshot URL if the phone is too far behind. The list stays on the phone.
  - Flutter: `blocklist_sync.dart`, run every 6 hours.
- **Language**: Settings now saves the language (`hisn-lang-v1`). The commitment line on Main is translated into all 10 languages.
- **Dark mode**: Settings → Appearance offers light, dark or auto (`hisn-theme-v1`, default light). One dark palette is applied to all screens.

## Update 13: hijab, unique names, accounts
- **Hijab redrawn**: it now covers the head, wraps under the chin and drapes over the shoulders, with a darker under-scarf band, folds and a pin. It has its own color (10 swatches plus a custom color in Profile), default navy.
- **Unique names**:
  - A suggested or typed name must not already exist. Random suggestions use numbers from 10 to 999 and skip taken names.
  - The name is claimed when onboarding finishes or when it is saved in Profile.
  - Server endpoints:
    - `/v1/name-check` now returns `taken`.
    - `/v1/name-claim {name, previous}` reserves a name and frees the old one.
    - `/v1/name-suggest {gender}` returns a random free name.
  - Names are stored in a KV `NAMES` binding. A Durable Object or D1 with a UNIQUE index is recommended for strict uniqueness at scale.
- **Account step in onboarding** (step 2 of 7):
  - "Continue with Google", or email + password (8+ characters with letters and digits, strength meter, confirmation), then a 6-digit email code with a 30-second resend.
  - "I have an account" signs in.
  - "Not now" keeps data on the phone only; community and groups need an account.
  - Settings → Privacy shows the account status.
  - The email is never shown to others.
  - Flutter: `lib/auth/auth_service.dart` (Firebase Auth + Google Sign-In).

## Update 14: habit-harm facts, Islamic-only religious style
- **Facts about the habit's harms**:
  - 10 calm, non-exaggerated facts were added to the daily message, one after every 3 motivational lines and labelled «معلومة عن العادة».
  - 8 short Egyptian versions («معلومة: …») were added to the 10-minute wait tips.
  - Topics: endless novelty and dopamine, habituation, sleep loss weakening self-control, the guilt–escape cycle, unrealistic expectations, lost time and focus, relationship difficulties for some men (research ongoing), isolation, and hope that the brain is plastic.
  - The helper was taught the same, with "no fear-mongering, no invented numbers".
- **Religious style is Islamic only**:
  - Labelled «ديني (إسلامي)» in onboarding and Settings, in all 10 languages.
  - Content is Quran, hadith and dhikr.
  - Nothing religious appears unless this style is chosen.

## Update 15: privacy audit, privacy screen, verse fixes
- See `claude/hisn-privacy-audit.md` for the data map, the fixes and the open items.
- Verse explanations:
  - Al-Ankabut 45 reworded: «الصلاة تنهى عن الفحشاء والمنكر، وكلما أقامها المسلم بحق كان ذلك عونًا له على تركهما».
  - At-Talaq 2–3 now says which part comes from which verse.
- The content PDF and Word file were rebuilt with more spacing around verses. The wait-screen note no longer says "0 remaining"; all 20 wait-screen verses are already in part 1.

## Update 16: uninstall protection waits 1 hour
- Turning off uninstall protection when solo, or through the emergency door, now waits **1 hour** (timer 60:00, with the same dhikr and tips). Every other layer keeps the 10-minute wait, or 20 minutes during the risky-time boost.
- Group approval for uninstall protection is unchanged.
- The Settings explanation, the Privacy screen and the helper's guide were updated.

## Update 17: on-device AI, backfill, 100-message room, fort logos and season shields
- **The helper runs on the phone (no AI service anywhere):**
  - Model: Gemma 3 1B instruction-tuned, int4, through MediaPipe LLM Inference (~555 MB, downloaded once on Wi-Fi with resume and a sha256 check).
  - Needs an arm64 phone with at least 4 GB RAM. Other phones get the scripted helper (local knowledge + rules).
  - Crisis detection runs first, by rules, before the model. The model's reply passes the local word filter before it is shown.
  - Alternatives if the licence or quality does not fit: Qwen 2.5 1.5B or Llama 3.2 1B.
  - Chat shows «المساعد شغال على موبايلك» and a download card. `/v1/helper` returns 410; helper.js, anthropic.js and prompts.js were deleted.
- **Names and global-chat messages are checked by the same local model:**
  - It labels insult, sexual, contact, hate, spam and self-harm.
  - The server keeps only the word filter, name registry and rate limits. A verdict from the phone can only make the server's decision stricter.
- **Backfill:** tapping a white (unlogged) past day on Home shows «اليوم ده متسجلش. كان عامل إزاي؟» with the 4 choices. Today is still logged from «كيف كان يومك؟».
- **Global room shows only the latest 100 messages,** and says so in the room note.
- **Fort logos (crests):**
  - Every fort and private group has a logo: its icon on a shield in its color.
  - 6 new icons were added (lantern, palm, compass, key, wave, gem; 14 in total). A private group picks its logo when it is created.
  - The shield's ring shows the fort's tier this season.
- **Monthly fort season and shields:**
  - Ranking by average clean days per member, so small forts can compete with full ones. Slips don't subtract; the day just doesn't count.
  - At the end of each month, the top 100 forts each win a shield of their tier: #1 champion (crown on the logo for the next month), #2–10 gold, #11–50 silver, #51–100 bronze.
  - Shields stay in the fort's cabinet permanently. The cabinet is shown on the fort card.
  - In Chat → Groups:
    - A «ترتيب الحصون · موسم <الشهر>» card shows your fort's rank and tier, the points needed for the next tier, and a top-3 podium.
    - «أفضل 100 حصن» opens a list split by tier.
    - The fort browser shows a tier pill on ranked forts.
  - Private groups are not in the global ranking; they keep the weekly challenge.
  - The demo has about 140 forts per gender. The real list needs a server endpoint (counts only).
- **Join celebration:**
  - After joining a fort or group, a screen shows «تم الانضمام للحصن», the logo, the name, members and season rank, and avatars of a few members.
  - Under that: «شجّع إخواتك في الحصن» with a group-minded line. It is one of 4: "you're one of N building the same fort", "nobody here is alone", the hadith «المؤمن للمؤمن كالبنيان يشد بعضه بعضًا», and "the fort is built stone by stone".
  - Buttons: «يلا بينا» and «سلّم على الحصن», which posts a greeting in the group chat.
  - Feminine wording for girls' forts.
- Fixed stale copy: the groups note no longer mentions a week between groups.

## Update 18: scripted helper, on-device checks, community backend, reports and moderation
Full rules: `claude/hisn-community-moderation-spec.md`.
- **No AI model at all for now.** The 555 MB Gemma download was dropped.
  - The helper is scripted and offline. It branches on the user's need: urge, slip, encouragement, plan, feelings, app questions, and crisis first. The chips under the chat change with the branch.
  - A chat model may come later as an optional download, after tests on real phones.
- **Two on-device checks** (abuse, sexual), with rules and word lists for now:
  - An insult aimed at someone is "clear". A soft word, an undirected insult or a near spelling is "unclear".
  - **Both mean the message is not published.** The user sees why and edits. It is never a warning, and nothing is sent.
  - Words people use about themselves or about the habit stay allowed. Examples: «حاسس اني فاشل», «بطلت الإباحية».
- **Reports:**
  - A reported message disappears for the reporter at once.
  - At **10 weighted reports** from at least 3 accounts on at least 3 devices, it is **deleted for everyone** and goes to the moderators.
  - The moderator only decides **warning or no warning**. The message stays deleted either way.
  - Fresh or unverified accounts count half, and reporters who are often wrong count less. Signs that reports are coordinated are shown to the moderator.
  - «الشخص ده محتاج مساعدة» is not a report. The person later sees a gentle support card.
- **Warnings come from moderators only.** **2 warnings = chat ban**: 7 days the first time, then 14, 30 and 90 days.
  - During a ban the user can read but can't send. Protection keeps working.
  - Warnings reset after each ban. One appeal per decision.
- **Names:** at 10 reports the server sets a temporary name for everyone. The moderator restores it or forces a rename (the name is then blocked for a year). The owner can appeal.
- **Roles:** Mahmoud is admin and adds or removes moderators. Moderators review cases, give warnings and decide warning appeals. Bans, lifting bans, ban appeals and the audit log are admin only.
- **Backend:** Cloudflare Worker + D1 + Durable Objects. Every call carries a Firebase token, and the shared app key is gone. The moderation panel is at `/admin` behind Cloudflare Access.
  - 29 server tests: auth, names, rooms, reports and sock puppets, moderation and bans, appeals, groups, deletion, retention.
- **Design:**
  - Chat: branching helper, the model card removed, new report flows, the warning and ban states with an appeal.
  - New board «لوحة المشرفين (ويب)».
  - Privacy, Settings, Onboarding and Profile copy updated.
