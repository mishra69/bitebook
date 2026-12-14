// Parsing and validating a pasted (or API) reply (docs/SPEC.md §6, bitebook.reply/1). This
// file is authoritative for the reply contract. Validation is all-or-nothing: any error
// means nothing is stored.
import { MAX_NOTE_EDITS, MAX_QUESTIONS, REPLY_SCHEMA } from "./prompt";
import { cleanSpellings } from "./spellings";

export const CONFIDENCES = ["low", "medium", "high"] as const;

export type MealResult = {
  key: string;
  skipped: boolean;
  skip_reason: string | null;
  description: string;
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  fiber_g: number | null; // asked for since prompt/7; null in older replies
  confidence: (typeof CONFIDENCES)[number] | null;
  foods_used: string[];
  comment: string | null;
};

export type RememberChange = {
  action: "add" | "update" | "retire";
  code: string | null;
  name: string;
  serving: string;
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  fiber_g: number | null;
  reason: string | null;
};

export type Reply = {
  schema: string;
  batch_id: string;
  model: string | null; // the model's own claim about itself (prompt/3); may be wrong
  meals: MealResult[];
  remember: RememberChange[];
  asked: { topic: string; question: string; answer: string | null }[];
  questions: { topic: string; question: string }[]; // API path: asked of the user, answered later (D28)
  spellings: string[]; // words a transcript got wrong, spelled right (prompt/12, D60); [] before
  followed: string[]; // habit labels a meal in the batch followed (prompt/14, D63); [] before
  note_edits: NoteEdit[]; // proposed notes, for the user to review (prompt/13, D62); [] before
  summary: { text: string; suggestion: string | null };
};

// A note the reply proposes: a new one (note null) or a rewrite of a labelled one ("N2").
export type NoteEdit = { note: string | null; text: string; reason: string | null };
const MAX_NOTE_LENGTH = 2000; // as the notes API allows

// Like spellings, a proposal for the user rather than data the estimates depend on, so a
// malformed one is dropped, never an error. Sample placeholders ("<…>") are dropped too.
export function cleanNoteEdits(raw: unknown): NoteEdit[] {
  if (!Array.isArray(raw)) return [];
  const out: NoteEdit[] = [];
  for (const e of raw) {
    if (!isObj(e)) continue;
    const t = str(e.text);
    if (!t || t.startsWith("<") || t.length > MAX_NOTE_LENGTH) continue;
    const label = str(e.note)?.toUpperCase() ?? null;
    if (out.some((x) => x.text === t)) continue;
    out.push({ note: label && /^N[1-9]\d*$/.test(label) ? label : null, text: t, reason: str(e.reason) });
    if (out.length >= MAX_NOTE_EDITS) break;
  }
  return out;
}

// Habit labels ("T2"), deduplicated; anything else is dropped, never an error.
export function cleanFollowed(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const v of raw) {
    const label = typeof v === "string" ? v.trim().toUpperCase() : "";
    if (/^T[1-9]\d*$/.test(label)) out.add(label);
  }
  return [...out].slice(0, 20);
}

// More than this is the model ignoring the cap of 2; keep a few as history, drop the rest.
const MAX_ASKED_KEPT = 5;

export type BatchFacts = { id: string; keys: string[]; activeCodes: string[] };

// Chat apps wrap JSON in ```json fences and sometimes add a sentence around it, and since
// prompt/9 the reply opens with a readable copy (D26), which may contain braces. So look
// inside the last ```json fence if there is one; then take the first balanced {...}
// object, respecting strings so braces inside them don't count.
export function extractJson(text: string): unknown {
  const fenced = [...text.matchAll(/```json[^\n]*\n([^]*?)```/gi)].at(-1);
  if (fenced) text = fenced[1];
  const start = text.indexOf("{");
  if (start < 0) throw new Error("No JSON object found in the pasted text.");
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) {
      try {
        return JSON.parse(text.slice(start, i + 1));
      } catch (e) {
        throw new Error(`The JSON doesn't parse: ${(e as Error).message}`);
      }
    }
  }
  throw new Error("The JSON object is incomplete. Was the reply cut off?");
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : null);
// The sample's "<…>" copied back, or empty: no value.
const placeholder = (v: string | null) => (v && !v.startsWith("<") ? v : null);

