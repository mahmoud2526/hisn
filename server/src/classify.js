// Two separate checks (spec D2): abuse and sexual content. Phase 1 = rules + word lists,
// the same on the phone (flutter/lib/ai/moderation/text_classifier.dart) and here.
// Phase 2 swaps each one for a small on-device model behind the same result shape.
//
// Result: { label: 'insult' | 'sexual' | null, level: 'clear' | 'unclear' | null, match }
//   clear   = a hard-list word aimed at someone, or an explicit request/term
//   unclear = could be fine (a soft word, an undirected insult, a near-miss spelling)
// Both are NOT published (D3); the writer sees why and can edit. Neither ever gives a warning.
//
// Talking about the habit itself (porn, relapse, urges) is the point of this community and is
// never matched: those words are deliberately absent from these lists.
import { normalize, squeeze, tokens } from './localFilter.js';

// Starter lists only. The real lists are curated by moderators in KV (keys abuse_hard, abuse_soft,
// sexual_hard, sexual_soft; one entry per line) and sent to phones with the blocklist sync.
export const DEFAULT_LISTS = {
  abuse_hard: ['غبي', 'حقير', 'زباله', 'واطي', 'متخلف', 'منحط', 'اهبل', 'عبيط', 'stupid', 'idiot', 'moron', 'ghaby', '8aby', 'ahbal'],
  abuse_soft: ['حمار', 'حيوان', 'كلب', 'بهيم', 'جزمه', 'dog', 'donkey', 'hmar', '7mar', '7ayawan', 'kalb'],
  // only when aimed at someone ("انت فاشل"); "حاسس اني فاشل" is self-talk and must stay allowed
  abuse_directed: ['فاشل', 'فاشله', 'تافه', 'ضعيف', 'loser', 'weak', 'fashel'],
  sexual_hard: ['nudes', 'sexting', 'sext', 'نودز', 'سكستنج'],
  sexual_soft: ['مزه', 'مزز', 'hot girls', 'sexy', 'سكسي']
};

// "you"/vocative words: an insult right after these is aimed at a person.
const DIRECT_RAW = ['انت', 'انتي', 'انتو', 'انتم', 'يا', 'ياض', 'يابني', 'يابت', 'you', 'ur', 'youre', 'u', 'ya', 'enta', 'enty', 'inta', 'inti', 'entu'];
const DIRECT = Array.from(new Set(DIRECT_RAW.concat(DIRECT_RAW.map((w) => squeeze(w)))));

// Sexual requests: (send|show|want) + (pics|video|body)
const REQUEST_VERB = /(ابعت|ابعتي|ابعتلي|ابعتيلي|وريني|وريلي|صورلي|صوريلي|عايز اشوف|عاوز اشوف|send|show me|wanna see|ib3at|ab3at|wareny)/;
// only things about a person ("your pics"), so "send me the video of the breathing exercise" stays fine
const REQUEST_OBJ = /(صورك|صورتك|صوركم|فيديو ليكي|فيديو ليك|فيديوهاتك|جسمك|جسمها|pics|nudes|your pic|your photo|your body|sowarek|sowrek|sortek|sortik|gesmek)/;

// Arabizi form: keep the digits that stand for Arabic letters (2 3 5 6 7 8 9).
export function arabizi(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/([a-z0-9])\1+/g, '$1');
}

