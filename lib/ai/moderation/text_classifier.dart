// Two separate on-device checks (spec D2): abuse and sexual content. Works offline.
// Phase 1 = rules + word lists. Mirrors server/src/classify.js (the server tests cover the rules:
// test/classify.test.js, including the list of normal recovery talk that must stay allowed).
// Phase 2: a small TFLite model can replace either check behind the same TextClassifier interface.
//
// clear   -> not published, "رسالتك فيها كلام مش مسموح"
// unclear -> not published, "رسالتك ممكن تتفهم غلط، عدّلها"
// Neither gives a warning, and nothing about a blocked message is sent anywhere.
import 'local_filter.dart';

enum CheckLevel { clear, unclear }

class ClassifierResult {
  final String? label; // insult | sexual
  final CheckLevel? level;
  final String? match;
  const ClassifierResult(this.label, this.level, this.match);
  static const none = ClassifierResult(null, null, null);
  bool get blocked => level != null;
}

abstract class TextClassifier {
  ClassifierResult classify(String text);
}

/// Lists come from the server with the blocklist sync (keys abuse_hard, abuse_soft, abuse_directed,
/// sexual_hard, sexual_soft); the starter lists below are used until the first sync.
class ClassifierLists {
  ClassifierLists(Map<String, List<String>> raw) : _c = _compile(raw);
  final Map<String, List<String>> _c;
  List<String> operator [](String k) => _c[k] ?? const [];

  static const starter = <String, List<String>>{
    'abuse_hard': ['غبي', 'حقير', 'زباله', 'واطي', 'متخلف', 'منحط', 'اهبل', 'عبيط', 'stupid', 'idiot', 'moron', 'ghaby', '8aby', 'ahbal'],
    'abuse_soft': ['حمار', 'حيوان', 'كلب', 'بهيم', 'جزمه', 'dog', 'donkey', 'hmar', '7mar', '7ayawan', 'kalb'],
    'abuse_directed': ['فاشل', 'فاشله', 'تافه', 'ضعيف', 'loser', 'weak', 'fashel'],
    'sexual_hard': ['nudes', 'sexting', 'sext', 'نودز', 'سكستنج'],
    'sexual_soft': ['مزه', 'مزز', 'hot girls', 'sexy', 'سكسي'],
  };

  static Map<String, List<String>> _compile(Map<String, List<String>> raw) {
    final out = <String, List<String>>{};
    for (final k in starter.keys) {
      final src = <String>[...starter[k]!, ...(raw[k] ?? const <String>[])];
      out[k] = src
          .map((w) => RegExp('[a-z]', caseSensitive: false).hasMatch(w) && RegExp(r'\d').hasMatch(w)
              ? arabizi(w).replaceAll(' ', '')
              : LocalFilter.squeeze(w))
          .where((w) => w.length >= 2)
          .toSet()
          .toList();
    }
    return out;
  }
}

/// Arabizi form: keep the digits that stand for Arabic letters (2 3 5 6 7 8 9).
String arabizi(String text) => text
    .toLowerCase()
    .replaceAll(RegExp(r'[^a-z0-9\s]'), '')
    .replaceAllMapped(RegExp(r'([a-z0-9])\1+'), (m) => m[1]!);

const _direct = {'انت', 'انتي', 'انتو', 'انتم', 'يا', 'ياض', 'يابني', 'يابت', 'you', 'ur', 'youre', 'u', 'ya', 'enta', 'enty', 'inta', 'inti', 'entu'};
final _requestVerb = RegExp(r'(ابعت|ابعتي|ابعتلي|ابعتيلي|وريني|وريلي|صورلي|صوريلي|عايز اشوف|عاوز اشوف|send|show me|wanna see|ib3at|ab3at|wareny)');
final _requestObj = RegExp(r'(صورك|صورتك|صوركم|فيديو ليكي|فيديو ليك|فيديوهاتك|جسمك|جسمها|pics|nudes|your pic|your photo|your body|sowarek|sowrek|sortek|sortik|gesmek)');

class _Hit {
  final String word;
  final int index;
  const _Hit(this.word, this.index);
}

_Hit? _find(String text, List<String> list) {
  final toks = LocalFilter.tokens(text);
  final az = arabizi(text).split(RegExp(r'\s+')).where((t) => t.isNotEmpty).toList();
  final phrase = LocalFilter.squeeze(text);
  for (final w in list) {
    var idx = toks.indexOf(w);
    if (idx == -1) idx = az.indexOf(w);
    if (idx != -1) return _Hit(w, idx);
    if (w.length >= 5 && phrase.contains(w)) return _Hit(w, -1);
  }
  return null;
}

bool _editDistance1(String a, String b) {
  if (a == b) return true;
  if ((a.length - b.length).abs() > 1) return false;
  var i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] == b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) {
      i++;
    } else if (b.length > a.length) {
      j++;
    } else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

