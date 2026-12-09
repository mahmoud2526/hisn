// First real Flutter screens of Hisn (both editions). Works without an account or internet:
//   الرئيسية  — days counter, «كيف كان يومك؟», last 30 days (kept on the phone only)
//   المساعد   — the scripted helper (lib/ai/helper), offline
//   الحماية   — Screen Guard: real status from Android, prominent disclosure before the settings
// Groups, encouragement and accounts come next, after the Firebase project exists.
import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../ai/helper/scripted_helper.dart';
import '../ai/screen_guard/screen_guard.dart';
import '../core/edition.dart';

// ---------- palette (from the design) ----------
class HisnColors {
  static const bg = Color(0xFFF4ECDD);
  static const card = Color(0xFFFBF6EC);
  static const brown = Color(0xFF5E3A1F);
  static const text = Color(0xFF3B2416);
  static const muted = Color(0xFF6E5644);
  static const border = Color(0xFFE2D3BC);
  static const action = Color(0xFF7A4A26);
  static const teal = Color(0xFF2F7F7A);
  static const tealSoft = Color(0xFFDCEFEE);
  static const amberSoft = Color(0xFFFBE9C0);
  static const easy = Color(0xFF3F9B5B);
  static const mid = Color(0xFFE0B23A);
  static const hard = Color(0xFFC8462F);
  static const slip = Color(0xFF2A211B);
}

/// Shared start-up for both editions. [extras] = edition-only things (e.g. the GitHub updater).
Future<void> runHisn({List<Object> extras = const []}) async {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(HisnApp(extras: extras));
}

class HisnApp extends StatelessWidget {
  const HisnApp({super.key, this.extras = const []});
  final List<Object> extras;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'حصن',
      debugShowCheckedModeBanner: false,
      locale: const Locale('ar'),
      supportedLocales: const [Locale('ar'), Locale('en')],
      localizationsDelegates: const [
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      theme: ThemeData(
        useMaterial3: true,
        scaffoldBackgroundColor: HisnColors.bg,
        colorScheme: ColorScheme.fromSeed(seedColor: HisnColors.brown, primary: HisnColors.brown, surface: HisnColors.bg),
        appBarTheme: const AppBarTheme(backgroundColor: HisnColors.bg, foregroundColor: HisnColors.text, elevation: 0, centerTitle: false),
      ),
      home: HomeShell(extras: extras),
    );
  }
}

class HomeShell extends StatefulWidget {
  const HomeShell({super.key, this.extras = const []});
  final List<Object> extras;
  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int tab = 0;

  @override
  Widget build(BuildContext context) {
    final pages = [const DaysPage(), const HelperPage(), const ProtectionPage()];
    return Scaffold(
      body: SafeArea(child: IndexedStack(index: tab, children: pages)),
      bottomNavigationBar: NavigationBar(
        backgroundColor: HisnColors.card,
        selectedIndex: tab,
        onDestinationSelected: (i) => setState(() => tab = i),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.home_outlined), selectedIcon: Icon(Icons.home), label: 'الرئيسية'),
          NavigationDestination(icon: Icon(Icons.chat_bubble_outline), selectedIcon: Icon(Icons.chat_bubble), label: 'المساعد'),
          NavigationDestination(icon: Icon(Icons.shield_outlined), selectedIcon: Icon(Icons.shield), label: 'الحماية'),
        ],
      ),
    );
  }
}

// =====================================================================
// الرئيسية — day log on the phone only (SharedPreferences, never sent)
// =====================================================================
enum DayLevel { easy, mid, hard, slip }

class DayLog {
  static const _key = 'hisn-days-v1';

  static String dayKey(DateTime d) =>
      '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  static Future<Map<String, DayLevel>> load() async {
    final p = await SharedPreferences.getInstance();
    final raw = p.getString(_key);
    if (raw == null) return {};
    final m = jsonDecode(raw) as Map<String, dynamic>;
    return m.map((k, v) => MapEntry(k, DayLevel.values.byName(v as String)));
  }

  static Future<void> save(Map<String, DayLevel> days) async {
    final p = await SharedPreferences.getInstance();
    await p.setString(_key, jsonEncode(days.map((k, v) => MapEntry(k, v.name))));
  }

  /// Days in a row without a slip, counting back from today (or yesterday if today isn't logged yet).
  static int streak(Map<String, DayLevel> days, DateTime today) {
    var d = DateTime(today.year, today.month, today.day);
    if (!days.containsKey(dayKey(d))) d = d.subtract(const Duration(days: 1));
    var n = 0;
    while (true) {
      final v = days[dayKey(d)];
      if (v == null || v == DayLevel.slip) break;
      n++;
      d = d.subtract(const Duration(days: 1));
    }
    return n;
  }
}

