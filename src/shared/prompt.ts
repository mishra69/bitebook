// The prompt handed to a model for a batch (docs/SPEC.md §6, prompt/1). This file is the
// authoritative template: change it only together with PROMPT_VERSION, because every
// stored batch records the version its prompt was built with.
import type { MealType } from "./meals";

// prompt/2 (2026-10-18): suggestions point to Bitebook notes, since a model can't save them.
// prompt/3 (2026-10-18): the reply names the model that wrote it, as far as it knows (D17).
// prompt/4 (2026-10-18): up to 2 questions in the chat before the JSON, never repeated (D18).
// prompt/5 (2026-10-21): each photo's own time, and helpings counted separately (D19).
// prompt/6 (2026-10-21): a meal's voice note, as transcribed text (D21).
// prompt/7 (2026-10-23): fiber, per meal and per remembered food (D22).
// prompt/8 (2026-10-23): meals added afterwards without a photo, from a description (D24).
// prompt/9 (2026-10-23): a readable copy of the whole reply before the JSON block (D26).
// prompt/10 (2026-10-24): an API variant (D28): no chat, so questions go in the reply and
// are answered in the app; a revision carries the earlier estimate and the user's words.
// prompt/11 (2026-11-01): up to five voice notes per meal, in order with their times (D46).
// prompt/12 (2026-12-12): words a voice note's transcript got wrong, spelled right (D60).
// prompt/13 (2026-12-14): notes are labelled N1, N2…; note changes come back as
// "note_edits" for the user to review; the suggestion is a habit tip only (D62).
// prompt/14 (2026-12-14): kept tips are listed as habits (T1, T2…); the reply doesn't
// suggest them again and credits the ones a meal followed, in "followed" (D63).
export const PROMPT_VERSION = "prompt/14";
export const MAX_QUESTIONS = 2;
export const ASKED_MAX_LINES = 60;
export const REPLY_SCHEMA = "bitebook.reply/1";
export const DIGEST_DAYS = 30;
export const DIGEST_MAX_LINES = 150;
export const MAX_NOTE_EDITS = 3;
// Where a proposed note needs something only the user knows (a brand, a label value).
export const NOTE_BLANK = "___";

// Notes as a prompt shows them: labelled N1, N2… in the order written, so a reply can say
// which one to change. The batch keeps the labels' note ids (batches.note_map).
export const noteLabel = (i: number) => `N${i + 1}`;
// Kept tips, labelled the same way (batches.tip_map).
export const habitLabel = (i: number) => `T${i + 1}`;

export type RememberedFood = {
  code: string;
  name: string;
  serving: string;
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  fiber_g: number | null;
};

export type DigestEntry = {
  taken_at: string; // local time with offset
  meal_type: MealType | null;
  description: string;
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  fiber_g: number | null;
  foods_used: string[];
};

export type Trend = { days: number; kcal: number | null; protein_g: number | null; fiber_g: number | null };

export type AskedQuestion = { topic: string; question: string; answer: string | null; asked_at: string };

export type PromptMeal = {
  key: string;
  taken_at: string;
  meal_type: MealType | null;
  note: string | null;
  photos: { position: number; taken_at: string }[];
  // In the order recorded; null transcript: recorded but not transcribed. recorded_at is
  // missing for notes from before D46.
  voices?: { recorded_at: string | null; transcript: string | null }[];
};

const UNTRANSCRIBED = "(recorded, but it couldn't be transcribed)";
// One voice note reads as before D46; several are numbered, with the time each was recorded.
function voiceLines(voices: NonNullable<PromptMeal["voices"]>): string {
  if (voices.length === 0) return "";
  if (voices.length === 1) return `\nVoice note (my words, transcribed): ${voices[0].transcript?.trim() || UNTRANSCRIBED}`;
  return (
    "\nVoice notes (my words, transcribed, in the order recorded):" +
    voices.map((v, i) => `\n${i + 1}.${v.recorded_at ? ` (${v.recorded_at.slice(11, 16)})` : ""} ${v.transcript?.trim() || UNTRANSCRIBED}`).join("")
  );
}

