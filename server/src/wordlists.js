// Starter list only (mild words, so the filter works out of the box).
// The real list lives in KV (key "wordlist", one entry per line) so moderators
// can extend it — Arabic dialects + English — without an app release.
// Upload with: npx wrangler kv key put --binding=WORDS wordlist --path=wordlists/words.txt
// Only words that are never OK in any sentence go here (severe slurs, added by moderators in KV).
// Everyday insults («غبي», «حمار», «stupid»…) are NOT here: people use them about themselves
// («حاسس إني غبي»), so classify.js decides by context (aimed at someone or not).
export const DEFAULT_WORDS = [];