class DaysPage extends StatefulWidget {
  const DaysPage({super.key});
  @override
  State<DaysPage> createState() => _DaysPageState();
}

class _DaysPageState extends State<DaysPage> {
  Map<String, DayLevel> days = {};
  bool loaded = false;

  static const levels = [
    (DayLevel.easy, 'سهل', HisnColors.easy),
    (DayLevel.mid, 'متوسط', HisnColors.mid),
    (DayLevel.hard, 'صعب لكنه عدّى', HisnColors.hard),
    (DayLevel.slip, 'حصلت زلة', HisnColors.slip),
  ];

  @override
  void initState() {
    super.initState();
    DayLog.load().then((d) => setState(() {
          days = d;
          loaded = true;
        }));
  }

  Future<void> log(DayLevel l) async {
    final k = DayLog.dayKey(DateTime.now());
    setState(() => days = {...days, k: l});
    await DayLog.save(days);
    if (!mounted) return;
    final msg = l == DayLevel.slip
        ? 'الزلة مش نهاية الطريق. اتسجلت، وأطول مدة ليك محفوظة. بكرة يوم جديد.'
        : 'اتسجل. برافو عليك، يوم كمان.';
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  @override
  Widget build(BuildContext context) {
    final now = DateTime.now();
    final streak = DayLog.streak(days, now);
    final today = days[DayLog.dayKey(now)];
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        const Text('حصن', style: TextStyle(fontSize: 28, fontWeight: FontWeight.w800, color: HisnColors.brown)),
        const SizedBox(height: 12),
        Container(
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(color: HisnColors.brown, borderRadius: BorderRadius.circular(20)),
          child: Column(children: [
            const Text('أيامك', style: TextStyle(color: Color(0xFFE9D7BC), fontSize: 14)),
            Text('$streak', style: const TextStyle(color: Colors.white, fontSize: 56, fontWeight: FontWeight.w800)),
            Text(streak == 1 ? 'يوم' : 'يوم من غير زلة', style: const TextStyle(color: Colors.white, fontSize: 15)),
          ]),
        ),
        const SizedBox(height: 16),
        _Card(
          title: 'كيف كان يومك؟',
          child: Column(children: [
            if (today != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Text('سجّلت النهارده: ${levels.firstWhere((x) => x.$1 == today).$2} (تقدر تغيّره)',
                    style: const TextStyle(color: HisnColors.muted)),
              ),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final l in levels)
                ChoiceChip(
                  label: Text(l.$2),
                  selected: today == l.$1,
                  avatar: CircleAvatar(backgroundColor: l.$3, radius: 7),
                  onSelected: (_) => log(l.$1),
                ),
            ]),
          ]),
        ),
        const SizedBox(height: 16),
        _Card(
          title: 'آخر 30 يوم',
          child: Wrap(spacing: 6, runSpacing: 6, children: [
            for (var i = 29; i >= 0; i--) _dot(now.subtract(Duration(days: i))),
          ]),
        ),
        const SizedBox(height: 8),
        const Text('السجل ده على موبايلك بس، ومش بيتبعت لأي حد.', style: TextStyle(color: HisnColors.muted, fontSize: 12)),
      ],
    );
  }

  Widget _dot(DateTime d) {
    final v = days[DayLog.dayKey(d)];
    final c = v == null ? Colors.white : levels.firstWhere((x) => x.$1 == v).$3;
    return Container(
      width: 30,
      height: 30,
      alignment: Alignment.center,
      decoration: BoxDecoration(color: c, shape: BoxShape.circle, border: Border.all(color: HisnColors.border)),
      child: Text('${d.day}', style: TextStyle(fontSize: 11, color: v == null || v == DayLevel.mid ? HisnColors.text : Colors.white)),
    );
  }
}

// =====================================================================
// المساعد — scripted helper, offline
// =====================================================================
class HelperPage extends StatefulWidget {
  const HelperPage({super.key});
  @override
  State<HelperPage> createState() => _HelperPageState();
}

class _Msg {
  _Msg(this.text, this.mine, {this.crisis = false});
  final String text;
  final bool mine;
  final bool crisis;
}