// A, B, …, Z, AA, AB, …: short keys a model is unlikely to garble.
export function batchKey(i: number): string {
  let s = "";
  for (i += 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
}

// e.g. B-2_2026-10-16_1932.jpg: self-describing even if attachments arrive out of order.
export function photoFileName(key: string, position: number, takenAt: string): string {
  return `${key}-${position + 1}_${takenAt.slice(0, 10)}_${takenAt.slice(11, 13)}${takenAt.slice(14, 16)}.jpg`;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// The weekday of the local calendar date in taken_at (independent of the server's zone).
const weekday = (iso: string) => WEEKDAYS[new Date(iso.slice(0, 10) + "T12:00:00Z").getUTCDay()];
const num = (n: number | null) => (n === null ? "?" : String(Math.round(n * 10) / 10));
// Fiber came in with prompt/7; older estimates simply don't have it.
const fiber = (n: number | null) => (n === null ? "" : ` fiber ${num(n)}`);

export function foodLine(f: RememberedFood): string {
  return `[${f.code}] ${f.name} · ${f.serving} · ${num(f.kcal)} kcal · P${num(f.protein_g)} C${num(f.carbs_g)} F${num(f.fat_g)}${fiber(f.fiber_g)}`;
}

export function digestLine(e: DigestEntry): string {
  const d = e.taken_at;
  const codes = e.foods_used.length ? ` [${e.foods_used.join(", ")}]` : "";
  return (
    `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(8, 10)} ${weekday(d)} ${d.slice(11, 16)} ${e.meal_type ?? "meal"}` +
    ` · ${e.description} · ~${num(e.kcal)} kcal · P${num(e.protein_g)} C${num(e.carbs_g)} F${num(e.fat_g)}${fiber(e.fiber_g)}${codes}`
  );
}

// Averages over the days that have analyzed meals, in the last 7 days before `now`.
export function computeTrend(entries: DigestEntry[], now: number): Trend {
  const recent = entries.filter((e) => now - Date.parse(e.taken_at) < 7 * 86_400_000);
  const days = new Set(recent.map((e) => e.taken_at.slice(0, 10))).size;
  if (days === 0) return { days: 0, kcal: null, protein_g: null, fiber_g: null };
  const sum = (k: "kcal" | "protein_g") => recent.reduce((s, e) => s + (e[k] ?? 0), 0);
  // Fiber averages only over days whose meals all have it, so estimates from before
  // prompt/7 don't drag it down.
  const fiberDays = new Map<string, number | null>();
  for (const e of recent) {
    const d = e.taken_at.slice(0, 10);
    const sofar = fiberDays.has(d) ? fiberDays.get(d)! : 0;
    fiberDays.set(d, sofar === null || e.fiber_g === null ? null : sofar + e.fiber_g);
  }
  const fiberTotals = [...fiberDays.values()].filter((v): v is number => v !== null);
  return {
    days,
    kcal: Math.round(sum("kcal") / days),
    protein_g: Math.round(sum("protein_g") / days),
    fiber_g: fiberTotals.length ? Math.round(fiberTotals.reduce((a, b) => a + b, 0) / fiberTotals.length) : null,
  };
}

export const REPLY_EXAMPLE = {
  schema: REPLY_SCHEMA,
  batch_id: "<the batch id above>",
  model: "<your model name and version, as you know it, or null>",
  meals: [
    {
      key: "A",
      skipped: false,
      skip_reason: null,
      description: "dal tadka with 2 tortillas",
      kcal: 540,
      protein_g: 22,
      carbs_g: 70,
      fat_g: 16,
      fiber_g: 9,
      confidence: "medium",
      foods_used: ["F1"],
      comment: "Looks like about 1 tsp ghee on the dal.",
    },
  ],
  remember: [
    {
      action: "add",
      code: null,
      name: "usual dal tadka",
      serving: "1 bowl",
      kcal: 280,
      protein_g: 14,
      carbs_g: 36,
      fat_g: 9,
      fiber_g: 6,
      reason: "Same dish in 6 of the last 30 days.",
    },
  ],
  // A neutral sample, so it can't be mistaken for a real question already asked.
  asked: [{ topic: "<short topic>", question: "<the question you asked>", answer: "<my answer, or null>" }],
  spellings: [] as string[],
  followed: [] as string[],
  note_edits: [{ note: "<N2 to rewrite that note, or null for a new one>", text: "<the whole note, as it should read>", reason: "<why it helps>" }],
  summary: { text: "…", suggestion: "<one habit tip, or null>" },
};

export type PromptInput = {
  batchId: string;
  channel?: "chat" | "api"; // chat by default
  // A re-run of one meal after the user answered its questions or corrected it (D28).
  revision?: { key: string; previous: unknown; input: string };
  notes: string[];
  habits?: string[]; // the tips the user kept, oldest first (D63)
  foods: RememberedFood[];
  digest: DigestEntry[]; // newest first
  trend: Trend;
  asked: AskedQuestion[]; // newest first
  meals: PromptMeal[]; // in key order
};

export function askedLine(q: AskedQuestion): string {
  const d = q.asked_at;
  return `- ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(8, 10)} · ${q.topic}: ${q.question} → ${q.answer?.trim() || "no answer (use your best guess)"}`;
}

export function buildPrompt(p: PromptInput): string {
  const api = p.channel === "api";
  // Labels follow this order; buildBatch maps them to note ids the same way.
  const notes = p.notes.map((n) => n.trim()).filter(Boolean);
  const habits = (p.habits ?? []).map((h) => h.trim()); // never blank: tips come from replies
  const digest = p.digest.slice(0, DIGEST_MAX_LINES);
  const asked = p.asked.slice(0, ASKED_MAX_LINES);
  const meals = p.meals
    .map((m) => {
      const photos = [...m.photos].sort((a, b) => a.position - b.position);
      const first = Date.parse(photos[0]?.taken_at ?? m.taken_at);
      const files = photos.map((ph) => {
        const later = Math.floor((Date.parse(ph.taken_at) - first) / 60_000);
        return `${photoFileName(m.key, ph.position, ph.taken_at)} (${ph.taken_at.slice(11, 16)}${later >= 1 ? `, +${later} min` : ""})`;
      });
      const time = files.length ? m.taken_at.slice(11, 16) : `~${m.taken_at.slice(11, 16)}`;
      return (
        `[${m.key}] ${weekday(m.taken_at)} ${m.taken_at.slice(0, 10)} ${time} · ${m.meal_type ?? "meal"}` +
        ` · ${files.length ? `photos: ${files.join(", ")}` : "no photo (added afterwards from my description)"}\nNote: ${m.note?.trim() || "—"}` +
        voiceLines(m.voices ?? [])
      );
    })
    .join("\n");
  const trend = p.trend.days
    ? `Last 7 days: ${p.trend.days} day${p.trend.days === 1 ? "" : "s"} logged · avg ${p.trend.kcal} kcal/day · protein ${p.trend.protein_g} g/day${p.trend.fiber_g === null ? "" : ` · fiber ${p.trend.fiber_g} g/day`}`
    : "Last 7 days: nothing analyzed yet";

  return `You are helping me keep an approximate food log from photos. Rough, consistent
estimates are the goal; precision isn't. Batch: ${p.batchId}

## What you know about me (from my app)
Notes (my own, labelled so you can refer to them):
${notes.length ? notes.map((n, i) => `[${noteLabel(i)}] ${n}`).join("\n") : "—"}

Habits I'm working on (tips I chose to keep):
${habits.length ? habits.map((h, i) => `[${habitLabel(i)}] ${h}`).join("\n") : "—"}

Remembered foods (codes stay the same across batches):
${p.foods.length ? p.foods.map(foodLine).join("\n") : "—"}

Last ${DIGEST_DAYS} days, one line per analyzed meal, newest first:
${digest.length ? digest.map(digestLine).join("\n") : "—"}

${trend}

Questions already asked (don't ask these again; use the answers):
${asked.length ? asked.map(askedLine).join("\n") : "—"}

## New meals (times are my local time)
${meals}

${p.revision ? revisionBlock(p.revision) : ""}## What to do
${api ? API_QUESTIONS : CHAT_QUESTIONS}
1. For each meal: describe it in a few words and estimate kcal, protein, carbs, fat and
   fiber (grams) for what was eaten. If a nutrition label or package is visible, use it. When you
   recognize a remembered food, use its values and list its code in foods_used. Stay
   consistent with how similar meals in the last ${DIGEST_DAYS} days were estimated. If a photo is
   unusable, set skipped to true and say why in skip_reason.
   A voice note is me describing the meal in my own words (it may describe each photo):
   trust it over what the photos suggest, but allow for transcription slips in food names.
   Several voice notes are in the order I recorded them: a later one can add a helping or
   correct an earlier one, so don't count the same food twice.
   If a transcript misspelled a word (often a food, brand or Hindi word) and you're sure
   of the right spelling from the context, add the word, correctly spelled, to
   "spellings" (just the right word, e.g. "isabgol"). Leave out anything you're unsure of
   and garbled bits you can't make out. Usually it's [].
   A meal's photos can be separate helpings. Photos taken several minutes apart are
   additional servings: count what's on each one, and mention the number of helpings in
   the description. Photos within a minute or so of each other are usually the same
   plate from another angle: don't count it twice.
   A meal with no photo is one I forgot to photograph and described afterwards: estimate
   it from my words alone, assume typical portions for anything I didn't size, and
   lower the confidence to match. Its time (~) is approximate.
2. Changes to what I should remember: add a food when you read a label or see the same
   dish recurring in the last ${DIGEST_DAYS} days; update one whose values look off; retire one I
   seem to have stopped eating. "add" has code null; "update" and "retire" use an
   existing code. Only list changes. Most batches need none, so remember is often [].
3. Two or three sentences on this batch, and in "suggestion" one practical habit tip: a
   swap, a portion, something to add (e.g. "put the chips in a bowl and put the bag
   away"). Make it specific to what I ate, don't suggest anything under "Habits I'm working
   on", and use null if nothing new is worth saying. Don't ask me to add notes there.
   If a meal in this batch clearly follows one of those habits, say so in one short,
   plain sentence in the text, and list its label in "followed" (e.g. ["T2"]). Say
   nothing about habits a meal didn't follow. The habits never change an estimate.
4. Notes to add or change, in "note_edits" (usually []). When knowing something would
   make future estimates better (a recipe I make often, my usual portion, a label), write
   the whole note as it should read: "note": null for a new note, or a label like "N2" to
   rewrite that note (keep what still holds in it). If it needs something only I know,
   like a brand or a label value, put ${NOTE_BLANK} where it goes. At most ${MAX_NOTE_EDITS}; I review each
   one before it's saved, so propose only notes worth keeping.

${api ? apiReplyFormat(p.batchId) : chatReplyFormat(p.batchId)}`;
}

const CHAT_QUESTIONS = `0. Questions come first, and usually there are none. Ask only if an answer would change
   an estimate by roughly 100 kcal or more, or would matter for future meals. Ask at most
   ${MAX_QUESTIONS}, together in one message, then wait for my answers before writing the JSON.
   Never ask anything listed under "Questions already asked". If I skip a question or
   don't know, use your best assumption and say so in the comment.`;

// On the API path nobody is there to answer before the reply (D28).
const API_QUESTIONS = `0. I'm not here to answer questions before you reply, so always give your best estimate
   now and state your assumptions in the comment. If an answer would change an estimate
   by roughly 100 kcal or more, or would matter for future meals, add up to ${MAX_QUESTIONS} short
   questions to "questions" (usually there are none). I'll answer them in my app and you'll
   get to revise. Never ask anything listed under "Questions already asked".`;

function revisionBlock(r: NonNullable<PromptInput["revision"]>): string {
  return `## Revising meal ${r.key}
You estimated this meal before. Your earlier estimate:
${JSON.stringify(r.previous)}
What I've told you since (answers to your questions, or a correction):
${r.input.trim()}
Revise the estimate with this. Keep whatever still holds, and say in the comment what
changed. Ask nothing that's answered here.

`;
}

function apiReplyFormat(batchId: string): string {
  const { asked: _asked, ...rest } = REPLY_EXAMPLE;
  const example = { ...rest, batch_id: batchId, questions: [{ topic: "<short topic>", question: "<a question for me>" }] };
  return `Set "model" to your own model name and version as you know it, or null if you don't know.
"questions" is [] unless you need to ask something. Every meal key above must appear
exactly once in "meals". Reply with ONLY the JSON object, in exactly this format:
${JSON.stringify(example, null, 2)}
`;
}

function chatReplyFormat(batchId: string): string {
  return `Set "model" to your own model name and version as you know it, or null if you don't know.
In "asked", list the questions you asked me in this chat with my answers (answer null if I
didn't answer); it's [] when you asked nothing. Every meal key above must appear exactly
once in "meals".

Your final reply has two parts, and nothing else:
1. A readable copy of everything in the JSON, for checking on a phone. Not a summary:
   every meal with every value (description, kcal, protein, carbs, fat, fiber,
   confidence, foods used, comment, or why it was skipped), every remembered-food change
   with its values and reason, the questions and answers, any spellings, the habits
   followed, every note edit with its reason, and the summary and suggestion. Use short lines and plain Markdown (a heading or bold line per meal,
   then short lines); no tables and no code blocks.
2. One JSON code block, with exactly the same content, in exactly this format:
\`\`\`json
${JSON.stringify({ ...REPLY_EXAMPLE, batch_id: batchId }, null, 2)}
\`\`\`
If I ask for a correction, change both parts the same way.
`;
}
