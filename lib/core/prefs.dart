// Choices from the first-run setup (Onboarding), kept on the phone only.
import 'package:shared_preferences/shared_preferences.dart';

class HisnPrefs {
  HisnPrefs._(this._p);
  final SharedPreferences _p;
  static HisnPrefs? _i;

  static Future<HisnPrefs> load() async => _i ??= HisnPrefs._(await SharedPreferences.getInstance());
  static HisnPrefs get I => _i!;

  bool get onboarded => _p.getBool('onboarded') ?? false;
  String get name => _p.getString('name') ?? '';
  String get gender => _p.getString('gender') ?? 'm'; // m | f
  String get style => _p.getString('style') ?? 'motivational'; // motivational | religious
  String get level => _p.getString('level') ?? 'max'; // basic | strong | max
  String get mode => _p.getString('mode') ?? 'solo'; // solo | fort | private
  int get commitDays => _p.getInt('commitDays') ?? 30;
  DateTime? get commitEnd {
    final v = _p.getInt('commitEnd');
    return v == null ? null : DateTime.fromMillisecondsSinceEpoch(v);
  }

  bool get religious => style == 'religious';
  bool get female => gender == 'f';

  Future<void> setStyle(String v) => _p.setString('style', v);
  Future<void> setName(String v) => _p.setString('name', v);

  Future<void> saveSetup({
    required String name,
    required String gender,
    required String style,
    required String level,
    required String mode,
    required int commitDays,
  }) async {
    await _p.setString('name', name);
    await _p.setString('gender', gender);
    await _p.setString('style', style);
    // setup again can only tighten: never lower the level, never shorten an active commitment
    const order = ['basic', 'strong', 'max'];
    if (!onboarded || order.indexOf(level) >= order.indexOf(this.level)) await _p.setString('level', level);
    await _p.setString('mode', mode);
    final end = DateTime.now().add(Duration(days: commitDays));
    final old = commitEnd;
    if (old == null || end.isAfter(old)) {
      await _p.setInt('commitDays', commitDays);
      await _p.setInt('commitEnd', end.millisecondsSinceEpoch);
    }
    await _p.setBool('onboarded', true);
  }
}
