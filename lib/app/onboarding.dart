// First-run setup (design board Onboarding): terms → about you → filter level → who guards with you →
// commitment → ready (turns on the website filter). The account step comes with Firebase.
// Running it again can only tighten (HisnPrefs.saveSetup).
import 'dart:math';

import 'package:flutter/material.dart';

import '../ai/moderation/local_filter.dart';
import '../ai/moderation/name_rules.dart';
import '../ai/moderation/text_classifier.dart';
import '../core/prefs.dart';
import '../protection/web_filter.dart';
import 'hisn_app.dart' show HisnColors;
import 'logo.dart';

class OnboardingScreen extends StatefulWidget {
  const OnboardingScreen({super.key, required this.onDone});
  final VoidCallback onDone;
  @override
  State<OnboardingScreen> createState() => _OnboardingScreenState();
}

class _OnboardingScreenState extends State<OnboardingScreen> {
  static const steps = ['terms', 'about', 'filter', 'mode', 'commit', 'ready'];
  int step = 0;
  bool agree = false;
  final nameCtl = TextEditingController();
  String? gender;
  String style = 'motivational';
  String level = 'max';
  String mode = 'solo';
  int days = 30;
  String? error;
  bool starting = false;

  static const terms = [
    ('حصن بيعمل إيه', 'بيحجب المحتوى الإباحي بفلتر مواقع (VPN محلي على موبايلك بيشوف أسماء المواقع بس)، وحارس شاشة بيفحص اللي على الشاشة جوه التطبيقات اللي تختارها، وبيساعدك بمتابعة يومية ومساعد ومجموعة بتشجعك.'),
    ('خصوصيتك', 'صور الشاشة بتتفحص على موبايلك ومش بتتحفظ ولا بتخرج منه. سجل أيامك وإجابات تحليل الزلة على موبايلك بس. المساعد شغال على موبايلك من غير نت. أسماء المواقع بتتسأل لـ DNS عائلي (Cloudflare for Families) علشان يحجب الإباحي. مجموعتك بتشوف اسمك المستعار وعدد أيامك وطلبات التخفيف بس.'),
    ('الصلاحيات', 'هنطلب: VPN (لفلتر المواقع)، وإمكانية الوصول (لحارس الشاشة). كل صلاحية بنشرحها قبل ما تديها: بتعمل إيه، وبتشوف إيه، وإيه اللي بيخرج من الموبايل، وتقدر ترفض.'),
    ('قواعد القفل', 'التشديد فوري. التخفيف من جوه حصن بموافقة مجموعتك، أو انتظار 10 دقايق لو لوحدك، والإيقاف دايمًا مؤقت. ده تأخير مش قفل: من حقك تمسح حصن أو تقفل الحماية من إعدادات الموبايل في أي وقت. تطبيقات +18 والمواعدة وشات الغرباء مقفولة للأبد جوه الفلتر.'),
    ('المجموعات والتشجيع', 'مفيش شات عام. الكلام جوه حصنك أو جروبك بس، للبالغين 18+ ومن نفس النوع، بأسماء مستعارة، نص بس. ممنوع الأرقام والروابط وطلب التواصل برّه حصن والإساءة. الإنذار من المشرف بس، والإنذار التاني إيقاف عن الكلام. التشجيع برسايل جاهزة من غير أسماء.'),
    ('مهم', 'حصن مش علاج طبي ولا بديل عن مختص. لو حسيت بخطر على نفسك، كلّم الطوارئ أو خط المساعدة في بلدك فورًا.'),
  ];

  static final _rules = NameRules(LocalFilter(const []), CombinedClassifier(ClassifierLists(ClassifierLists.starter)));

  String? _nameError(String nm) {
    final len = nm.characters.length;
    if (nm.isEmpty) return 'اكتب اسم، أو دوس «اقترح اسم».';
    if (len < 8) return 'الاسم لازم يكون 8 حروف على الأقل (فاضل ${8 - len}).';
    if (len > 20) return 'أقصى حاجة 20 حرف.';
    final r = _rules.check(nm);
    if (r.ok) return null;
    return switch (r.reason) {
      'chars' => 'استخدم حروف وأرقام و _ بس.',
      'contact' => 'مينفعش رقم أو حساب تواصل في الاسم.',
      'reserved' => 'الاسم ده محجوز، مينفعش يشبه حصن أو المشرفين.',
      'bad_word' => 'الاسم ده فيه كلمة مش مناسبة. اختار اسم تاني.',
      _ => 'الاسم ده مينفعش.',
    };
  }

