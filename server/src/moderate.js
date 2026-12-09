import { localCheck, compileWordList, isCrisis, asksForContact } from './localFilter.js';
import { classify, compileLists, DEFAULT_LISTS } from './classify.js';
import { DEFAULT_WORDS } from './wordlists.js';

// Lists come from KV and are cached per Worker instance for 5 minutes, so moderators' changes
// apply without a redeploy.
const LIST_TTL = 5 * 60 * 1000;
let cachedWords = null;
let wordsAt = 0;
let listsAt = 0;
async function wordList(env) {
  if (cachedWords && Date.now() - wordsAt < LIST_TTL) return cachedWords;
  let extra = [];
  try {
    const raw = env.WORDS ? await env.WORDS.get('wordlist') : null; // KV, one word per line
    if (raw) extra = raw.split('\n').map((w) => w.trim()).filter(Boolean);
  } catch (e) { /* KV optional */ }
  cachedWords = compileWordList(DEFAULT_WORDS.concat(extra));
  wordsAt = Date.now();
  return cachedWords;
}
let cachedLists = null;
async function classLists(env) {
  if (cachedLists && Date.now() - listsAt < LIST_TTL) return cachedLists;
  const lists = {};
  for (const k of Object.keys(DEFAULT_LISTS)) {
    let extra = [];
    try {
      const raw = env.WORDS ? await env.WORDS.get(k) : null;
      if (raw) extra = raw.split('\n').map((w) => w.trim()).filter(Boolean);
    } catch (e) { /* KV optional */ }
    lists[k] = extra;
  }
  cachedLists = compileLists(lists);
  listsAt = Date.now();
  return cachedLists;
}
export function _resetWordCache() { cachedWords = null; cachedLists = null; }
export const loadWords = wordList;

// Server re-check of a message before it is stored (the phone checked first; a modified app could skip it):
//   allow   -> publish
//   block   -> not published; the writer sees why and can edit. NOT a warning: warnings come from moderators only.
//   support -> not published; the writer sees a support card + helpline. Never a penalty.
export async function moderate(env, text) {
  const words = await wordList(env);
  if (isCrisis(text)) return { action: 'support', reason: 'self_harm' };
  const local = localCheck(text, words);
  if (local.action === 'block') return { action: 'block', reason: local.reason };
  if (asksForContact(text)) return { action: 'block', reason: 'contact' };
  const c = classify(text, await classLists(env));
  if (c.level) return { action: 'block', reason: c.label, level: c.level };
  return { action: 'allow', reason: null };
}
