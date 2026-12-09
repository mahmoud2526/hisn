# حصن (Hisn, formerly SafeGate) — Decisions & Progress Log

Living summary of what was decided across sessions. Original spec: SafeGate_Product_Design_and_Implementation_Specification.pdf (29 pages). Decisions below override the PDF where they differ.

## Name & brand
- App renamed from SafeGate to **حصن** (Latin: **Hisn**). Tagline: «حمايتك، بإرادتك.» Trademark / Play Store name / package name checks still needed. Must stay clearly distinct from the existing "Al Hosson / الحصون" commercial-center logo (same idea of calligraphy + castle).
- **Chosen logo = option 1:** Aref Ruqaa calligraphy «حصـــن» with elongated kashida, three-tower castle top (taller middle tower with arched gate) sitting close above the word, small letter-spaced "HISN" under it. Color #5A3A22 on cream #F4EBDD. Used on the splash screen and in the Home header. Other 9 options were dropped by Mahmoud.
- Splash screen: logo rises in, 2-second loading bar, tagline, then the app continues to Home automatically (prototype shows a «متابعة» button).
- **App palette (unified brown, from Mahmoud's two reference palettes):** page bg #F4ECDD (calm cream, no pure white), cards #FBF6EC, primary/dark surfaces #5E3A1F, secondary dark #73513A, text #3B2416, muted text #6E5644, borders #E2D3BC, actions/links #7A4A26, soft action bg #F1E3CA. Teal from the second palette for "protected/OK" states and SOS: #2F7F7A (success), #24635F on #DCEFEE (chips), #2A6F6B (SOS button), #89C3C0 (accent on dark). Amber soft #FBE9C0 for scheduled/warnings; red #A11D12 on #FDECEA only for "always blocked" and report. The pink from the reference palette was not used. Font: IBM Plex Sans Arabic for UI.
- Language picker in Settings is a dropdown.

## Core decisions
- Android-first, Flutter UI + Kotlin native security layer. iOS later as a separate implementation.
- App stays small: no LLMs (Qwen/Ollama/Moondream) in the APK. Tiny on-device TFLite NSFW model (~3–5 MB) only.
- Base protection mode = **phone-only "strong mode"**: Device Admin (blocks uninstall while active) + AccessibilityService that blocks dangerous Settings screens (app info / uninstall / force stop / clear data, device-admin deactivation, accessibility toggle, VPN & Private DNS, developer options, factory reset from settings) and shows the 5-approval screen instead. No laptop or factory reset needed.
- Residual gaps (Safe Mode, recovery-mode reset) covered by a heartbeat → tamper alert to the 5 approvers.
- Device Owner mode (ADB setup, needs factory reset) = optional advanced mode later, or dropped.
- Play policy risk: Accessibility used to prevent uninstall is only allowed for parental-control/guardian-authorized use → position the app as accountability/supervision with the 5 approvers as authorizing guardians; prominent disclosure + Play Console declaration + demo video. Verify current policy text before submission.
- Settings rule: **tightening protection is instant; loosening needs the 5 approvals** (e.g. widening night-mode hours applies immediately, shrinking them opens the approval flow). Notification times/on-off are free to change.

## Screen Guard (social apps: Reddit, X, Telegram, Instagram, browsers)
- VPN cannot see inside HTTPS; Reddit/X serve SFW and NSFW media from the same CDNs, so domain blocking alone is too blunt.
- Solution: classify what is on screen. Layer 1 = accessibility text (NSFW tags, "Sensitive content", subreddit names, keywords AR+EN). Layer 2 = AccessibilityService.takeScreenshot (Android 11+) → tiles → TFLite NSFW model → black overlay + back.
- Only runs when a watched app is foreground and content changes. Screenshots never leave the device and are discarded immediately.
- Start from an open-source NSFW model (check license), later fine-tune on screenshot-style data from legally sourced datasets.

## Blocked app categories (stranger chat / 18+ apps)
- Categories: random video chat with strangers (Omegle-style clones) and 18+ apps = always blocked; dating/hookup, random live streaming, 18+ AI companion apps = blocked by default, changeable only with 5 approvals.
- Enforcement, 4 points: (1) Accessibility sees the foreground package name → instant block overlay when a listed app opens (no QUERY_ALL_PACKAGES needed); (2) their web versions blocked by domain in the VPN; (3) their Play Store pages blocked via accessibility text/package on the store screen; (4) sideloading blocked because strong mode guards the "Install unknown apps" settings screen.
- Unknown/new clones: package + domain list updated from the server; label/description keyword heuristics flag unknown apps; Screen Guard still catches nudity on live video (except FLAG_SECURE windows).
- General-purpose apps (Telegram, Discord) are NOT blocked whole by default → Screen Guard instead.

## Chat (bottom-nav tab) — 3 sections
- **المساعد (AI helper):** opened from "أحتاج مساعدة الآن" / block screen. Quick-start chips (strong urge now, bored, slipped, explain dopamine) + free text. Encouragement + evidence-based psychoeducation (habit loop, dopamine as "wanting", harms people report, what helps). Not a doctor; crisis signs → local helpline + contact one of the five.
- **مجموعتي (group with the 5):** private group chat, quick replies; approvers never see what was blocked.
- **المجتمع (global chat):** 18+ only, nicknames, text only (no images/links/phone numbers), no private messages between strangers, report button with reasons (abuse/insult, sexual content, spam, private-contact request, other), auto-hide after 3 reports, warnings → 24h suspension → block user.

## AI design (keep APK small — nothing heavy on the phone)
- **Moderation:** (1) on-device keyword/regex filter before send (profanity AR incl. dialects + EN, links, phone numbers) — free and instant; (2) server-side small multilingual toxicity classifier on every message — must be verified to handle Arabic and Egyptian/Gulf dialects (main risk); (3) reports → human moderators. Self-harm language → support message + helpline + moderator alert.
- **Helper:** hybrid. Scripted flows from the message library work offline and free (always available, never paywalled). Free-form conversation via a hosted LLM API (best Arabic quality and safety; small cost per conversation, no app size) with a strict system prompt built from the library's psychoeducation section + guardrails; optional on-device Gemini Nano (Android AICore) where supported. Small self-hosted open models (e.g. Qwen 1.7B/4B) rejected for now: weak Arabic and need a paid GPU server.
- Conversations not stored by default; disclosed in privacy policy. Google Play's AI-generated-content policy expects in-app reporting of offensive AI output — add a report button on assistant messages (verify current policy).
- Cost control idea: scripted help free for everyone; free-form AI messages capped per day on free tier, more in premium.

## Message library
- Claude Doc "حصن — مكتبة الآيات والرسائل التحفيزية": usage rules + variables ({n}, {n_days}, {total_days}, {best_days}, {name}), 30 Quran verses by theme with surah/ayah and when to show, 10 hadith with source, 20 morning messages, evening check-in prompts + replies, block/SOS screen messages, after-slip messages, 9 milestones with badges (365 = «الحصن»), quick replies for the five, global chat rules + system/report messages, psychoeducation section for the AI helper.
- Quran text in the app must load from a verified Uthmani source (King Fahd Complex mushaf / Tanzil), never hand-typed; hadith wording/grading reviewed by a specialist; psychoeducation reviewed by a mental-health professional.
- Open question asked in the doc: in non-Arabic languages show the verse in Arabic + translated meaning, or meaning only?

## Daily tracking
- Streak counter; a blocked attempt does NOT break the streak; a slip is self-reported in the evening check-in.
- Always show longest streak + total clean days (never erased) — avoids the abstinence-violation effect.
- Milestones: 1, 3, 7, 14, 30, 60, 90, 180, 365 days.
- Notifications are local: morning encouragement, evening check-in, milestone, weekly summary — times editable in Settings.
- "Hardest time" insight on Home links to Settings → night-mode hours (default 11 م – 6 ص).
- Message style setting: motivational or religious.

## Languages (10)
Arabic, English, Spanish, Portuguese, French, Russian, Hindi, Indonesian, Turkish, Urdu (Chinese skipped — Google Play is not available in mainland China). RTL for Arabic and Urdu. Flutter ARB + Android strings.xml generated from one source; system Noto fonts. Security/approval copy needs native-speaker review. Play listing localized in all 10.

## Improvements adopted after competitor review
(Covenant Eyes, Canopy, BlockerX, Accountable2You, Relay, QUITTR/Brainbuddy/Fortify, one sec — from model knowledge, web search was unavailable)
1. 72-hour time-lock fallback if approvers don't respond (auto-applies unless someone rejects).
2. Privacy-first accountability: no screenshots sent to anyone, events only.
3. 10-second pause before opening watched apps.
4. Trigger tracking (HALT) in check-in → insights → automatic night mode.
5. Home-screen widget (streak + SOS).
6. Approvers approve via a WhatsApp/email link, no app install; weekly digest instead of alert spam.
7. Family DNS upstream (e.g. Cloudflare for Families 1.1.1.3) alongside the local blocklist — check terms for commercial use.
8. Newly installed browsers auto-added to Screen Guard + approver alert.
9. Fair pricing: free core (blocking, streak, SOS never paywalled), paid strong mode/Screen Guard/reports, regional pricing, lifetime option.
10. Strong Arabic-first experience as a market differentiator.

## Costs
- Mandatory: Google Play developer account, USD 25 one-time (verify at signup).
- Free: Flutter, Android Studio, open-source blocklists/model, Firebase Spark to start, GitHub Pages for privacy policy, push notifications (avoid paid SMS).
- Variable: LLM API for the free-form AI helper and server-side moderation (scales with users).
- Later/optional: domain (~10–15 USD/yr), Apple developer (99 USD/yr + a Mac).
- New personal Play accounts: closed test with 12 testers for 14 continuous days before production.

## Build order
1. Flutter shell + i18n + screens + streak/check-in + widget + trigger tracking
2. VPN + domain blocking + family DNS upstream
3. 5-approval backend + tamper alerts + time-lock + link-based approval + weekly digest + group chat
4. Strong mode (Device Admin + Accessibility) + new-browser detection + blocked app categories
5. Screen Guard (text layer, then model) + pre-open pause + night mode
6. AI helper (scripted first, then LLM) + global chat with moderation
7. On-device media scan (same model)
8. Full translations + review + Play submission

## Progress
- 2026-10-18: Interactive UI prototype published as a Design canvas artifact «حصن — نموذج التطبيق»: Splash, Home (streak, check-in, rotating daily message, hardest-time → Settings, logo in header), Protection (layers + lock sheet + blocked app categories), Chat (AI helper / group / community with report flow), Approvals (5/5 + 72h time-lock), Block/SOS (breathing, contact one of five, talk to helper), Settings (editable notifications, night-mode hours with tighten/loosen rule, protected security rows, message style, language dropdown with preview), LogoMark board. 5-tab bottom nav.
- 2026-10-18: Whole prototype moved to the unified brown palette above (was navy/blue).
- 2026-10-18: Message library doc created and filled.
- Environment notes: in the cloud sandbox, Flutter engine downloads (storage.googleapis.com) and web search are blocked by org policy, so real builds/testing happen on Mahmoud's machine with Android Studio and a physical Android phone.
