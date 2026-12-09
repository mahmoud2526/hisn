// Display-name rules shared with the app: 8 to 20 characters, letters/digits/_/./space,
// no contact info, nothing that imitates Hisn or its staff, no bad words.
// The phone runs the same rules first; the registry (unique names) lives in D1 (community.js).
import { normalize, squeeze, findBadWord, compileWordList, hasPhone, mentionsContactApp } from './localFilter.js';
import { DEFAULT_WORDS } from './wordlists.js';
import { DEFAULT_LISTS } from './classify.js';

const NAME_WORDS = compileWordList(DEFAULT_WORDS);
// A name has no context to excuse it: every insult and sexual word on the check lists is refused.
const NAME_ALWAYS = compileWordList(Object.values(DEFAULT_LISTS).flat());
const RESERVED = /(hisn|حصن|admin|ادمن|مشرف|moderator|support|الدعم|official|رسمي)/i;
const CONTACT = /(whats|wa\.me|واتس|وتس|snap|سناب|insta|انستا|telegram|تيليجرام|تلجرام|tiktok|facebook|فيسبوك|http|www|\.com|@)/i;

// -> { ok, reason } with reason in: empty | too_short | too_long | chars | contact | reserved | bad_word | taken
export function localNameCheck(raw, { taken = [], words = NAME_WORDS } = {}) {
  const name = String(raw || '').trim();
  const len = Array.from(name).length;
  if (!name) return { ok: false, reason: 'empty' };
  if (len < 8) return { ok: false, reason: 'too_short' };
  if (len > 20) return { ok: false, reason: 'too_long' };
  if (!/^[\p{L}\p{N}_. ]+$/u.test(name)) return { ok: false, reason: 'chars' };
  const flat = normalize(name).replace(/[\s_.\-]+/g, '');
  if (/\d{5,}/.test(flat) || hasPhone(name) || CONTACT.test(name) || mentionsContactApp(name)) return { ok: false, reason: 'contact' };
  if (RESERVED.test(flat)) return { ok: false, reason: 'reserved' };
  const spaced = name.replace(/[_.]+/g, ' ');
  if (findBadWord(spaced, words) || findBadWord(squeeze(spaced), words) || findBadWord(spaced, NAME_ALWAYS)) return { ok: false, reason: 'bad_word' };
  if (taken.some((t) => normalize(t).replace(/[\s_.\-]+/g, '') === flat)) return { ok: false, reason: 'taken' };
  return { ok: true, reason: null };
}

// Normalized key for the UNIQUE names table in D1.
export function nameKey(raw) {
  return normalize(String(raw || '').trim()).replace(/[\s_.\-]+/g, '');
}

// Words + a number (10-999), like Reddit's suggestions. Always passes localNameCheck.
const M = ['صقر', 'فارس', 'جبل', 'نسر', 'ليث', 'سهم', 'رعد', 'بحر', 'درع', 'نجم'];
const F = ['نسمة', 'غيمة', 'زهرة', 'نجمة', 'وردة', 'لؤلؤة', 'فراشة', 'سحابة', 'ياسمينة', 'موجة'];
const TAIL = ['الصبر', 'الفجر', 'الأمل', 'الهدوء', 'العزم', 'النور', 'الثبات', 'السلام', 'اليقين', 'الصباح'];
export function randomName(gender, rand = Math.random) {
  const pick = (a) => a[Math.floor(rand() * a.length)];
  return pick(gender === 'f' ? F : M) + '_' + pick(TAIL) + '_' + (10 + Math.floor(rand() * 990));
}
