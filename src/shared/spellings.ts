// Spelling hints for voice notes (D60). The analysis model reports words a transcript got
// wrong, spelled right ("isabgol"); they become Whisper's hint, newest use first, as many as
// fit its prompt budget. A word is "used" when the model reports it or when a new transcript
// spells it right (so a hint that works doesn't age out and start failing again). Words
// unused for KEEP_DAYS drop off.

export const KEEP_DAYS = 60;
export const MAX_PER_REPLY = 10;
// Whisper keeps about 224 tokens of initial_prompt; stay well under, with a rough count
// (~3 characters a token for the unusual words these are, plus one for the space).
export const HINT_TOKENS = 180;
export const HINT_LEAD = "A note about a meal I just ate.";

const tokens = (s: string) => Math.ceil(s.length / 3) + 1;

// What a reply may report: short words or names, no sample placeholders, no duplicates.
export function cleanSpellings(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const w of raw) {
    if (typeof w !== "string") continue;
    const word = w.trim().replace(/\s+/g, " ");
    if (!word || word.startsWith("<") || word.length > 40 || word.split(" ").length > 3) continue;
    if (out.some((x) => x.toLowerCase() === word.toLowerCase())) continue;
    out.push(word);
    if (out.length >= MAX_PER_REPLY) break;
  }
  return out;
}

// The hint: the lead sentence, then the words (already newest first) while they fit.
export function buildHint(words: string[], budget = HINT_TOKENS): string {
  let used = tokens(HINT_LEAD);
  const kept: string[] = [];
  for (const w of words) {
    if (used + tokens(w) > budget) break;
    used += tokens(w);
    kept.push(w);
  }
  return [HINT_LEAD, ...kept].join(" ");
}

// Which of the words a transcript spells (as whole words, any case).
export function wordsIn(text: string, words: string[]): string[] {
  const t = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  return words.filter((w) => t.includes(` ${w.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `));
}

// Languages a voice note may come back in; anything else is Whisper mishearing mixed speech,
// and the note is transcribed again as English.
export const LANGUAGES = ["en", "hi"];
// Scripts those languages are written in (Latin, Devanagari), plus digits and punctuation.
export const inExpectedScript = (text: string) => !/[^\p{Script=Latin}\p{Script=Devanagari}\p{N}\p{P}\p{S}\p{Z}\s]/u.test(text);
