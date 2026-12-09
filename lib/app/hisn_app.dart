// Hisn app shell (both editions): Splash → first-run setup → 4 tabs. Works without an account:
//   الرئيسية  — days counter, «كيف كان يومك؟», «رسالة اليوم», last 30 days (on the phone only)
//   الحماية   — website filter (local DNS VPN) + Screen Guard, real status from Android
//   المساعد   — the scripted helper (lib/ai/helper), offline
//   الإعدادات — message style, filter, commitment, privacy, setup again (tighten only)
// Groups, encouragement, approvals and accounts come next, after the Firebase project exists.
import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../ai/helper/scripted_helper.dart';
import '../ai/screen_guard/screen_guard.dart';
import '../content/daily_library.dart';
import '../core/edition.dart';
import '../core/prefs.dart';
import '../protection/web_filter.dart';
import 'onboarding.dart';
import 'splash.dart';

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
  await HisnPrefs.load();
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
        textTheme: GoogleFonts.ibmPlexSansArabicTextTheme(),
        colorScheme: ColorScheme.fromSeed(seedColor: HisnColors.brown, primary: HisnColors.brown, surface: HisnColors.bg),
        appBarTheme: const AppBarTheme(backgroundColor: HisnColors.bg, foregroundColor: HisnColors.text, elevation: 0, centerTitle: false),
      ),
      home: RootFlow(extras: extras),
    );
  }
}

/// Splash → setup (first time only) → the app.
class RootFlow extends StatefulWidget {
  const RootFlow({super.key, this.extras = const []});
  final List<Object> extras;
  @override
  State<RootFlow> createState() => _RootFlowState();
}

class _RootFlowState extends State<RootFlow> {
  String phase = 'splash';

  @override
  Widget build(BuildContext context) {
    return switch (phase) {
      'splash' => SplashScreen(onDone: () => setState(() => phase = HisnPrefs.I.onboarded ? 'app' : 'setup')),
      'setup' => OnboardingScreen(onDone: () => setState(() => phase = 'app')),
      _ => HomeShell(extras: widget.extras, onSetupAgain: () => setState(() => phase = 'setup')),
    };
  }
}

class HomeShell extends StatefulWidget {
  const HomeShell({super.key, this.extras = const [], required this.onSetupAgain});
  final List<Object> extras;
  final VoidCallback onSetupAgain;
  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int tab = 0;

  @override
  Widget build(BuildContext context) {
    // not const: switching tabs rebuilds Home and Protection (style or filter may have changed)
    final pages = [DaysPage(), ProtectionPage(), const HelperPage(), SettingsPage(onSetupAgain: widget.onSetupAgain)];
    return Scaffold(
      body: SafeArea(child: IndexedStack(index: tab, children: pages)),
      bottomNavigationBar: NavigationBar(
        backgroundColor: HisnColors.card,
        selectedIndex: tab,
        onDestinationSelected: (i) => setState(() => tab = i),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.home_outlined), selectedIcon: Icon(Icons.home), label: 'الرئيسية'),
          NavigationDestination(icon: Icon(Icons.shield_outlined), selectedIcon: Icon(Icons.shield), label: 'الحماية'),
          NavigationDestination(icon: Icon(Icons.chat_bubble_outline), selectedIcon: Icon(Icons.chat_bubble), label: 'المساعد'),
          NavigationDestination(icon: Icon(Icons.tune_outlined), selectedIcon: Icon(Icons.tune), label: 'الإعدادات'),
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
    final prefs = HisnPrefs.I;
    final total = days.values.where((v) => v != DayLevel.slip).length;
    final end = prefs.commitEnd;
    final left = end == null ? 0 : end.difference(now).inDays + 1;
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Row(children: [
          const Text('حصن', style: TextStyle(fontSize: 28, fontWeight: FontWeight.w800, color: HisnColors.brown)),
          const Spacer(),
          if (prefs.name.isNotEmpty) Text('أهلًا ${prefs.name}', style: const TextStyle(color: HisnColors.muted)),
        ]),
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
        if (end != null && left > 0) ...[
          const SizedBox(height: 10),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            decoration: BoxDecoration(color: HisnColors.tealSoft, borderRadius: BorderRadius.circular(12)),
            child: Text('التزامك: فاضل $left يوم من ${prefs.commitDays}', style: const TextStyle(color: Color(0xFF24635F), fontWeight: FontWeight.w600)),
          ),
        ],
        const SizedBox(height: 16),
        DailyMessageCard(streak: streak, total: total),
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
  bool filterOn = false;
  int filterBlocked = 0;
  bool filterBusy = false;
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
    final f = await WebFilter.status();
    if (mounted) setState(() {
      filterOn = f['running'] == true;
      filterBlocked = (f['blocked'] as num?)?.toInt() ?? 0;
    });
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
        title: 'فلتر المواقع',
        trailing: _pill(filterOn ? 'شغال' : 'متوقف', filterOn),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('VPN على موبايلك بيشوف أسماء المواقع بس: بيحجب المواقع الإباحية، ويفرض البحث الآمن في جوجل ويوتيوب وبينج، وباقي الأسماء بيسألها لـ DNS عائلي بيحجب الإباحي هو كمان. مفيش صفحات بتتشاف ولا حاجة بتتبعت لينا.',
              style: TextStyle(color: HisnColors.muted, height: 1.6)),
          if (filterOn && filterBlocked > 0)
            Padding(padding: const EdgeInsets.only(top: 8), child: Text('اتحجب $filterBlocked موقع من ساعة ما اشتغل.')),
          const SizedBox(height: 12),
          Wrap(spacing: 8, runSpacing: 8, children: [
            if (!filterOn)
              FilledButton(
                onPressed: filterBusy ? null : () async {
                  setState(() => filterBusy = true);
                  try { await WebFilter.start(); } catch (_) {}
                  await Future.delayed(const Duration(milliseconds: 600));
                  filterBusy = false;
                  _refresh();
                },
                child: const Text('شغّل الفلتر'),
              ),
            if (filterOn)
              OutlinedButton(
                onPressed: () => showDialog(
                  context: context,
                  builder: (c) => AlertDialog(
                    title: const Text('خليه مقفول دايمًا'),
                    content: const Text(
                      'من إعدادات الموبايل: VPN ← حصن ← شغّل «VPN دائم التشغيل» (Always-on) و«حظر الاتصالات من غير VPN».\n\nكده الفلتر بيرجع لوحده بعد إعادة التشغيل، والنت مش بيشتغل من غيره. وتقدر تقفلهم من نفس المكان في أي وقت.',
                      style: TextStyle(height: 1.7),
                    ),
                    actions: [
                      TextButton(onPressed: () => Navigator.pop(c), child: const Text('بعدين')),
                      FilledButton(onPressed: () { Navigator.pop(c); WebFilter.openVpnSettings(); }, child: const Text('افتح إعدادات VPN')),
                    ],
                  ),
                ),
                child: const Text('خليه مقفول دايمًا'),
              ),
            TextButton(onPressed: _refresh, child: const Text('تحديث')),
          ]),
        ]),
      ),
      const SizedBox(height: 16),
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

