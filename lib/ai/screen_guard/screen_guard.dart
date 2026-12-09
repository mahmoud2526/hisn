// Dart side of Screen Guard. The work happens in Kotlin
// (android/.../screenguard/), this only configures it and listens for events.
import 'package:flutter/services.dart';

class ScreenGuardEvent {
  final String packageName;
  final String layer; // "text" or "image"
  final double score; // model score (0..1) for image events, 1.0 for text
  final DateTime at;
  ScreenGuardEvent(this.packageName, this.layer, this.score, this.at);
}

class ScreenGuard {
  static const _method = MethodChannel('hisn/screen_guard');
  static const _events = EventChannel('hisn/screen_guard/events');

  /// Is the accessibility service switched on by the user?
  static Future<bool> isEnabled() async => await _method.invokeMethod<bool>('isEnabled') ?? false;

  /// Opens Android accessibility settings (after the prominent disclosure screen).
  static Future<void> openAccessibilitySettings() => _method.invokeMethod('openSettings');

  /// Apps to watch (Reddit, X, Telegram, Instagram, browsers…).
  /// Threshold: 0.6 = balanced, 0.5 = strict, 0.75 = relaxed.
  static Future<void> configure({required List<String> watchedPackages, double threshold = 0.6, bool imageLayer = true}) {
    return _method.invokeMethod('configure', {
      'watched': watchedPackages,
      'threshold': threshold,
      'imageLayer': imageLayer,
    });
  }

  // ONE platform stream shared by every listener (a second receiveBroadcastStream() would replace the first).
  static final Stream<Map<String, dynamic>> _all = _events.receiveBroadcastStream().map((e) => Map<String, dynamic>.from(e as Map));

  /// Block events: package, layer, score, time. No pixels, no on-screen text.
  /// Keep them ON THE PHONE (local stats only). Do not send them to the server or show the app name to the group.
  static Stream<ScreenGuardEvent> get blocks => _all.where((m) => m['type'] == 'block').map((m) => ScreenGuardEvent(
      m['package'] as String, m['layer'] as String, (m['score'] as num).toDouble(), DateTime.fromMillisecondsSinceEpoch(m['at'] as int)));

  /// Real protection state, so the app never looks more protected than it is:
  ///   on | starting | image_off (model missing: text layer only) | limited (an app blocks screenshots) | off
  /// Show it on Protection: «شغالة» / «محدودة في تطبيق X» / «حماية الصور متوقفة» / «متوقفة».
  static Future<Map<String, dynamic>> status() async =>
      Map<String, dynamic>.from(await _method.invokeMethod<Map>('status') ?? const {'status': 'off'});

  static Stream<Map<String, dynamic>> get statusChanges => _all.where((m) => m['type'] == 'status');

  static const defaultWatched = [
    'com.reddit.frontpage',
    'com.twitter.android',
    'org.telegram.messenger',
    'com.google.android.youtube',
    'com.facebook.katana',
    'com.snapchat.android',
    'com.instagram.android',
    'com.zhiliaoapp.musically',
    'com.android.chrome',
    'org.mozilla.firefox',
    'com.sec.android.app.sbrowser',
    'com.opera.browser',
    'com.brave.browser',
    'com.microsoft.emmx',
  ];
}