bool _directed(String text, int index) {
  if (index <= 0) return false;
  final toks = LocalFilter.tokens(text);
  final az = arabizi(text).split(RegExp(r'\s+')).where((t) => t.isNotEmpty).toList();
  final prev = <String?>[
    index - 1 < toks.length ? toks[index - 1] : null,
    index >= 2 && index - 2 < toks.length ? toks[index - 2] : null,
    index - 1 < az.length ? az[index - 1] : null,
    index >= 2 && index - 2 < az.length ? az[index - 2] : null,
  ];
  if (prev.any((p) => p != null && (_direct.contains(p) || _direct.map(LocalFilter.squeeze).contains(p)))) return true;
  // «شايفك غبي»: a verb ending in -ك (you) right before the word
  final p1 = index - 1 < toks.length ? toks[index - 1] : '';
  return p1.length >= 4 && p1.endsWith('ك') && !_selfSq.contains(p1);
}

// The writer talking about themselves or quoting what was said about them («حاسس إني غبي»,
// «صاحبي وصفني إني غبي», «I feel stupid»): not aimed at anyone, so not an insult.
const _self = ['انا', 'اني', 'انني', 'حاسس', 'حاسه', 'حسيت', 'كنت', 'بقيت', 'بقالي', 'نفسي', 'وصفني', 'قالي', 'قاللي', 'بيقولي', 'شايف', 'شايفه',
  'i', 'im', 'feel', 'felt', 'feeling', 'me', 'myself', 'was', 'ana', 'ani', 'kont'];
final Set<String> _selfSq = {..._self, ..._self.map(LocalFilter.squeeze)};

bool _selfTalk(String text, int index) {
  if (index < 0) return false;
  final toks = LocalFilter.tokens(text);
  final az = arabizi(text).split(RegExp(r'\s+')).where((t) => t.isNotEmpty).toList();
  for (var k = 1; k <= 3; k++) {
    if (index - k >= 0 && index - k < toks.length && _selfSq.contains(toks[index - k])) return true;
    if (index - k >= 0 && index - k < az.length && _selfSq.contains(az[index - k])) return true;
  }
  return false;
}

class AbuseClassifier implements TextClassifier {
  AbuseClassifier(this.lists);
  final ClassifierLists lists;

  @override
  ClassifierResult classify(String text) {
    final hard = _find(text, lists['abuse_hard']);
    if (hard != null) {
      if (hard.index >= 1 && _directed(text, hard.index)) return ClassifierResult('insult', CheckLevel.clear, hard.word);
      if (!_selfTalk(text, hard.index)) return ClassifierResult('insult', CheckLevel.unclear, hard.word);
    }
    final soft = _find(text, lists['abuse_soft']);
    if (soft != null && !_selfTalk(text, soft.index)) return ClassifierResult('insult', CheckLevel.unclear, soft.word);
    final aimed = _find(text, lists['abuse_directed']);
    if (aimed != null && aimed.index >= 1 && _directed(text, aimed.index)) return ClassifierResult('insult', CheckLevel.clear, aimed.word);
    final toks = LocalFilter.tokens(text);
    for (final w in lists['abuse_hard']) {
      if (w.length < 5) continue;
      // near spellings only; the exact word was already judged above with its context
      final i = toks.indexWhere((t) => t != w && _editDistance1(t, w));
      if (i != -1 && !_selfTalk(text, i)) return ClassifierResult('insult', CheckLevel.unclear, w);
    }
    return ClassifierResult.none;
  }
}

class SexualClassifier implements TextClassifier {
  SexualClassifier(this.lists);
  final ClassifierLists lists;

  @override
  ClassifierResult classify(String text) {
    final n = LocalFilter.normalize(text);
    final az = arabizi(text);
    if ((_requestVerb.hasMatch(n) || _requestVerb.hasMatch(az)) && (_requestObj.hasMatch(n) || _requestObj.hasMatch(az))) {
      return const ClassifierResult('sexual', CheckLevel.clear, 'request');
    }
    final hard = _find(text, lists['sexual_hard']);
    if (hard != null) return ClassifierResult('sexual', CheckLevel.clear, hard.word);
    final soft = _find(text, lists['sexual_soft']);
    if (soft != null) return ClassifierResult('sexual', CheckLevel.unclear, soft.word);
    return ClassifierResult.none;
  }
}

/// Both checks; the stronger result wins (clear > unclear), sexual first on ties.
class CombinedClassifier implements TextClassifier {
  CombinedClassifier(ClassifierLists lists)
      : abuse = AbuseClassifier(lists),
        sexual = SexualClassifier(lists);
  final TextClassifier abuse;
  final TextClassifier sexual;

  @override
  ClassifierResult classify(String text) {
    final s = sexual.classify(text);
    final a = abuse.classify(text);
    if (s.level == CheckLevel.clear) return s;
    if (a.level == CheckLevel.clear) return a;
    if (s.blocked) return s;
    if (a.blocked) return a;
    return ClassifierResult.none;
  }
}