class _HelperPageState extends State<HelperPage> {
  final helper = ScriptedHelper();
  final msgs = <_Msg>[];
  List<HelperChip> chips = [];
  final input = TextEditingController();
  final scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    _show(helper.start());
  }

  void _show(HelperTurn t) {
    setState(() {
      msgs.add(_Msg(t.text, false, crisis: t.crisis));
      chips = t.chips;
    });
    Timer(const Duration(milliseconds: 50), () {
      if (scroll.hasClients) scroll.animateTo(scroll.position.maxScrollExtent, duration: const Duration(milliseconds: 250), curve: Curves.easeOut);
    });
  }

  void _send() {
    final t = input.text.trim();
    if (t.isEmpty) return;
    input.clear();
    setState(() => msgs.add(_Msg(t, true)));
    _show(helper.onText(t));
  }

  void _chip(HelperChip c) {
    setState(() => msgs.add(_Msg(c.label, true)));
    if (c.action != null) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('«${c.label}» هتتفتح هنا في الخطوة الجاية من بناء التطبيق.')));
    }
    _show(helper.onChip(c.id));
  }

  @override
  Widget build(BuildContext context) {
    return Column(children: [
      const Padding(
        padding: EdgeInsets.fromLTRB(16, 16, 16, 4),
        child: Row(children: [
          Text('المساعد', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w800, color: HisnColors.brown)),
          Spacer(),
          Text('شغال على موبايلك · من غير نت', style: TextStyle(fontSize: 12, color: HisnColors.teal)),
        ]),
      ),
      Expanded(
        child: ListView.builder(
          controller: scroll,
          padding: const EdgeInsets.all(16),
          itemCount: msgs.length,
          itemBuilder: (_, i) {
            final m = msgs[i];
            return Align(
              alignment: m.mine ? AlignmentDirectional.centerEnd : AlignmentDirectional.centerStart,
              child: Container(
                margin: const EdgeInsets.only(bottom: 8),
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * .8),
                decoration: BoxDecoration(
                  color: m.crisis ? const Color(0xFFFDECEA) : (m.mine ? HisnColors.brown : HisnColors.card),
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: m.crisis ? const Color(0xFFA11D12) : HisnColors.border),
                ),
                child: Text(m.text, style: TextStyle(color: m.mine ? Colors.white : HisnColors.text, height: 1.6)),
              ),
            );
          },
        ),
      ),
      if (chips.isNotEmpty)
        SizedBox(
          height: 48,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 12),
            children: [
              for (final c in chips)
                Padding(padding: const EdgeInsets.symmetric(horizontal: 4), child: ActionChip(label: Text(c.label), onPressed: () => _chip(c))),
            ],
          ),
        ),
      Padding(
        padding: const EdgeInsets.all(12),
        child: Row(children: [
          Expanded(
            child: TextField(
              controller: input,
              onSubmitted: (_) => _send(),
              decoration: InputDecoration(
                hintText: 'اكتب اللي جواك…',
                filled: true,
                fillColor: HisnColors.card,
                border: OutlineInputBorder(borderRadius: BorderRadius.circular(24), borderSide: const BorderSide(color: HisnColors.border)),
                contentPadding: const EdgeInsets.symmetric(horizontal: 16),
              ),
            ),
          ),
          const SizedBox(width: 8),
          IconButton.filled(onPressed: _send, icon: const Icon(Icons.send), style: IconButton.styleFrom(backgroundColor: HisnColors.brown)),
        ]),
      ),
    ]);
  }
}

// =====================================================================
// الحماية — Screen Guard status (never looks more protected than it is)
// =====================================================================
class ProtectionPage extends StatefulWidget {
  const ProtectionPage({super.key});
  @override
  State<ProtectionPage> createState() => _ProtectionPageState();
}

