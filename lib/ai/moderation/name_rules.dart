// Nickname rules on the phone (instant feedback while typing). Mirrors localNameCheck in
// server/src/names.js; the server checks again and owns the unique-name registry.
import 'local_filter.dart';
import 'text_classifier.dart';

class NameCheck {
  final bool ok;
  final String? reason; // empty | too_short | too_long | chars | contact | reserved | bad_word
  const NameCheck(this.ok, [this.reason]);
}

class NameRules {
  NameRules(this.filter, this.classifier);
  final LocalFilter filter;
  final TextClassifier classifier;

  static final _reserved = RegExp(r'(hisn|حصن|admin|ادمن|مشرف|moderator|support|الدعم|official|رسمي)', caseSensitive: false);
  static final _contact = RegExp(r'(whats|wa\.me|واتس|وتس|snap|سناب|insta|انستا|telegram|تيليجرام|تلجرام|tiktok|facebook|فيسبوك|http|www|\.com|@)', caseSensitive: false);

  NameCheck check(String raw) {
    final name = raw.trim();
    final len = name.runes.length;
    if (name.isEmpty) return const NameCheck(false, 'empty');
    if (len < 8) return const NameCheck(false, 'too_short');
    if (len > 20) return const NameCheck(false, 'too_long');
    if (!RegExp(r'^[\p{L}\p{N}_. ]+$', unicode: true).hasMatch(name)) return const NameCheck(false, 'chars');
    final flat = LocalFilter.normalize(name).replaceAll(RegExp(r'[\s_.\-]+'), '');
    if (RegExp(r'\d{5,}').hasMatch(flat) || LocalFilter.hasPhone(name) || _contact.hasMatch(name)) return const NameCheck(false, 'contact');
    if (_reserved.hasMatch(flat)) return const NameCheck(false, 'reserved');
    final spaced = name.replaceAll(RegExp(r'[_.]+'), ' ');
    if (filter.findBadWord(spaced) != null || classifier.classify(spaced).blocked) return const NameCheck(false, 'bad_word');
    return const NameCheck(true);
  }
}
