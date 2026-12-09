// Encouragement wall + daily counter (replace the global chat, decision Update 19).
// Ready-made messages only: no free text, nothing to moderate. The sender is never stored or shown.
import '../ai/hisn_api.dart';

class CheerPreset {
  final String id;
  final String m; // to a man
  final String f; // to a woman
  final bool religious; // shown only to people who chose the Islamic style
  const CheerPreset(this.id, this.m, this.f, {this.religious = false});
  String textFor(String gender) => gender == 'f' ? f : m;
}

class CheerClient {
  CheerClient(this.api);
  final HisnApi api;

  /// Same ids as server/src/cheer.js PRESETS. Move texts to ARB files for the 10 languages.
  static const presets = <CheerPreset>[
    CheerPreset('strong', 'شد حيلك، إنت أقوى من اللحظة دي.', 'شدّي حيلك، إنتِ أقوى من اللحظة دي.'),
    CheerPreset('wave', 'الرغبة موجة وهتعدي، خليك ثابت.', 'الرغبة موجة وهتعدي، خليكي ثابتة.'),
    CheerPreset('proud', 'فخور بيك إنك لسه بتحاول.', 'فخورة بيكي إنك لسه بتحاولي.'),
    CheerPreset('together', 'إنت مش لوحدك، فيه ناس كتير معاك.', 'إنتِ مش لوحدك، فيه ناس كتير معاكي.'),
    CheerPreset('one_day', 'يوم واحد كمان، وإنت قدها.', 'يوم واحد كمان، وإنتِ قدها.'),
    CheerPreset('dua', 'دعيتلك ربنا يثبتك ويقويك.', 'دعيتلك ربنا يثبتك ويقويكي.', religious: true),
    CheerPreset('sabr', '«إن الله مع الصابرين». اصبر، والفرج قريب.', '«إن الله مع الصابرين». اصبري، والفرج قريب.', religious: true),
  ];

  static List<CheerPreset> forStyle({required bool religious}) => presets.where((p) => religious || !p.religious).toList();

  /// "I need encouragement": for 6 hours, people who press a preset reach you (no names on either side).
  Future<void> askForCheer() => api.post('/v1/cheer/need', {});

  /// Returns true if it reached someone who asked; false when nobody is asking right now.
  Future<bool> send(String presetId) async => (await api.post('/v1/cheer/send', {'preset': presetId}))['delivered'] == true;

  /// New encouragement for me (each shows once).
  Future<List<String>> inbox() async {
    final r = await api.get('/v1/cheer/inbox');
    return (r['cheers'] as List).map((c) => (c as Map)['preset'] as String).toList();
  }

  // ---------- daily counter: «يوم في التعافي» ----------
  // Settings → Privacy → «احسبني في العدّاد» is OFF by default (Update 22). Nothing is sent while it is off.
  // The day is the phone's LOCAL day; the server accepts only today ± 1 day (time zones).

  static String localDay([DateTime? t]) {
    final d = (t ?? DateTime.now()).toLocal();
    return '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
  }

  /// Call when TODAY's log changes (and on app start), only while "count me" is on.
  /// counted = today is logged as a day in recovery. Safe to repeat (once per user per day on the server).
  Future<void> syncToday({required bool countMeOn, required bool todayInRecovery}) async {
    if (!countMeOn) return;
    await api.post('/v1/stats/clean-day', {'day': localDay(), 'counted': todayInRecovery});
  }

  /// Turning "count me" off: delete every row of mine on the server.
  Future<void> stopCounting() => api.post('/v1/stats/clean-day/stop', {});

  /// "N people in recovery today" for the phone's local day.
  Future<int> todayInRecovery() async => ((await api.get('/v1/stats/today?day=${localDay()}'))['inRecovery'] as num).toInt();
}
