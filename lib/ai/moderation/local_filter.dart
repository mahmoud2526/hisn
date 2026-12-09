// Hisn — on-device text filter for the community chat (runs before sending).
// Mirrors server/src/localFilter.js; keep both in sync (server tests cover the rules).

class LocalCheck {
  final bool allowed;
  final String? reason; // empty | too_long | link | phone | bad_word
  const LocalCheck(this.allowed, this.reason);
}

class LocalFilter {
  LocalFilter(List<String> words) : _words = compile(words);

  final List<String> _words;

  static final _tashkeel = RegExp('[ؐ-ًؚ-ٰٟۖ-ۭ]');
  static final _zeroWidth = RegExp('[​-‏‪-‮⁦-⁩﻿]');
  static const _leet = {'0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', r'$': 's'};

  static String toLatinDigits(String s) {
    final b = StringBuffer();
    for (final r in s.runes) {
      if (r >= 0x0660 && r <= 0x0669) {
        b.writeCharCode(0x30 + r - 0x0660);
      } else if (r >= 0x06F0 && r <= 0x06F9) {
        b.writeCharCode(0x30 + r - 0x06F0);
      } else {
        b.writeCharCode(r);
      }
    }
    return b.toString();
  }

  static String normalize(String text) {
    return toLatinDigits(text)
        .toLowerCase()
        .replaceAll(_zeroWidth, '')
        .replaceAll(_tashkeel, '')
        .replaceAll('ـ', '')
        .replaceAll(RegExp('[أإآٱ]'), 'ا')
        .replaceAll('ى', 'ي')
        .replaceAll('ة', 'ه')
        .replaceAll('ؤ', 'و')
        .replaceAll('ئ', 'ي');
  }

  static String _collapse(String s) => s.replaceAllMapped(RegExp(r'(.)\1+'), (m) => m[1]!);

  static String squeeze(String text) {
    final mapped = normalize(text).split('').map((c) => _leet[c] ?? c).join();
    return _collapse(mapped.replaceAll(RegExp('[^a-zء-ي]'), ''));
  }

  static List<String> compile(List<String> words) =>
      words.map(squeeze).where((w) => w.length >= 2).toSet().toList();

  static List<String> tokens(String text) {
    final raw = normalize(text).split(RegExp(r'\s+')).map(squeeze).where((t) => t.isNotEmpty);
    final out = <String>[];
    var run = '';
    for (final t in raw) {
      if (t.length == 1) {
        run += t;
        continue;
      }
      if (run.isNotEmpty) {
        out.add(_collapse(run));
        run = '';
      }
      out.add(t);
    }
    if (run.isNotEmpty) out.add(_collapse(run));
    return out;
  }

  static final _link = RegExp(
      r'(https?://|www\.|\b[a-z0-9-]+\.(com|net|org|me|io|ly|link|app|gg|xyz|co|tv)\b|t\.me/|wa\.me/)',
      caseSensitive: false);
  static final _dotWord = RegExp(r'(dot\s*com|دوت\s*كوم|نقطه\s*كوم)', caseSensitive: false);
  static final _handle = RegExp(r'(^|\s)@[a-z0-9_.]{3,}', caseSensitive: false);

  static bool hasLink(String t) {
    final n = normalize(t);
    return _link.hasMatch(n) || _dotWord.hasMatch(n) || _handle.hasMatch(n);
  }

  static final _contactApps = RegExp(
      r'(واتس|واتساب|تليجرام|تلجرام|تيليجرام|سناب|انستا|انستجرام|whats\s*app|whatsapp|telegram|snap\s*chat|snapchat|insta(gram)?|kik|discord)',
      caseSensitive: false);

  static bool mentionsContactApp(String t) => _contactApps.hasMatch(normalize(t));

  // An app name alone is fine («مسحت واتساب عشان أركز»); only a request to talk outside Hisn is blocked.
  // Same as asksForContact in server/src/localFilter.js.
  static final _contactAsk = RegExp(
      r'(كلمني|كلميني|كلمنى|ابعتلي|ابعتيلي|ابعتلى|ضيفني|ضيفيني|اضيفك|ضيفك|رقمي|رقمك|حسابي|حسابك|يوزري|يوزرك|اكلمك|نكلم بعض|نتكلم|تعالي|تعالى|خش|ادخل|كلم|راسلني|راسليني|add me|dm me|text me|message me|hit me up|my (id|user|account|handle|number)|your (id|user|account|handle|number)|on (snap|insta|telegram|whatsapp|discord|kik))',
      caseSensitive: false);

  static bool asksForContact(String t) {
    final n = normalize(t);
    return _contactApps.hasMatch(n) && _contactAsk.hasMatch(n);
  }

  static bool hasPhone(String t) =>
      RegExp(r'\d{7,}').hasMatch(toLatinDigits(t).replaceAll(RegExp(r'[\s\-–—.()+]'), ''));

  // Same list as CRISIS_RE in server/src/localFilter.js (tested there).
  static final _crisis = RegExp(
      r"(انتحر|انتحار|اقتل نفسي|اموت نفسي|انهي حياتي|اذي نفسي|اريد ان اموت|نفسي اموت|(عايز|عاوز|عايزه|عاوزه) اموت"
      r"|(مش|مبقتش|مبقيتش|ما بقتش|مابقتش|مش بقيت) (عايز|عاوز|عايزه|عاوزه) (اعيش|اكمل حياتي|افضل عايش|افضل عايشه)"
      r"|تعبت من (الحياه|حياتي|الدنيا)|ملوش لازمه اعيش|مالوش لازمه اعيش"
      r"|suicid|kill myself|end my life|want to die|hurt myself|self harm|(don'?t|do not) want to (live|be alive)|no reason to live)",
      caseSensitive: false);

  static bool isCrisis(String t) => _crisis.hasMatch(normalize(t));

  String? findBadWord(String text) {
    final s = squeeze(text);
    final toks = tokens(text);
    for (final w in _words) {
      if (w.length <= 3) {
        if (toks.contains(w)) return w;
      } else if (s.contains(w)) {
        return w;
      }
    }
    return null;
  }

  LocalCheck check(String text, {int maxLength = 500}) {
    final t = text.trim();
    if (t.isEmpty) return const LocalCheck(false, 'empty');
    if (t.length > maxLength) return const LocalCheck(false, 'too_long');
    if (hasLink(t)) return const LocalCheck(false, 'link');
    if (hasPhone(t)) return const LocalCheck(false, 'phone');
    if (findBadWord(t) != null) return const LocalCheck(false, 'bad_word');
    return const LocalCheck(true, null);
  }
}