  String _randomName() {
    const m = ['صقر', 'فارس', 'جبل', 'نسر', 'ليث', 'سهم', 'رعد', 'بحر', 'درع', 'نجم'];
    const f = ['نسمة', 'غيمة', 'زهرة', 'نجمة', 'وردة', 'لؤلؤة', 'فراشة', 'سحابة', 'ياسمينة', 'موجة'];
    const tail = ['الصبر', 'الفجر', 'الأمل', 'الهدوء', 'العزم', 'النور', 'الثبات', 'السلام', 'اليقين', 'الصباح'];
    final r = Random();
    final a = gender == 'f' ? f : m;
    return '${a[r.nextInt(a.length)]}_${tail[r.nextInt(tail.length)]}_${10 + r.nextInt(990)}';
  }

  String? _validate(String cur) {
    if (cur == 'terms' && !agree) return 'لازم توافق على الشروط علشان نكمّل.';
    if (cur == 'about') {
      final e = _nameError(nameCtl.text.trim());
      if (e != null) return e;
      if (gender == null) return 'اختار النوع.';
    }
    return null;
  }

  void _next() {
    final e = _validate(steps[step]);
    if (e != null) return setState(() => error = e);
    setState(() {
      error = null;
      step = min(steps.length - 1, step + 1);
    });
  }

  Future<void> _start() async {
    setState(() => starting = true);
    await HisnPrefs.I.saveSetup(
        name: nameCtl.text.trim(), gender: gender ?? 'm', style: style, level: level, mode: mode, commitDays: days);
    // Android shows its own VPN request; if the person refuses, Home still opens and Protection says the filter is off.
    try {
      await WebFilter.start();
    } catch (_) {}
    if (mounted) widget.onDone();
  }

  String _date(DateTime d) {
    const months = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
    return '${d.day} ${months[d.month - 1]} ${d.year}';
  }

