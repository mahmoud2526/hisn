# Screen Guard and the two editions — Android setup

## 0. The repo IS the Flutter project
`lib/`, `pubspec.yaml` and `android/app/` are already in place. The standard generated files (gradle
wrapper, settings.gradle.kts, icons, launch theme) come from `flutter create --org com.hisn --project-name hisn --platforms android .`
— GitHub Actions runs it on every build (`.github/workflows/debug-apk.yml`); locally, run it once.
It never overwrites the repo's files. Delete the generated `android/app/src/main/kotlin/com/hisn/hisn/` (our MainActivity is in `com/hisn/app/`).
Test on a real phone before anything else; test plan below (items 6–12).

## 1. Gradle — `android/app/build.gradle.kts` (included)
Two product flavors (Update 21):

| flavor | applicationId | built as | entry point |
|---|---|---|---|
| `play` | `com.hisn.app` | AAB for Google Play | `lib/main_play.dart` |
| `github` | `com.hisn.app.advanced` | signed APK on GitHub Releases | `lib/main_github.dart` |

```bash
flutter run --flavor play   -t lib/main_play.dart
flutter build appbundle --flavor play   -t lib/main_play.dart
flutter build apk       --flavor github -t lib/main_github.dart
```
Per-edition files: `src/play/` (manifest removes REQUEST_INSTALL_PACKAGES), `src/github/` (updater:
`update/ApkInstaller.kt`). Signing: `android/key.properties` (git-ignored) or CI secrets — never in the repo.
Each edition is its own Firebase Android app (own App Check registration); put both app ids in the
server's `APP_CHECK_APP_IDS`. The two editions are separate apps to Android: moving recovery data
between them is an explicit, encrypted export/import (Update 21), never automatic.

## 2. AndroidManifest.xml (inside <application>)
```xml
<service
    android:name=".screenguard.ScreenGuardService"
    android:exported="false"
    android:label="@string/screen_guard_title"
    android:permission="android.permission.BIND_ACCESSIBILITY_SERVICE">
    <intent-filter>
        <action android:name="android.accessibilityservice.AccessibilityService" />
    </intent-filter>
    <meta-data
        android:name="android.accessibilityservice"
        android:resource="@xml/screen_guard_service" />
</service>
```
No SYSTEM_ALERT_WINDOW and no QUERY_ALL_PACKAGES are needed.

## 3. MainActivity.kt
```kotlin
class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        ScreenGuardBridge.register(flutterEngine, this)
    }
}
```

## 4. Model
Run `tools/convert_model.py` on your computer and copy the result to
`android/app/src/main/assets/nsfw_mobilenet_v2.tflite`.

## 5. Test plan (physical phone, Android 11+)
1. Enable the service: Settings → Accessibility → Hisn.
2. Open Chrome (a watched app) on normal pages: no blocks, check battery after 30 min.
3. Test with a page labeled "Sensitive content" → text layer must block.
4. Measure false positives on normal feeds (beach photos, sports, medical): tune `threshold`
   (0.5 strict / 0.6 balanced / 0.75 relaxed).
5. Check logcat tag `HisnScreenGuard` — classify time per screenshot should be < 150 ms.

6. **Videos**: play a video in a watched app without touching the screen. The timer scan (every 1.5 s) must still run. Check the battery after 30 minutes of video.
7. **Scrolling non-stop**: the scan must still happen at least every ~0.9 s (max wait), not only when scrolling stops.
8. **FLAG_SECURE apps** (many video and banking apps): screenshots fail. After 3 failures `ScreenGuard.status()` must say `limited`, and the Protection screen must show it.
9. **Missing model**: delete the .tflite and start. `status()` must say `image_off`, and the app must say that image protection is off.

## Play policy
The Accessibility API use needs: prominent in-app disclosure before enabling, the Play Console
Accessibility declaration, and a demo video. Screenshots never leave the device — say so in the
privacy policy. Verify the current policy text before submitting.

# Home-screen widgets