// The reply's "model" field, if it's a usable name. Never an error: it's a hint.
export function selfReportedModel(raw: unknown): string | null {
  if (!isObj(raw) || typeof raw.model !== "string") return null;
  const m = raw.model.trim();
  return m && m.length <= 80 && !m.startsWith("<") ? m : null; // "<…>" is the template echoed back
}

export function validateReply(raw: unknown, batch: BatchFacts): { reply: Reply | null; errors: string[] } {
  const errors: string[] = [];
  const err = (m: string) => void errors.push(m);
  if (!isObj(raw)) return { reply: null, errors: ["The reply isn't a JSON object."] };

  if (raw.schema !== REPLY_SCHEMA) err(`"schema" must be "${REPLY_SCHEMA}" (got ${JSON.stringify(raw.schema)}).`);
  if (raw.batch_id !== batch.id) err(`This reply is for batch ${JSON.stringify(raw.batch_id)}, not ${batch.id}. Was it pasted into the wrong batch?`);

  // Numbers: ≥ 0 or null. Models sometimes write "400" as a string; accept plain numerals.
  const num = (v: unknown, where: string): number | null => {
    if (v === null || v === undefined) return null;
    const n = typeof v === "string" && /^\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : v;
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0) {
      err(`${where} must be a number ≥ 0 or null (got ${JSON.stringify(v)}).`);
      return null;
    }
    return n;
  };
  const codes = (v: unknown, where: string): string[] => {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v) || !v.every((c) => typeof c === "string")) {
      err(`${where} must be a list of codes like ["F1"].`);
      return [];
    }
    for (const c of v) if (!batch.activeCodes.includes(c)) err(`${where} cites ${c}, which this batch's prompt didn't list.`);
    return v as string[];
  };

  const meals: MealResult[] = [];
  if (!Array.isArray(raw.meals)) err(`"meals" must be a list.`);
  else {
    const seen = new Set<string>();
    for (const [i, m] of raw.meals.entries()) {
      if (!isObj(m) || typeof m.key !== "string") {
        err(`meals[${i}] needs a "key".`);
        continue;
      }
      const at = `Meal ${m.key}`;
      if (seen.has(m.key)) err(`${at} appears more than once.`);
      seen.add(m.key);
      if (!batch.keys.includes(m.key)) err(`${at} isn't in this batch (its keys are ${batch.keys.join(", ")}).`);
      const skipped = m.skipped === true;
      const description = str(m.description);
      if (!skipped && !description) err(`${at} needs a description.`);
      const confidence = m.confidence ?? null;
      if (confidence !== null && !CONFIDENCES.includes(confidence as never)) err(`${at}: confidence must be low, medium or high.`);
      meals.push({
        key: m.key,
        skipped,
        skip_reason: str(m.skip_reason),
        description: description ?? "",
        kcal: num(m.kcal, `${at} kcal`),
        protein_g: num(m.protein_g, `${at} protein_g`),
        carbs_g: num(m.carbs_g, `${at} carbs_g`),
        fat_g: num(m.fat_g, `${at} fat_g`),
        fiber_g: num(m.fiber_g, `${at} fiber_g`),
        confidence: confidence as MealResult["confidence"],
        foods_used: codes(m.foods_used, `${at} foods_used`),
        comment: str(m.comment),
      });
    }
    const missing = batch.keys.filter((k) => !seen.has(k));
    if (missing.length) err(`The reply is missing meal${missing.length > 1 ? "s" : ""} ${missing.join(", ")}.`);
  }

  const remember: RememberChange[] = [];
  if (raw.remember !== undefined && raw.remember !== null && !Array.isArray(raw.remember)) err(`"remember" must be a list.`);
  for (const [i, r] of (Array.isArray(raw.remember) ? raw.remember : []).entries()) {
    const at = `remember[${i}]`;
    if (!isObj(r) || !["add", "update", "retire"].includes(r.action as string)) {
      err(`${at}: action must be add, update or retire.`);
      continue;
    }
    const action = r.action as RememberChange["action"];
    const code = typeof r.code === "string" ? r.code : null;
    if (action === "add" && code !== null) err(`${at}: "add" must have code null (the app assigns codes).`);
    if (action !== "add" && (code === null || !batch.activeCodes.includes(code))) {
      err(`${at}: ${action} needs one of this batch's codes (${batch.activeCodes.join(", ") || "none"}).`);
    }
    const name = str(r.name) ?? "";
    const serving = str(r.serving) ?? "";
    if (action !== "retire" && (!name || !serving)) err(`${at}: ${action} needs a name and a serving.`);
    remember.push({
      action, code, name, serving,
      kcal: num(r.kcal, `${at} kcal`),
      protein_g: num(r.protein_g, `${at} protein_g`),
      carbs_g: num(r.carbs_g, `${at} carbs_g`),
      fat_g: num(r.fat_g, `${at} fat_g`),
      fiber_g: num(r.fiber_g, `${at} fiber_g`),
      reason: str(r.reason),
    });
  }

  // "asked" is history, not data the estimates depend on: be forgiving about its form.
  const asked: Reply["asked"] = [];
  for (const q of Array.isArray(raw.asked) ? raw.asked : []) {
    const question = isObj(q) ? str(q.question) : null;
    if (!question || question.startsWith("<") || asked.length >= MAX_ASKED_KEPT) continue; // "<…>": the sample echoed back
    asked.push({ topic: (isObj(q) && str(q.topic)) || question.slice(0, 40), question, answer: isObj(q) ? str(q.answer) || null : null });
  }

  // Same forgiveness for the API path's open questions; the cap is the prompt's.
  const questions: Reply["questions"] = [];
  for (const q of Array.isArray(raw.questions) ? raw.questions : []) {
    const question = isObj(q) ? str(q.question) : null;
    if (!question || question.startsWith("<") || questions.length >= MAX_QUESTIONS) continue;
    questions.push({ topic: (isObj(q) && str(q.topic)) || question.slice(0, 40), question });
  }

  const summary = isObj(raw.summary) ? raw.summary : {};
  const reply: Reply = {
    schema: REPLY_SCHEMA,
    batch_id: batch.id,
    model: selfReportedModel(raw),
    meals,
    remember,
    asked,
    questions,
    // Like "asked", a hint rather than data the estimates depend on: never an error.
    spellings: cleanSpellings(raw.spellings),
    followed: cleanFollowed(raw.followed),
    note_edits: cleanNoteEdits(raw.note_edits),
    summary: { text: str(summary.text) ?? "", suggestion: placeholder(str(summary.suggestion)) },
  };
  return errors.length ? { reply: null, errors } : { reply, errors };
}