class _ProtectionPageState extends State<ProtectionPage> with WidgetsBindingObserver {
  String status = 'off';
  String? reason;
  int blocksToday = 0;
  StreamSubscription? _st, _bl;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refresh();
    try {
      _st = ScreenGuard.statusChanges.listen((m) => setState(() {
            status = '${m['status']}';
            reason = m['reason'] as String?;
          }));
      _bl = ScreenGuard.blocks.listen((_) => setState(() => blocksToday++));
    } catch (_) {/* not on Android */}
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState s) {
    if (s == AppLifecycleState.resumed) _refresh(); // back from Android settings
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _st?.cancel();
    _bl?.cancel();
    super.dispose();
  }

  Future<void> _refresh() async {
    try {
      final s = await ScreenGuard.status();
      if (mounted) setState(() {
        status = '${s['status']}';
        reason = s['reason'] as String?;
      });
    } catch (_) {}
  }

  (String, Color, Color, String) get _view => switch (status) {
        'on' => ('شغالة', HisnColors.tealSoft, const Color(0xFF24635F), 'بتفحص الشاشة في التطبيقات المراقَبة، على موبايلك بس.'),
        'starting' => ('بتشتغل…', HisnColors.amberSoft, const Color(0xFF6B4A12), 'لحظة.'),
        'image_off' => ('حماية الصور متوقفة', HisnColors.amberSoft, const Color(0xFF6B4A12), 'ملف الموديل مش موجود في التطبيق، فشغالة طبقة النص بس.'),
        'limited' => ('محدودة في تطبيق', HisnColors.amberSoft, const Color(0xFF6B4A12), 'فيه تطبيق بيمنع لقطة الشاشة${reason != null ? ' (${reason!.replaceFirst('secure_window:', '')})' : ''}. هناك طبقة النص بس.'),
        _ => ('متوقفة', const Color(0xFFFDECEA), const Color(0xFFA11D12), 'Screen Guard محتاج تشغّله من إعدادات إمكانية الوصول.'),
      };

  Future<void> _enable() async {
    // Google Play: a prominent disclosure BEFORE opening the Accessibility settings.
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('قبل ما تشغّل Screen Guard'),
        content: const Text(
          'حصن بيستخدم خدمة «إمكانية الوصول» علشان:\n'
          '• يقرا النص اللي على الشاشة في التطبيقات اللي انت تختارها (زي Reddit و X)، ويدوّر على علامات المحتوى الحساس.\n'
          '• ياخد لقطة للشاشة ويفحصها بموديل على موبايلك، وبعدين يمسحها على طول.\n\n'
          'مفيش صورة ولا نص بيتحفظ أو بيتبعت لأي حد. تقدر تقفلها في أي وقت من إعدادات الموبايل.',
          style: TextStyle(height: 1.7),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('مش دلوقتي')),
          FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('موافق، افتح الإعدادات')),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await ScreenGuard.configure(watchedPackages: ScreenGuard.defaultWatched);
      await ScreenGuard.openAccessibilitySettings();
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final v = _view;
    final edition = EditionInfo.current;
    return ListView(padding: const EdgeInsets.all(16), children: [
      const Text('الحماية', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w800, color: HisnColors.brown)),
      const SizedBox(height: 12),
      _Card(
        title: 'Screen Guard',
        trailing: Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
          decoration: BoxDecoration(color: v.$2, borderRadius: BorderRadius.circular(20)),
          child: Text(v.$1, style: TextStyle(color: v.$3, fontWeight: FontWeight.w700, fontSize: 13)),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(v.$4, style: const TextStyle(color: HisnColors.muted, height: 1.6)),
          const SizedBox(height: 6),
          const Text('بيقفل بعد ما الصورة تظهر بحوالي ثانية. الحجب قبل الظهور بييجي من فلتر المواقع (الخطوة الجاية).',
              style: TextStyle(color: HisnColors.muted, fontSize: 12, height: 1.6)),
          if (blocksToday > 0) Padding(padding: const EdgeInsets.only(top: 8), child: Text('اتقفل $blocksToday مرة من ساعة ما فتحت التطبيق.')),
          const SizedBox(height: 12),
          Row(children: [
            if (status == 'off') FilledButton(onPressed: _enable, child: const Text('شغّل Screen Guard')),
            if (status != 'off') OutlinedButton(onPressed: () => ScreenGuard.openAccessibilitySettings(), child: const Text('إعدادات إمكانية الوصول')),
            const SizedBox(width: 8),
            TextButton(onPressed: _refresh, child: const Text('تحديث')),
          ]),
        ]),
      ),
      const SizedBox(height: 16),
      _Card(
        title: 'من حقك',
        child: const Text(
          'تقدر تمسح حصن أو تقفل أي حماية من إعدادات الموبايل في أي وقت. «الإعدادات القوية» (قريب) بتأخّر إيقاف الحماية من جوه حصن بس، علشان تفكر قبل ما تتسرع.',
          style: TextStyle(color: HisnColors.muted, height: 1.6),
        ),
      ),
      const SizedBox(height: 12),
      Text(edition.isPlay ? 'نسخة Google Play' : 'نسخة GitHub (حصن+)', style: const TextStyle(color: HisnColors.muted, fontSize: 12)),
    ]);
  }
}

// ---------- shared card ----------
class _Card extends StatelessWidget {
  const _Card({required this.title, required this.child, this.trailing});
  final String title;
  final Widget child;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(color: HisnColors.card, borderRadius: BorderRadius.circular(16), border: Border.all(color: HisnColors.border)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text(title, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700, color: HisnColors.brown))),
          if (trailing != null) trailing!,
        ]),
        const SizedBox(height: 10),
        child,
      ]),
    );
  }
}