1. pubspec: `home_widget` (see `lib/widget/home_widget_sync.dart`).
2. AndroidManifest.xml (inside `<application>`):
```xml
<receiver android:name=".widget.HisnWidgetSmall" android:exported="false" android:label="@string/widget_small_label">
    <intent-filter><action android:name="android.appwidget.action.APPWIDGET_UPDATE" /></intent-filter>
    <meta-data android:name="android.appwidget.provider" android:resource="@xml/hisn_widget_small_info" />
</receiver>
<receiver android:name=".widget.HisnWidgetWide" android:exported="false" android:label="@string/widget_wide_label">
    <intent-filter>
        <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
        <action android:name="com.hisn.app.widget.LOG_DAY" />
    </intent-filter>
    <meta-data android:name="android.appwidget.provider" android:resource="@xml/hisn_widget_wide_info" />
</receiver>
```
3. Call `HomeWidgetSync.push(...)` after every check-in and at midnight; on app resume call `takePendingLog()` and save it as a check-in.
4. Widget text never names the app or its purpose ("clean days" only), for privacy on a shared phone.

# Blocklist sync
`lib/blocklist/blocklist_sync.dart` — run every 6 hours with WorkManager. Server side: `POST /v1/blocklist {since}` (see server/src/blocklist.js and the BLOCKLIST KV binding in wrangler.toml).

# Privacy: no cloud backup of sensitive data
In `<application>`:
```xml
android:allowBackup="false"
android:dataExtractionRules="@xml/data_extraction_rules"
android:fullBackupContent="@xml/backup_rules"
```
Day log, slip-analysis answers, Screen Guard block counts and settings must never go into Google Drive backups. Progress moves to a new phone only through the Hisn account (opt-in).

# Privacy test before every release (see the privacy audit doc)
1. Route the phone through mitmproxy / HTTP Toolkit. Use every feature for 10 minutes.
2. Screen Guard on, open watched apps: expect **zero** requests from the Screen Guard path. No images, no on-screen text.
3. Slip analysis, day log, risky time, report: expect **zero** requests.
4. Helper: only `POST /v1/helper` with the conversation, language, style and day count. No nickname, email or account id.
5. Community message: only `POST /v1/rooms/<room>/messages {text}` for messages that passed the phone checks. Name: `/v1/name-check`, `/v1/me/name`. Reports: `/v1/reports`.
6. Blocklist sync: only `POST /v1/blocklist {since}`. Never a domain the user visited.
7. `adb logcat | grep -i hisn`: no user text, URLs or image data in logs.
8. Delete account: `/v1/delete-my-data` removes messages, name, warnings and appeals, and anonymizes the reports the user filed (spec section 7).

# Helper and message checks (no AI model, nothing leaves the phone)
- The helper is scripted (`ScriptedHelper`): branching replies, works offline, zero network requests.
- Community messages and names are checked on the phone by two rule-based checks (`AbuseClassifier`, `SexualClassifier`). A blocked message is never sent.
- No model files and no native bridge are needed. A small TFLite classifier can replace either check later, behind the same `TextClassifier` interface, after a labelled Arabic dataset exists.
- **Network test**: chatting with the helper and typing a blocked message must make **zero** requests.


## Adaptive scanning (Update 22)
`AdaptiveScan.kt` (pure Kotlin) decides when the model runs:
- same screen (dHash distance ≤ 4) and it was safe → no model run;
- full screen first; the three bands only when the full-screen score is between `safeFloor` (0.12) and the threshold;
- the video timer goes 1.5 s → 3 s → 6 s while the screen doesn't change, and back to 1.5 s on any scroll / new window;
- heat (`PowerManager.currentThermalStatus`): MODERATE or battery saver → ×2, SEVERE → ×3 and full screen only.
JVM tests: `cd android/adaptive-test && gradle test` (needs Maven Central; not run in the session that wrote them).

Extra test items for real phones:
10. Play a video in a watched app for 10 minutes: count model runs (logcat `HisnScreenGuard`) and check battery and phone temperature.
11. Leave a still page open for a minute: the timer should slow down to 6 s, and speed up again when you scroll.
12. A small explicit image in a feed (not full screen): must still be blocked (bands run when the full score is "unsure").