function editDistance1(a, b) {
  if (Math.abs(a.length - b.length) > 1 || a === b) return a === b;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

export function compileLists(lists = DEFAULT_LISTS) {
  const c = {};
  for (const k of Object.keys(DEFAULT_LISTS)) {
    const src = (lists[k] || []).concat(lists === DEFAULT_LISTS ? [] : DEFAULT_LISTS[k]);
    c[k] = Array.from(new Set(src.map((w) => (/[a-z]/i.test(w) && /\d/.test(w) ? arabizi(w).replace(/\s/g, '') : squeeze(w))).filter((w) => w.length >= 2)));
  }
  return c;
}

const DEFAULT_COMPILED = compileLists();

// Finds a list entry in the text. Returns { word, index } (index = token position) or null.
function find(text, list) {
  const toks = tokens(text);
  const az = arabizi(text).split(/\s+/).filter(Boolean);
  const phrase = squeeze(text);
  for (const w of list) {
    let idx = toks.indexOf(w);
    if (idx === -1) idx = az.indexOf(w);
    if (idx !== -1) return { word: w, index: idx, exact: true };
    // multi-word entries ("hot girls") and long words inside a longer token
    if (w.length >= 5 && phrase.includes(w)) return { word: w, index: -1, exact: true };
  }
  return null;
}

function nearMiss(text, list) {
  const toks = tokens(text);
  for (const w of list) {
    if (w.length < 5) continue;
    // a near spelling only (the exact word was already judged above, with its context)
    const i = toks.findIndex((x) => x !== w && editDistance1(x, w));
    if (i !== -1 && !selfTalk(text, i)) return { word: w };
  }
  return null;
}

function directed(text, index) {
  if (index <= 0) return false;
  const toks = tokens(text);
  const az = arabizi(text).split(/\s+/).filter(Boolean);
  const prev = [toks[index - 1], toks[index - 2], az[index - 1], az[index - 2]].filter(Boolean);
  if (prev.some((p) => DIRECT.includes(p))) return true;
  // «شايفك غبي», «بقولك حمار»: a verb ending in -ك (you) right before the word
  const p1 = toks[index - 1] || '';
  return p1.length >= 4 && /[ك]$/.test(p1) && !SELF_SQ.includes(p1);
}

// The writer talking about themselves, or quoting what was said about them:
// «حاسس إني غبي», «كنت غبي», «صاحبي وصفني إني غبي», «I feel stupid». Not a target -> not an insult.
const SELF = ['انا', 'اني', 'انني', 'حاسس', 'حاسه', 'حسيت', 'كنت', 'بقيت', 'بقالي', 'نفسي', 'وصفني', 'قالي', 'قاللي', 'بيقولي', 'شايف', 'شايفه',
  'i', 'im', 'feel', 'felt', 'feeling', 'me', 'myself', 'was', 'ana', 'ani', 'kont'];
// tokens() squeezes repeated letters («حاسس» -> «حاس», «feel» -> «fel»), so compare the same way
const SELF_SQ = Array.from(new Set(SELF.concat(SELF.map((w) => squeeze(w)))));
function selfTalk(text, index) {
  if (index < 0) return false;
  const toks = tokens(text);
  const az = arabizi(text).split(/\s+/).filter(Boolean);
  const near = [toks[index - 1], toks[index - 2], toks[index - 3], az[index - 1], az[index - 2], az[index - 3]].filter(Boolean);
  return near.some((p) => SELF_SQ.includes(p));
}

export function classifyAbuse(text, lists = DEFAULT_COMPILED) {
  const hard = find(text, lists.abuse_hard);
  if (hard) {
    if (hard.index >= 1 && directed(text, hard.index)) return { label: 'insult', level: 'clear', match: hard.word };
    if (!selfTalk(text, hard.index)) return { label: 'insult', level: 'unclear', match: hard.word };
  }
  const soft = find(text, lists.abuse_soft);
  if (soft && !selfTalk(text, soft.index)) return { label: 'insult', level: 'unclear', match: soft.word };
  const aimed = find(text, lists.abuse_directed);
  if (aimed && aimed.index >= 1 && directed(text, aimed.index)) return { label: 'insult', level: 'clear', match: aimed.word };
  const near = nearMiss(text, lists.abuse_hard);
  if (near) return { label: 'insult', level: 'unclear', match: near.word };
  return { label: null, level: null, match: null };
}

export function classifySexual(text, lists = DEFAULT_COMPILED) {
  const n = normalize(text);
  const az = arabizi(text);
  if ((REQUEST_VERB.test(n) || REQUEST_VERB.test(az)) && (REQUEST_OBJ.test(n) || REQUEST_OBJ.test(az))) {
    return { label: 'sexual', level: 'clear', match: 'request' };
  }
  const hard = find(text, lists.sexual_hard);
  if (hard) return { label: 'sexual', level: 'clear', match: hard.word };
  const soft = find(text, lists.sexual_soft);
  if (soft) return { label: 'sexual', level: 'unclear', match: soft.word };
  return { label: null, level: null, match: null };
}

// Both checks; the stronger result wins (clear > unclear), sexual before insult on ties.
export function classify(text, lists = DEFAULT_COMPILED) {
  const s = classifySexual(text, lists);
  const a = classifyAbuse(text, lists);
  if (s.level === 'clear') return s;
  if (a.level === 'clear') return a;
  if (s.level) return s;
  if (a.level) return a;
  return { label: null, level: null, match: null };
}
