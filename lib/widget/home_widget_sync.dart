// Keeps the Android home-screen widgets in sync with the app.
// pubspec: home_widget: ^0.7.0   (check pub.dev for the current version)
import 'dart:convert';
import 'package:home_widget/home_widget.dart';

class HomeWidgetSync {
  static const _small = 'com.hisn.app.widget.HisnWidgetSmall';
  static const _wide = 'com.hisn.app.widget.HisnWidgetWide';

  /// Call after every check-in, on app start and at midnight.
  /// [days] maps 'yyyy-MM-dd' -> 'easy' | 'mid' | 'hard' | 'slip' (last 7 days are enough).
  static Future<void> push({required int streak, required int nextMilestone, required Map<String, String> days}) async {
    await HomeWidget.saveWidgetData<int>('streak', streak);
    await HomeWidget.saveWidgetData<int>('nextMilestone', nextMilestone);
    await HomeWidget.saveWidgetData<String>('days', jsonEncode(days));
    await HomeWidget.updateWidget(qualifiedAndroidName: _small);
    await HomeWidget.updateWidget(qualifiedAndroidName: _wide);
  }

  /// A day logged from the wide widget while the app was closed. Read it on app start / resume,
  /// save it like a normal check-in, then clear it.
  static Future<({String day, String value})?> takePendingLog() async {
    final raw = await HomeWidget.getWidgetData<String>('pendingLog');
    if (raw == null || raw.isEmpty) return null;
    await HomeWidget.saveWidgetData<String>('pendingLog', '');
    final j = jsonDecode(raw) as Map<String, dynamic>;
    return (day: j['day'] as String, value: j['value'] as String);
  }
}
