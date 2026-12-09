// The Hisn helper: ready-made replies that branch on what the user needs. Fully on the phone and
// offline: nothing is sent anywhere, and the conversation is kept in memory only.
// Branches: urge right now, guilt after a slip, needs encouragement, needs a practical plan,
// feelings (bored / lonely / sad / tired), questions about the app, and crisis (always first).
// Texts are Arabic (Egyptian); move them to ARB files for the 10 languages.
import '../moderation/local_filter.dart';
import 'helper_knowledge.dart';

enum HelperFlow { start, urge, slip, encourage, plan, feeling, app, crisis }

/// A quick-reply button under the helper's message. [action] asks the app to open something.
class HelperChip {
  final String id;
  final String label;
  final String? action; // breathing | slip_analysis | group_chat | blocked_screen | night_mode
  const HelperChip(this.id, this.label, {this.action});
}

class HelperTurn {
  final String text;
  final List<HelperChip> chips;
  final bool crisis; // show the helpline card
  final HelperFlow flow;
  const HelperTurn(this.text, {this.chips = const [], this.crisis = false, this.flow = HelperFlow.start});
}

class ScriptedHelper {
  ScriptedHelper({this.religious = false, this.streakDays, this.riskyTime});

  final bool religious; // the user chose the Islamic style
  final int? streakDays;
  final String? riskyTime; // e.g. "بعد 12 بالليل", from the risky-time card
  HelperFlow flow = HelperFlow.start;
  int _encourageIndex = 0;

  static const crisisAr =
      'أنا سامعك، واللي بتحس بيه مهم. من فضلك كلّم حد قريب منك دلوقتي، أو خط المساعدة في بلدك. لو في خطر فوري اتصل بالطوارئ. أنا معاك.';

  static const _menu = [
    HelperChip('urge', 'عندي رغبة دلوقتي'),
    HelperChip('slip', 'حصلت زلة'),
    HelperChip('encourage', 'محتاج تشجيع'),
    HelperChip('plan', 'محتاج خطة'),
  ];

  HelperTurn start() => HelperTurn(
        'أهلًا، أنا مساعد حصن. كلامنا بيفضل على موبايلك ومش بيتبعت لأي حد. إيه اللي محتاجه دلوقتي؟',
        chips: _menu,
      );

  /// Free text from the user.
  HelperTurn onText(String text) {
    final t = text.trim();
    if (LocalFilter.isCrisis(t)) return _crisis();
    final s = LocalFilter.normalize(t);
    bool has(List<String> ws) => ws.any(s.contains);
    if (has(['رغب', 'urge', 'هيجان', 'مش قادر امسك', 'هضعف', 'هقع', 'عايز اتفرج', 'شهوه'])) return _go(HelperFlow.urge, 0);
    if (has(['زل', 'وقعت', 'رجعت', 'relapse', 'slip', 'ضعفت', 'غلطت'])) return _go(HelperFlow.slip, 0);
    if (has(['شجع', 'تشجيع', 'محبط', 'يأس', 'ياس', 'مش هقدر', 'motivat'])) return _go(HelperFlow.encourage, 0);
    if (has(['خطه', 'اعمل ايه', 'ابدا منين', 'plan', 'نصيحه', 'ازاي ابطل'])) return _go(HelperFlow.plan, 0);
    if (has(['ملل', 'زهق', 'فاضي', 'bored', 'وحيد', 'وحده', 'lonely', 'تعب', 'تعبان', 'ضيق', 'زعلان', 'حزين', 'مخنوق', 'قلق', 'توتر', 'غضبان', 'متضايق'])) {
      return _feeling(s);
    }
    final facts = HelperKnowledge.pick(t, max: 1);
    if (facts.isNotEmpty && has(['ازاي', 'فين', 'ايه هو', 'ايه هي', 'how', 'where', 'اقفل', 'افتح', 'اغير', 'مجموعه', 'حصن', 'اعدادات'])) {
      flow = HelperFlow.app;
      return HelperTurn(facts.first, chips: _menu, flow: HelperFlow.app);
    }
    if (RegExp(r'(السلام|اهلا|مرحب|ازيك|hi|hello|hey)').hasMatch(s)) {
      return const HelperTurn('أهلًا بيك. يومك ماشي إزاي؟', chips: _menu);
    }
    return const HelperTurn('فهمتك. اختار أقرب حاجة للي إنت فيه، أو احكي لي أكتر.', chips: _menu);
  }