// The reply as a JSON Schema, for providers that can hold a model to one (OpenRouter's
// response_format). Strict-mode style: every field required, nullable ones typed as such.
// Not every model honours it, so validateReply above stays the real check.
const num = { type: ["number", "null"] };
const text = { type: ["string", "null"] };
const object = (properties: Record<string, unknown>) => ({
  type: "object",
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
});
export const REPLY_JSON_SCHEMA = object({
  schema: { type: "string" },
  batch_id: { type: "string" },
  model: text,
  meals: {
    type: "array",
    items: object({
      key: { type: "string" },
      skipped: { type: "boolean" },
      skip_reason: text,
      description: { type: "string" },
      kcal: num,
      protein_g: num,
      carbs_g: num,
      fat_g: num,
      fiber_g: num,
      confidence: { type: "string", enum: [...CONFIDENCES] },
      foods_used: { type: "array", items: { type: "string" } },
      comment: text,
    }),
  },
  remember: {
    type: "array",
    items: object({
      action: { type: "string", enum: ["add", "update", "retire"] },
      code: text,
      name: { type: "string" },
      serving: { type: "string" },
      kcal: num,
      protein_g: num,
      carbs_g: num,
      fat_g: num,
      fiber_g: num,
      reason: text,
    }),
  },
  questions: { type: "array", items: object({ topic: { type: "string" }, question: { type: "string" } }) },
  spellings: { type: "array", items: { type: "string" } },
  followed: { type: "array", items: { type: "string" } },
  note_edits: { type: "array", items: object({ note: text, text: { type: "string" }, reason: text }) },
  summary: object({ text: { type: "string" }, suggestion: text }),
});