  @override
  Widget build(BuildContext context) {
    final cur = steps[step];
    return Scaffold(
      backgroundColor: HisnColors.bg,
      body: SafeArea(
        child: Column(children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
            child: Row(children: [
              if (step > 0)
                IconButton(onPressed: () => setState(() { step--; error = null; }), icon: const Icon(Icons.arrow_forward), tooltip: 'رجوع')
              else
                const SizedBox(width: 48),
              Expanded(
                child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                  for (var i = 0; i < steps.length; i++)
                    Container(
                      width: 22, height: 5, margin: const EdgeInsets.symmetric(horizontal: 2),
                      decoration: BoxDecoration(color: i <= step ? HisnColors.brown : HisnColors.border, borderRadius: BorderRadius.circular(3)),
                    ),
                ]),
              ),
              SizedBox(width: 48, child: Text('${step + 1}/${steps.length}', textAlign: TextAlign.center, style: const TextStyle(color: HisnColors.muted))),
            ]),
          ),
          Expanded(child: ListView(padding: const EdgeInsets.all(16), children: _body(cur))),
          if (error != null)
            Padding(padding: const EdgeInsets.symmetric(horizontal: 16), child: Text(error!, style: const TextStyle(color: Color(0xFFA11D12)))),
          Padding(
            padding: const EdgeInsets.all(16),
            child: SizedBox(
              width: double.infinity,
              height: 52,
              child: FilledButton(
                style: FilledButton.styleFrom(
                  backgroundColor: cur == 'terms' && !agree ? const Color(0xFFB09A86) : HisnColors.action,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                ),
                onPressed: starting ? null : (cur == 'ready' ? _start : _next),
                child: Text(cur == 'terms' ? 'موافق ونكمّل' : (cur == 'ready' ? 'ابدأ الحماية' : 'التالي'),
                    style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
              ),
            ),
          ),
        ]),
      ),
    );
  }

  List<Widget> _body(String cur) {
    switch (cur) {
      case 'terms':
        return [
          const Center(child: HisnLogo(scale: .6)),
          const _H('أهلًا بيك في حصن'),
          const _P('قبل ما نبدأ، اقرا الشروط والتعليمات دي. هي مهمة علشان تعرف حصن بيعمل إيه وبيحميك إزاي.'),
          for (final t in terms) _Box(title: t.$1, child: _P(t.$2)),
          const SizedBox(height: 8),
          InkWell(
            onTap: () => setState(() { agree = !agree; error = null; }),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Checkbox(value: agree, activeColor: HisnColors.action, onChanged: (v) => setState(() { agree = v ?? false; error = null; })),
              const Expanded(child: _P('قرأت ووافقت على الشروط وسياسة الخصوصية، وعمري 18 سنة أو أكتر (أو بإشراف ولي أمري).')),
            ]),
          ),
        ];
      case 'about':
        final nm = nameCtl.text.trim();
        final nameErr = nm.isEmpty ? null : _nameError(nm);
        return [
          const _H('عرّفنا بيك'),
          const _L('اسمك الظاهر (اسم مستعار أحسن)'),
          Row(children: [
            Expanded(
              child: TextField(
                controller: nameCtl,
                onChanged: (_) => setState(() => error = null),
                decoration: _input(nameErr != null),
              ),
            ),
            const SizedBox(width: 8),
            OutlinedButton(onPressed: () => setState(() { nameCtl.text = _randomName(); error = null; }), child: const Text('اقترح اسم')),
          ]),
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Text(
              nm.isEmpty ? 'من 8 لـ 20 حرف، أو دوس «اقترح اسم».' : (nameErr ?? 'الاسم مناسب ✓'),
              style: TextStyle(fontSize: 13, color: nm.isEmpty ? HisnColors.muted : (nameErr != null ? const Color(0xFFA11D12) : const Color(0xFF24635F))),
            ),
          ),
          const SizedBox(height: 18),
          const _L('النوع'),
          Wrap(spacing: 8, children: [
            _chip('ولد', gender == 'm', () => setState(() { gender = 'm'; error = null; })),
            _chip('بنت', gender == 'f', () => setState(() { gender = 'f'; error = null; })),
          ]),
          const _P('النوع بيحدد المجموعات اللي هتدخلها (شباب مع شباب، وبنات مع بنات).'),
          const SizedBox(height: 18),
          const _L('أسلوب الرسائل'),
          _card('تحفيزي', 'رسائل تشجيع ونصايح', style == 'motivational', () => setState(() => style = 'motivational')),
          _card('ديني (إسلامي)', 'قرآن وأحاديث وأذكار مع التشجيع', style == 'religious', () => setState(() => style = 'religious')),
        ];
      case 'filter':
        return [
          const _H('اختار مستوى الفلتر'),
          const _P('تقدر تشدّده بعد كده في أي وقت. التخفيف بس هو اللي محتاج موافقة أو انتظار.'),
          _card('أساسي', 'فلتر المواقع + البحث الآمن + الفئات المقفولة للأبد.', level == 'basic', () => setState(() => level = 'basic')),
          _card('قوي', 'الأساسي + حارس الشاشة + الوضع الليلي للسوشيال.', level == 'strong', () => setState(() => level = 'strong')),
          _card('أقصى حماية', 'كل حاجة: فلتر، حارس الشاشة، الوضع الليلي، وقفل التطبيقات.', level == 'max', () => setState(() => level = 'max'), badge: 'ننصح بيه'),
        ];
      case 'mode':
        final fem = gender == 'f';
        return [
          const _H('مين يحرس معاك؟'),
          const _P('ده نوع الحماية: مين اللي بيوافق لما تحب تخفف حاجة.'),
          _card('لوحدك', 'مفيش حد بيوافق؛ أي تخفيف بيستنى 10 دقايق فيها نصايح${style == 'religious' ? ' واستغفار' : ''}، وبعدها بنسألك تاني.', mode == 'solo', () => setState(() => mode = 'solo')),
          _card('انضم لحصن', 'مجموعة ${fem ? 'بنات' : 'شباب'} من حوالين العالم (لحد 30). الحصن بيوافق على التخفيف وبتشجعوا بعض. (بيشتغل مع الحسابات في التحديث الجاي)', mode == 'fort', () => setState(() => mode = 'fort')),
          _card('جروب خاص', 'اعمل جروب لناس تعرفهم وابعتلهم الكود. أعضاؤه هم اللي بيوافقوا. (بيشتغل مع الحسابات في التحديث الجاي)', mode == 'private', () => setState(() => mode = 'private')),
        ];
      case 'commit':
        return [
          const _H('مدة الالتزام'),
          const _P('طول المدة دي الحماية مقفولة ومفيش إيقاف من جوه حصن، لا بموافقة ولا بانتظار. فيه باب طوارئ واحد بس: انتظار 10 دقايق.'),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final d in const [15, 30, 60, 90]) _chip('$d يوم', days == d, () => setState(() => days = d)),
          ]),
          const SizedBox(height: 12),
          _P('التزامك هيخلص يوم ${_date(DateTime.now().add(Duration(days: days)))}. وقتها هنسألك تجدده.'),
        ];
      default: // ready
        const levelNames = {'basic': 'أساسي', 'strong': 'قوي', 'max': 'أقصى حماية'};
        const modeNames = {'solo': 'لوحدك', 'fort': 'انضم لحصن', 'private': 'جروب خاص'};
        final rows = [
          ('الاسم', '${nameCtl.text.trim()} · ${gender == 'f' ? 'بنت' : 'ولد'}'),
          ('أسلوب الرسائل', style == 'religious' ? 'ديني (إسلامي)' : 'تحفيزي'),
          ('الفلتر', levelNames[level]!),
          ('الحماية', modeNames[mode]!),
          ('الالتزام', '$days يوم · لحد ${_date(DateTime.now().add(Duration(days: days)))}'),
        ];
        return [
          const _H('كله جاهز'),
          _Box(
            title: 'اختياراتك',
            child: Column(children: [
              for (final r in rows)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(children: [
                    SizedBox(width: 110, child: Text(r.$1, style: const TextStyle(color: HisnColors.muted))),
                    Expanded(child: Text(r.$2, style: const TextStyle(fontWeight: FontWeight.w600, color: HisnColors.text))),
                  ]),
                ),
            ]),
          ),
          const _Box(
            title: 'صلاحية الـ VPN',
            child: _P('لما تدوس «ابدأ الحماية» أندرويد هيسألك توافق على VPN باسم «حصن». ده VPN على موبايلك بس: بيشوف أسماء المواقع علشان يحجب الإباحي ويفرض البحث الآمن، ومش بيشوف الصفحات ولا بيبعت حاجة لينا. تقدر توقفه من إعدادات الموبايل في أي وقت.'),
          ),
        ];
    }
  }

  InputDecoration _input(bool bad) => InputDecoration(
        filled: true,
        fillColor: HisnColors.card,
        hintText: 'مثلًا: صقر_العزم_27',
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
        enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: bad ? const Color(0xFFA11D12) : const Color(0xFFD6C3A6))),
      );

  Widget _chip(String label, bool on, VoidCallback tap) => ChoiceChip(
        label: Text(label),
        selected: on,
        onSelected: (_) => tap(),
        selectedColor: HisnColors.brown,
        backgroundColor: HisnColors.card,
        labelStyle: TextStyle(color: on ? Colors.white : HisnColors.text, fontWeight: FontWeight.w600),
        showCheckmark: false,
        side: BorderSide(color: on ? HisnColors.brown : HisnColors.border),
      );

  Widget _card(String title, String desc, bool on, VoidCallback tap, {String? badge}) => Padding(
        padding: const EdgeInsets.only(top: 10),
        child: InkWell(
          borderRadius: BorderRadius.circular(14),
          onTap: tap,
          child: Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: on ? const Color(0xFFF1E3CA) : HisnColors.card,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: on ? HisnColors.brown : HisnColors.border, width: on ? 1.5 : 1),
            ),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(child: Text(title, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: HisnColors.text))),
                if (badge != null)
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                    decoration: BoxDecoration(color: HisnColors.tealSoft, borderRadius: BorderRadius.circular(20)),
                    child: Text(badge, style: const TextStyle(fontSize: 12, color: Color(0xFF24635F), fontWeight: FontWeight.w700)),
                  ),
              ]),
              const SizedBox(height: 4),
              Text(desc, style: const TextStyle(color: HisnColors.muted, height: 1.6)),
            ]),
          ),
        ),
      );
}

class _H extends StatelessWidget {
  const _H(this.t);
  final String t;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: 8, bottom: 8),
        child: Text(t, style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w800, color: HisnColors.brown)),
      );
}

class _P extends StatelessWidget {
  const _P(this.t);
  final String t;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Text(t, style: const TextStyle(fontSize: 14, height: 1.7, color: Color(0xFF5C4636))),
      );
}

class _L extends StatelessWidget {
  const _L(this.t);
  final String t;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 6),
        child: Text(t, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: HisnColors.text)),
      );
}

class _Box extends StatelessWidget {
  const _Box({required this.title, required this.child});
  final String title;
  final Widget child;
  @override
  Widget build(BuildContext context) => Container(
        margin: const EdgeInsets.only(top: 10),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(color: HisnColors.card, borderRadius: BorderRadius.circular(14), border: Border.all(color: HisnColors.border)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(title, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: HisnColors.brown)),
          const SizedBox(height: 4),
          child,
        ]),
      );
}