  /// A quick-reply button was pressed.
  HelperTurn onChip(String id) {
    switch (id) {
      case 'urge':
        return _go(HelperFlow.urge, 0);
      case 'slip':
        return _go(HelperFlow.slip, 0);
      case 'encourage':
        return _go(HelperFlow.encourage, 0);
      case 'plan':
        return _go(HelperFlow.plan, 0);
      case 'urge_done':
        return _go(HelperFlow.urge, 1);
      case 'urge_less':
        return HelperTurn('برافو. كده إنت عدّيت موجة كاملة، وكل مرة بتعدّيها المرة الجاية بتبقى أسهل.${_streakLine()}',
            chips: _menu, flow: HelperFlow.urge);
      case 'urge_same':
      case 'urge_more':
        return const HelperTurn(
          'تمام، خليك معايا. اعمل الحاجتين دول دلوقتي: سيب الموبايل في أوضة تانية 10 دقايق، وابعت لمجموعتك «محتاج دعم» من غير أي تفاصيل. الرغبة بتنزل لوحدها لو ما اتنفذتش.',
          chips: [HelperChip('group', 'ابعت لمجموعتي', action: 'group_chat'), HelperChip('breath', 'تمرين التنفس', action: 'breathing'), HelperChip('urge_done', 'رجعت')],
          flow: HelperFlow.urge,
        );
      case 'slip_cheer':
        return _go(HelperFlow.encourage, 0);
      case 'more':
        return _go(HelperFlow.encourage, 1);
      case 'move':
      case 'breath':
      case 'group':
        // the app already opened the screen for [action]; when the user comes back:
        return flow == HelperFlow.urge ? _go(HelperFlow.urge, 1) : const HelperTurn('رجعت؟ تحب نكمّل في إيه؟', chips: _menu);
      default:
        return start();
    }
  }

  HelperTurn _go(HelperFlow f, int step) {
    flow = f;
    switch (f) {
      case HelperFlow.urge:
        if (step == 0) {
          return const HelperTurn(
            'الرغبة دلوقتي في عزّها، وغالبًا بتهدى خلال 10 لـ 20 دقيقة لو ما اتنفذتش. نعدّيها سوا: اختار حاجة واحدة واعملها حالًا.',
            chips: [
              HelperChip('breath', 'تمرين تنفس 60 ثانية', action: 'breathing'),
              HelperChip('move', 'قوم غيّر مكانك واشرب مية'),
              HelperChip('group', 'ابعت لمجموعتي', action: 'group_chat'),
              HelperChip('urge_done', 'عملت حاجة منهم'),
            ],
            flow: HelperFlow.urge,
          );
        }
        return const HelperTurn('الرغبة دلوقتي عاملة إزاي؟',
            chips: [HelperChip('urge_less', 'أقل'), HelperChip('urge_same', 'زي ما هي'), HelperChip('urge_more', 'أكتر')], flow: HelperFlow.urge);
      case HelperFlow.slip:
        return HelperTurn(
          'الزلة مش نهاية الطريق، وأيامك النضيفة كلها محفوظة. جلد الذات بيقرّب الزلة الجاية مش بيبعدها. '
          '${religious ? 'وربنا بيفرح بتوبة عبده، فارجع وكمّل. ' : ''}'
          'الأهم دلوقتي: إيه اللي حصل قبلها بساعة؟',
          chips: const [
            HelperChip('analysis', 'نحلل اللي حصل (3 أسئلة)', action: 'slip_analysis'),
            HelperChip('slip_cheer', 'محتاج كلمة تشجيع'),
            HelperChip('plan', 'خطة للنهارده'),
          ],
          flow: HelperFlow.slip,
        );
      case HelperFlow.encourage:
        final lines = religious ? _encourageReligious : _encourage;
        if (step > 0) _encourageIndex++;
        final line = lines[_encourageIndex % lines.length];
        return HelperTurn('$line${_streakLine()}',
            chips: const [HelperChip('more', 'كمان'), HelperChip('plan', 'محتاج خطة عملية')], flow: HelperFlow.encourage);
      case HelperFlow.plan:
        final when = riskyTime ?? 'بالليل';
        return HelperTurn(
          'خطة صغيرة للنهارده:\n'
          '1. وقتك الأصعب $when: الموبايل برّه الأوضة قبلها بنص ساعة.\n'
          '2. جهّز بديل واحد جاهز (مشي، مكالمة، دُش، ${religious ? 'وضوء وركعتين، ' : ''}أي حاجة تشغلك 10 دقايق).\n'
          '3. لو الرغبة جت: «لو حسيت بيها، هقوم من مكاني على طول».\n'
          'تحب أشغّل الوضع الليلي في وقتك الأصعب؟',
          chips: const [HelperChip('night', 'شغّل الوضع الليلي', action: 'night_mode'), HelperChip('menu', 'تمام')],
          flow: HelperFlow.plan,
        );
      default:
        return start();
    }
  }

