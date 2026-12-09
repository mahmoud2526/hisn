// Hisn — on-device / server-side quick text filter.
// Same rules as flutter/lib/ai/moderation/local_filter.dart. The server re-runs it
// because the client can never be trusted.

const TASHKEEL = /[ؐ-ًؚ-ٰٟۖ-ۭ]/g;
const TATWEEL = /ـ/g;
const ZERO_WIDTH = /[​-‏‪-‮⁦-⁩﻿]/g;
const ARABIC_INDIC = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' };
const LEET = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's' };

export function toLatinDigits(text) {
  return text.replace(/[٠-٩۰-۹]/g, (d) => ARABIC_INDIC[d]);
}

// Lowercase, strip diacritics/tatweel/zero-width, unify letter variants.
export function normalize(text) {
  return toLatinDigits(String(text || ''))
    .normalize('NFKC')
    .toLowerCase()
    .replace(ZERO_WIDTH, '')
    .replace(TASHKEEL, '')
    .replace(TATWEEL, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي');
}

// "Squeezed" form: letters only, repeated letters collapsed, leetspeak mapped.
// Catches "غ.ب.ي", "غـــبـــي", "s t u p i d", "stuuupid", "st0pid".
export function squeeze(text) {
  return normalize(text)
    .replace(/[013457@$]/g, (c) => LEET[c])
    .replace(/[^a-zء-ي]/g, '')
    .replace(/(.)\1+/g, '$1');
}

const LINK_RE = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|me|io|ly|link|app|gg|xyz|co|tv)\b|t\.me\/|wa\.me\/)/i;
const DOT_WORD_RE = /(dot\s*com|دوت\s*كوم|نقطه\s*كوم)/i;
const HANDLE_RE = /(^|\s)@[a-z0-9_.]{3,}/i;
const CONTACT_APPS_RE = /(واتس|واتساب|تليجرام|تلجرام|تيليجرام|سناب|انستا|انستجرام|whats\s*app|whatsapp|telegram|snap\s*chat|snapchat|insta(gram)?|kik|discord)/i;

export function hasLink(text) {
  const n = normalize(text);
  return LINK_RE.test(n) || DOT_WORD_RE.test(n) || HANDLE_RE.test(n);
}

export function hasPhone(text) {
  const digits = toLatinDigits(String(text || '')).replace(/[\s\-–—.()+]/g, '');
  return /\d{7,}/.test(digits);
}

export function mentionsContactApp(text) {
  return CONTACT_APPS_RE.test(normalize(text));
}

// An app name alone is fine («مسحت واتساب عشان أركز»). It is blocked only with a request to
// talk outside Hisn («كلمني واتس», «ضيفني على سناب», «add me on insta»).
const CONTACT_ASK_RE = /(كلمني|كلميني|كلمنى|ابعتلي|ابعتيلي|ابعتلى|ضيفني|ضيفيني|اضيفك|ضيفك|رقمي|رقمك|حسابي|حسابك|يوزري|يوزرك|اكلمك|نكلم بعض|نتكلم|تعالي|تعالى|خش|ادخل|كلم|راسلني|راسليني|add me|dm me|text me|message me|hit me up|my (id|user|account|handle|number)|your (id|user|account|handle|number)|on (snap|insta|telegram|whatsapp|discord|kik))/i;
export function asksForContact(text) {
  const n = normalize(text);
  return CONTACT_APPS_RE.test(n) && CONTACT_ASK_RE.test(n);
}

// Word lists are loaded from the server (wordlists/*.txt), so they can be updated
// without an app release. Matching is done on the squeezed form of each entry.
export function compileWordList(words) {
  return Array.from(new Set((words || [])
    .map((w) => squeeze(w))
    .filter((w) => w.length >= 2)));
}

// Tokens for whole-word matching. Runs of single letters are joined, so
// "غ ب ي" / "g.b.y" become one token.
export function tokens(text) {
  const raw = normalize(text).split(/\s+/).map((t) => squeeze(t)).filter(Boolean);
  const out = [];
  let run = '';
  for (const t of raw) {
    if (t.length === 1) { run += t; continue; }
    if (run) { out.push(run.replace(/(.)\1+/g, '$1')); run = ''; }
    out.push(t);
  }
  if (run) out.push(run.replace(/(.)\1+/g, '$1'));
  return out;
}

export function findBadWord(text, compiled) {
  const s = squeeze(text);
  const toks = tokens(text);
  for (const w of compiled) {
    if (w.length <= 3) {
      // short entries: whole-token match only, to avoid false positives
      if (toks.includes(w)) return w;
    } else if (s.includes(w)) {
      return w;
    }
  }
  return null;
}

// Result shape shared with the app:
// { action: 'allow' | 'block', reason: null | 'bad_word' | 'link' | 'phone' | 'too_long' }
export function localCheck(text, compiled, { maxLength = 500 } = {}) {
  const t = String(text || '').trim();
  if (!t) return { action: 'block', reason: 'empty' };
  if (t.length > maxLength) return { action: 'block', reason: 'too_long' };
  if (hasLink(t)) return { action: 'block', reason: 'link' };
  if (hasPhone(t)) return { action: 'block', reason: 'phone' };
  if (findBadWord(t, compiled)) return { action: 'block', reason: 'bad_word' };
  return { action: 'allow', reason: null };
}

// Crisis language (self-harm). Never blocks silently: the app shows support + helpline.
const CRISIS_RE = new RegExp([
  'انتحر', 'انتحار', 'اقتل نفسي', 'اموت نفسي', 'انهي حياتي', 'اذي نفسي', 'اريد ان اموت', 'نفسي اموت',
  '(عايز|عاوز|عايزه|عاوزه) اموت',
  '(مش|مبقتش|مبقيتش|ما بقتش|مابقتش|مش بقيت) (عايز|عاوز|عايزه|عاوزه) (اعيش|اكمل حياتي|افضل عايش|افضل عايشه)',
  'تعبت من (الحياه|حياتي|الدنيا)', 'ملوش لازمه اعيش', 'مالوش لازمه اعيش',
  'suicid', 'kill myself', 'end my life', 'want to die', 'hurt myself', 'self harm',
  "(don'?t|do not) want to (live|be alive)", 'no reason to live'
].join('|'), 'i');
export function isCrisis(text) {
  return CRISIS_RE.test(normalize(text));
}