Widget _pill(String text, bool good) => Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(color: good ? HisnColors.tealSoft : const Color(0xFFFDECEA), borderRadius: BorderRadius.circular(20)),
      child: Text(text, style: TextStyle(color: good ? const Color(0xFF24635F) : const Color(0xFFA11D12), fontWeight: FontWeight.w700, fontSize: 13)),
    );

// =====================================================================
// «رسالة اليوم» — motivational lines (+ a fact every 3); verses and hadith only in the Islamic style
// =====================================================================
class DailyMessageCard extends StatefulWidget {
  const DailyMessageCard({super.key, required this.streak, required this.total});
  final int streak;
  final int total;
  @override
  State<DailyMessageCard> createState() => _DailyMessageCardState();
}

class _DailyMessageCardState extends State<DailyMessageCard> {
  int offset = 0;
  bool showExplain = false;

  List<DailyItem> _list() {
    final moti = dailyLibrary.where((m) => m.type == 'moti').toList();
    final facts = dailyLibrary.where((m) => m.type == 'fact').toList();
    final mixed = <DailyItem>[];
    for (var i = 0; i < moti.length; i++) {
      mixed.add(moti[i]);
      if (i % 3 == 2 && i ~/ 3 < facts.length) mixed.add(facts[i ~/ 3]);
    }
    if (!HisnPrefs.I.religious) return mixed;
    final rel = dailyLibrary.where((m) => m.religious).toList();
    final out = <DailyItem>[];
    for (var i = 0; i < (rel.length > mixed.length ? rel.length : mixed.length); i++) {
      if (i < rel.length) out.add(rel[i]);
      if (i < mixed.length) out.add(mixed[i]);
    }
    return out;
  }