  HelperTurn _feeling(String s) {
    flow = HelperFlow.feeling;
    bool has(List<String> ws) => ws.any(s.contains);
    String text;
    if (has(['ملل', 'زهق', 'فاضي', 'bored'])) {
      text = 'الملل من أشهر المحفزات. اختار حاجة صغيرة 10 دقايق: مشي، مكالمة، أو ترتيب حاجة حواليك.';
    } else if (has(['وحيد', 'وحده', 'lonely'])) {
      text = 'الوحدة تقيلة، بس إنت مش لوحدك. ابعت لمجموعتك كلمة، حتى لو «صباح الخير» بس.';
    } else if (has(['تعب', 'تعبان'])) {
      text = 'التعب بيضعّف أي حد. لو تقدر تنام بدري النهارده، ده أقوى حاجة تعملها للرغبة بكرة.';
    } else {
      text = 'واضح إن اليوم تقيل عليك. خد نفس معايا: 4 ثواني شهيق، 4 حبس، 6 زفير. وقبل أي قرار اسأل نفسك: جعان؟ متضايق؟ وحيد؟ تعبان؟';
    }
    return HelperTurn(text,
        chips: const [HelperChip('breath', 'تمرين التنفس', action: 'breathing'), HelperChip('group', 'ابعت لمجموعتي', action: 'group_chat'), HelperChip('menu', 'حاجة تانية')],
        flow: HelperFlow.feeling);
  }

  HelperTurn _crisis() {
    flow = HelperFlow.crisis;
    return const HelperTurn(crisisAr, crisis: true, flow: HelperFlow.crisis);
  }

  String _streakLine() {
    final d = streakDays;
    if (d == null || d < 1) return '';
    return '\nإنت في يومك رقم $d، ودي مش حاجة صغيرة.';
  }

  static const _encourage = [
    'إنت مش بتحارب لوحدك، وكل يوم نضيف بيبني فيك حاجة.',
    'مش لازم تكسب الأسبوع كله. اكسب الساعة دي بس.',
    'الرغبة إحساس مش أمر. بتيجي وبتمشي، وإنت اللي بتقرر.',
    'افتكر ليه بدأت. اللي بدأ عشانه لسه مستاهل.',
    'المخ بيتعلّم من جديد مع البعد، وكل يوم بيبقى أسهل من اللي قبله.',
  ];

  static const _encourageReligious = [
    '«ومن يتقِ الله يجعل له مخرجًا». كل مرة بتقاوم فيها، ربنا شايفها.',
    'الصبر ساعة، وأجره كبير. اكسب الساعة دي بس.',
    'ربنا بيحب عبده اللي بيرجع له كل مرة، فما تيأسش من نفسك.',
    'افتكر ليه بدأت: لنفسك ولدينك وللناس اللي بتحبهم.',
    'استعين بالله وقول «لا حول ولا قوة إلا بالله»، وقوم من مكانك.',
  ];
}