  @override
  Widget build(BuildContext context) {
    final list = _list();
    final now = DateTime.now();
    final dayIndex = now.difference(DateTime(now.year)).inDays;
    final m = list[(dayIndex + offset) % list.length];
    final text = m.text.replaceAll('{n}', '${widget.streak}').replaceAll('{total}', '${widget.total}');
    final label = switch (m.type) { 'aya' => 'آية', 'hadith' => 'حديث', 'fact' => 'معلومة عن العادة', _ => 'تحفيز' };
    return _Card(
      title: 'رسالة اليوم',
      trailing: Text(label, style: const TextStyle(color: HisnColors.muted, fontSize: 12)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(text,
            style: TextStyle(
                fontSize: m.type == 'aya' ? 19 : 16, height: 1.9, color: HisnColors.text,
                fontFamily: m.type == 'aya' ? GoogleFonts.amiri().fontFamily : null)),
        if (m.ref.isNotEmpty && m.type != 'fact')
          Padding(padding: const EdgeInsets.only(top: 6), child: Text(m.ref, style: const TextStyle(color: HisnColors.action, fontWeight: FontWeight.w600))),
        if (m.explain != null && showExplain)
          Container(
            margin: const EdgeInsets.only(top: 8),
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(color: const Color(0xFFF1E3CA), borderRadius: BorderRadius.circular(10)),
            child: Text(m.explain!, style: const TextStyle(height: 1.7, color: Color(0xFF5C4636))),
          ),
        const SizedBox(height: 8),
        Row(children: [
          if (m.explain != null)
            TextButton(onPressed: () => setState(() => showExplain = !showExplain), child: Text(showExplain ? 'اخفي الشرح' : 'الشرح')),
          const Spacer(),
          TextButton(onPressed: () => setState(() { offset++; showExplain = false; }), child: const Text('رسالة تانية')),
        ]),
      ]),
    );
  }
}

// =====================================================================
// الإعدادات
// =====================================================================
class SettingsPage extends StatefulWidget {
  const SettingsPage({super.key, required this.onSetupAgain});
  final VoidCallback onSetupAgain;
  @override
  State<SettingsPage> createState() => _SettingsPageState();
}

class _SettingsPageState extends State<SettingsPage> {
  @override
  Widget build(BuildContext context) {
    final p = HisnPrefs.I;
    const levelNames = {'basic': 'أساسي', 'strong': 'قوي', 'max': 'أقصى حماية'};
    const modeNames = {'solo': 'لوحدك', 'fort': 'حصن', 'private': 'جروب خاص'};
    final end = p.commitEnd;
    return ListView(padding: const EdgeInsets.all(16), children: [
      const Text('الإعدادات', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w800, color: HisnColors.brown)),
      const SizedBox(height: 12),
      _Card(
        title: 'الحماية والالتزام',
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          _row('مستوى الفلتر', levelNames[p.level] ?? p.level),
          _row('مين يحرس معاك', modeNames[p.mode] ?? p.mode),
          _row('الالتزام', end == null ? '—' : '${p.commitDays} يوم · لحد ${end.day}/${end.month}/${end.year}'),
          const SizedBox(height: 6),
          const Text('التشديد فوري. التخفيف من جوه حصن بموافقة أو انتظار، ده تأخير مش قفل: من حقك تقفل الحماية من إعدادات الموبايل.',
              style: TextStyle(color: HisnColors.muted, fontSize: 12, height: 1.6)),
        ]),
      ),
      const SizedBox(height: 16),
      _Card(
        title: 'أسلوب الرسائل',
        child: Wrap(spacing: 8, children: [
          for (final s in const [('motivational', 'تحفيزي'), ('religious', 'ديني (إسلامي)')])
            ChoiceChip(
              label: Text(s.$2),
              selected: p.style == s.$1,
              onSelected: (_) async { await p.setStyle(s.$1); setState(() {}); },
            ),
        ]),
      ),
      const SizedBox(height: 16),
      _Card(
        title: 'حماية إضافية من غير أي تطبيق',
        child: const Text(
          'من إعدادات الموبايل ← الشبكة ← Private DNS، اكتب: family.cloudflare-dns.com\nده بيحجب الإباحي على مستوى الموبايل كله، حتى لو الفلتر وقف.',
          style: TextStyle(color: HisnColors.muted, height: 1.7),
        ),
      ),
      const SizedBox(height: 16),
      _Card(
        title: 'الخصوصية',
        child: const Text(
          'سجل أيامك، كلامك مع المساعد، وصور الشاشة اللي بتتفحص: كله على موبايلك بس. الفلتر بيبعت أسماء المواقع لـ DNS عائلي (Cloudflare) علشان يحجب الإباحي، من غير الصفحات.',
          style: TextStyle(color: HisnColors.muted, height: 1.7),
        ),
      ),
      const SizedBox(height: 16),
      OutlinedButton(onPressed: widget.onSetupAgain, child: const Text('اعمل الإعداد تاني (بيشدّد بس)')),
      const SizedBox(height: 8),
      Text(EditionInfo.current.isPlay ? 'نسخة Google Play' : 'نسخة GitHub (حصن+)', style: const TextStyle(color: HisnColors.muted, fontSize: 12)),
    ]);
  }

  Widget _row(String k, String v) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 5),
        child: Row(children: [
          SizedBox(width: 120, child: Text(k, style: const TextStyle(color: HisnColors.muted))),
          Expanded(child: Text(v, style: const TextStyle(fontWeight: FontWeight.w600, color: HisnColors.text))),
        ]),
      );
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
