import { HANDLED } from "./handled";
import { Hono } from "hono";
import type { AppEnv } from "./index";
import { attachPhotos } from "./meals";
import type { Meal } from "../shared/meals";
import {
  DIGEST_DAYS,
  PROMPT_VERSION,
  batchKey,
  buildPrompt,
  computeTrend,
  habitLabel,
  noteLabel,
  photoFileName,
  type AskedQuestion,
  type DigestEntry,
  type PromptInput,
  type RememberedFood,
} from "../shared/prompt";
import { extractJson, validateReply } from "../shared/reply";
import { transcribeMeal } from "./transcribe";
import { isUlid, ulid } from "../shared/ulid";

// Most chat apps take up to 20 attachments in one message. Verify on the phone (SPEC §12).
export const MAX_PHOTOS_PER_BATCH = 20;

export type BatchView = {
  id: string;
  created_at: string;
  status: "open" | "imported" | "abandoned";
  prompt: string;
  reply_model: string | null;
  reply_model_reported: string | null;
  imported_at: string | null;
  summary: { text: string; suggestion: string | null } | null;
  asked: { topic: string; question: string; answer: string | null }[];
  entries: { key: string; meal: Meal; files: { photo_id: string; name: string }[] }[];
};

export const batches = new Hono<AppEnv>();

// Meals not yet analyzed (a skipped one is handled, D51) and not in an open batch.
const PENDING_SQL = `
  SELECT m.id, m.taken_at, m.tz, m.meal_type, m.note FROM meals m
  WHERE m.user_id = ?1 AND m.deleted_at IS NULL
    AND NOT ${HANDLED()}
    AND NOT EXISTS (SELECT 1 FROM batches b, json_each(b.key_map) k
                    WHERE b.user_id = ?1 AND b.status = 'open' AND k.value = m.id)
    AND NOT EXISTS (SELECT 1 FROM analysis_jobs j
                    WHERE j.user_id = ?1 AND j.meal_id = m.id AND j.status IN ('queued','running'))`;

batches.get("/batches/pending-meals", async (c) => {
  const user = c.get("user");
  const { results } = await c.env.DB.prepare(`${PENDING_SQL} ORDER BY m.taken_ms LIMIT 200`)
    .bind(user.id)
    .all<Omit<Meal, "photos">>();
  return c.json({ meals: await attachPhotos(c.env.DB, user.id, results), max_photos: MAX_PHOTOS_PER_BATCH });
});

// POST /api/batches {meal_ids} — freezes the selected meals into a batch with its prompt.
batches.post("/batches", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<{ meal_ids?: unknown }>().catch(() => ({}) as { meal_ids?: unknown });
  const ids = body.meal_ids;
  if (!Array.isArray(ids) || ids.length === 0 || !ids.every(isUlid) || new Set(ids).size !== ids.length) {
    return c.json({ error: "bad_request" }, 400);
  }
  const { results: rows } = await c.env.DB.prepare(
    `${PENDING_SQL} AND m.id IN (SELECT value FROM json_each(?2)) ORDER BY m.taken_ms`,
  )
    .bind(user.id, JSON.stringify(ids))
    .all<Omit<Meal, "photos">>();
  if (rows.length !== ids.length) return c.json({ error: "not_pending" }, 409); // gone, analyzed, or in another batch
  const meals = await attachPhotos(c.env.DB, user.id, rows);
  const photoCount = meals.reduce((n, m) => n + m.photos.length, 0);
  if (photoCount > MAX_PHOTOS_PER_BATCH) return c.json({ error: "too_many_photos", max: MAX_PHOTOS_PER_BATCH }, 413);

  const id = await buildBatch(c.env, user.id, meals, { channel: "chat" });
  const [batch] = await viewBatches(c.env.DB, user.id, "id = ?2", id);
  return c.json({ batch }, 201);
});

// Freezes meals into a batch with its prompt: what both paths hand to a model (D6, D28).
export async function buildBatch(
  env: Env,
  userId: string,
  meals: Meal[],
  opts: { channel: "chat" | "api"; revision?: PromptInput["revision"] },
): Promise<string> {
  // Voice notes: retry any transcription that hasn't succeeded yet, then use the text.
  const voices = new Map<string, { recorded_at: string | null; transcript: string | null }[]>();
  for (const m of meals) {
    const v = await transcribeMeal(env, userId, m.id);
    if (v.length) voices.set(m.id, v);
  }

  const [notes, kept, foods, digest, asked] = await Promise.all([
    env.DB.prepare("SELECT id, body FROM notes WHERE user_id = ?1 ORDER BY created_at").bind(userId).all<{ id: string; body: string }>(),
    env.DB.prepare("SELECT id, body FROM tips WHERE user_id = ?1 AND status = 'kept' ORDER BY created_at").bind(userId).all<{ id: string; body: string }>(),
    env.DB.prepare(
      "SELECT code, name, serving, kcal, protein_g, carbs_g, fat_g, fiber_g FROM foods WHERE user_id = ?1 AND status = 'active' ORDER BY CAST(substr(code, 2) AS INTEGER)",
    )
      .bind(userId)
      .all<RememberedFood>(),
    loadDigest(env.DB, userId),
    env.DB.prepare(
      "SELECT topic, question, answer, created_at AS asked_at FROM questions WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 60",
    )
      .bind(userId)
      .all<AskedQuestion>(),
  ]);

  const id = ulid();
  const keyMap = Object.fromEntries(meals.map((m, i) => [batchKey(i), m.id]));
  // The prompt labels notes N1, N2… in this order, skipping blank ones as buildPrompt does.
  const shownNotes = notes.results.filter((n) => n.body.trim());
  const noteMap = Object.fromEntries(shownNotes.map((n, i) => [noteLabel(i), n.id]));
  const tipMap = Object.fromEntries(kept.results.map((t, i) => [habitLabel(i), t.id]));
  const prompt = buildPrompt({
    batchId: id,
    channel: opts.channel,
    revision: opts.revision,
    notes: shownNotes.map((n) => n.body),
    habits: kept.results.map((t) => t.body),
    foods: foods.results,
    digest,
    trend: computeTrend(digest, Date.now()),
    asked: asked.results,
    meals: meals.map((m, i) => ({ key: batchKey(i), ...m, voices: voices.get(m.id) ?? [] })),
  });
  await env.DB.prepare(
    `INSERT INTO batches (id, user_id, created_at, prompt_version, prompt_text, key_map, active_codes, channel, note_map, tip_map)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
  )
    .bind(id, userId, new Date().toISOString(), PROMPT_VERSION, prompt, JSON.stringify(keyMap), JSON.stringify(foods.results.map((f) => f.code)), opts.channel, JSON.stringify(noteMap), JSON.stringify(tipMap))
    .run();
  return id;
}

// GET /api/batches?status=open&limit=50 — open batches, ready to hand over (again) or
// import; or the newest imported ones. Each batch costs a few queries and carries its whole
// prompt, so ask only for as many as are shown (Analyze shows the last one).
batches.get("/batches", async (c) => {
  const user = c.get("user");
  const status = c.req.query("status") ?? "open";
  if (!["open", "imported", "abandoned"].includes(status)) return c.json({ error: "bad_request" }, 400);
  const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 50) || 50, 1), 50);
  return c.json({ batches: await viewBatches(c.env.DB, user.id, "status = ?2 AND channel = 'chat'", status, limit) });
});

// POST /api/batches/:id/import {reply, model} — the pasted reply, validated all-or-nothing
// (SPEC §6). Stores one analysis per meal, applies remembered-food changes, closes the batch.
batches.post("/batches/:id/import", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<{ reply?: unknown; model?: unknown }>().catch(() => ({}) as { reply?: unknown; model?: unknown });
  const model = typeof body.model === "string" ? body.model.trim() : "";
  if (typeof body.reply !== "string" || !body.reply.trim()) return c.json({ errors: ["Paste the reply first."] }, 422);
  if (!model || model.length > 80) return c.json({ errors: ["Say which model wrote the reply."] }, 422);
  const r = await importReply(c.env.DB, user.id, c.req.param("id"), body.reply, model);
  return c.json(r.body, r.status);
});

export type RunUsage = { input_tokens: number | null; output_tokens: number | null; cost_usd: number | null; latency_ms: number };

// Validates a reply against its batch and stores it in one transaction: the analyses, the
// remembered-food changes and the questions, and closes the batch. Both paths end here.
export async function importReply(
  db: D1Database,
  userId: string,
  batchId: string,
  replyText: string,
  model: string,
  usage?: RunUsage, // API path: what the run cost
): Promise<{ status: 200 | 404 | 409 | 422; body: Record<string, unknown> }> {
  const batch = await db
    .prepare("SELECT id, status, channel, prompt_version, key_map, active_codes, note_map, tip_map FROM batches WHERE id = ?1 AND user_id = ?2")
    .bind(batchId, userId)
    .first<{ id: string; status: string; channel: "chat" | "api"; prompt_version: string; key_map: string; active_codes: string; note_map: string | null; tip_map: string | null }>();
  if (!batch) return { status: 404, body: { errors: ["This batch doesn't exist."] } };
  if (batch.status !== "open") return { status: 409, body: { errors: [`This batch is already ${batch.status}.`] } };
  const keyMap = JSON.parse(batch.key_map) as Record<string, string>;

  let raw: unknown;
  try {
    raw = extractJson(replyText);
  } catch (e) {
    return { status: 422, body: { errors: [(e as Error).message] } };
  }
  const { reply, errors } = validateReply(raw, { id: batch.id, keys: Object.keys(keyMap), activeCodes: JSON.parse(batch.active_codes) });
  if (!reply) return { status: 422, body: { errors } };

  // A meal purged since batching has no row to hang an analysis on; skip just that one.
  const { results: existing } = await db
    .prepare("SELECT id FROM meals WHERE user_id = ?1 AND id IN (SELECT value FROM json_each(?2))")
    .bind(userId, JSON.stringify(Object.values(keyMap)))
    .all<{ id: string }>();
  const present = new Set(existing.map((m) => m.id));

  const now = new Date().toISOString();
  const stmts: D1PreparedStatement[] = [];
  for (const m of reply.meals) {
    const mealId = keyMap[m.key];
    if (!present.has(mealId)) continue;
    stmts.push(
      db
        .prepare(
          `INSERT INTO analyses (id, user_id, meal_id, batch_id, model, prompt_version, schema_version, skipped, payload, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
        )
        .bind(ulid(), userId, mealId, batch.id, model, batch.prompt_version, reply.schema, m.skipped ? 1 : 0, JSON.stringify(m), now),
    );
  }
  const maxCode = await db
    .prepare("SELECT MAX(CAST(substr(code, 2) AS INTEGER)) AS n FROM foods WHERE user_id = ?1")
    .bind(userId)
    .first<{ n: number | null }>();
  let next = (maxCode?.n ?? 0) + 1;
  const remembered: { action: string; code: string; name: string }[] = [];
  for (const r of reply.remember) {
    if (r.action === "add") {
      const code = `F${next++}`;
      remembered.push({ action: "add", code, name: r.name });
      stmts.push(
        db
          .prepare(
            `INSERT INTO foods (id, user_id, code, name, serving, kcal, protein_g, carbs_g, fat_g, fiber_g, source_batch_id, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)`,
          )
          .bind(ulid(), userId, code, r.name, r.serving, r.kcal, r.protein_g, r.carbs_g, r.fat_g, r.fiber_g, batch.id, now),
      );
    } else if (r.action === "update") {
      remembered.push({ action: "update", code: r.code!, name: r.name });
      stmts.push(
        db
          .prepare(
            `UPDATE foods SET name = ?3, serving = ?4, kcal = ?5, protein_g = ?6, carbs_g = ?7, fat_g = ?8,
               fiber_g = ?9, source_batch_id = ?10, updated_at = ?11 WHERE user_id = ?1 AND code = ?2`,
          )
          .bind(userId, r.code, r.name, r.serving, r.kcal, r.protein_g, r.carbs_g, r.fat_g, r.fiber_g, batch.id, now),
      );
    } else {
      remembered.push({ action: "retire", code: r.code!, name: r.name });
      stmts.push(
        db
          .prepare("UPDATE foods SET status = 'retired', retired_at = ?3, source_batch_id = ?4, updated_at = ?3 WHERE user_id = ?1 AND code = ?2")
          .bind(userId, r.code, now, batch.id),
      );
    }
  }
  // Chat: questions already asked and answered there. API: questions waiting for the user,
  // tied to the batch's meal so the meal screen can show them (D28).
  const questionMeal = batch.channel === "api" ? Object.values(keyMap)[0] : null;
  const questions = batch.channel === "api" ? reply.questions.map((q) => ({ ...q, answer: null })) : reply.asked;
  for (const q of questions) {
    stmts.push(
      db
        .prepare("INSERT INTO questions (id, user_id, batch_id, topic, question, answer, created_at, meal_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)")
        .bind(ulid(), userId, batch.id, q.topic, q.question, q.answer, now, questionMeal),
    );
  }
  // Words the transcripts got wrong, spelled right: hints for the next voice notes (D60).
  for (const word of reply.spellings) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO spellings (user_id, word, added_at, last_used_at) VALUES (?1, ?2, ?3, ?3)
           ON CONFLICT (user_id, word) DO UPDATE SET last_used_at = ?3, uses = uses + 1`,
        )
        .bind(userId, word, now),
    );
  }
  // Notes it proposes wait for the user's review; a label it got wrong becomes a new note (D62).
  const noteMap = JSON.parse(batch.note_map ?? "{}") as Record<string, string>;
  for (const e of reply.note_edits) {
    stmts.push(
      db
        .prepare("INSERT INTO note_suggestions (id, user_id, batch_id, note_id, body, reason, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
        .bind(ulid(), userId, batch.id, (e.note && noteMap[e.note]) ?? null, e.text, e.reason, now),
    );
  }
  // Kept tips a meal followed: credit, counted on Coach (D63).
  const tipMap = JSON.parse(batch.tip_map ?? "{}") as Record<string, string>;
  const followedIds = reply.followed.map((t) => tipMap[t]).filter(Boolean);
  if (followedIds.length) {
    stmts.push(
      db
        .prepare("UPDATE tips SET follows = follows + 1, last_followed_at = ?3 WHERE user_id = ?1 AND id IN (SELECT value FROM json_each(?2))")
        .bind(userId, JSON.stringify(followedIds), now),
    );
  }
  // The habit tip, kept for the Coach screen (D62).
  if (reply.summary.suggestion) {
    stmts.push(
      db.prepare("INSERT INTO tips (id, user_id, batch_id, body, created_at) VALUES (?1, ?2, ?3, ?4, ?5)").bind(ulid(), userId, batch.id, reply.summary.suggestion, now),
    );
  }
  stmts.push(
    db
      .prepare(
        `UPDATE batches SET status = 'imported', reply_raw = ?3, reply_model = ?4, summary = ?5, imported_at = ?6,
           reply_model_reported = ?7, input_tokens = ?8, output_tokens = ?9, cost_usd = ?10, latency_ms = ?11
         WHERE id = ?1 AND user_id = ?2`,
      )
      .bind(batch.id, userId, replyText, model, JSON.stringify(reply.summary), now, reply.model,
        usage?.input_tokens ?? null, usage?.output_tokens ?? null, usage?.cost_usd ?? null, usage?.latency_ms ?? null),
  );
  await db.batch(stmts); // one transaction: all of it lands, or none of it

  return {
    status: 200,
    body: {
      ok: true,
      analyzed: reply.meals.filter((m) => !m.skipped).length,
      skipped: reply.meals.filter((m) => m.skipped).map((m) => ({ key: m.key, reason: m.skip_reason })),
      remembered,
      asked: reply.asked,
      questions: reply.questions,
      spellings: reply.spellings,
      note_edits: reply.note_edits.length,
      followed: followedIds.length,
      summary: reply.summary,
    },
  };
}

// POST /api/batches/:id/abandon — gives up on an open batch; its meals become pending again.
batches.post("/batches/:id/abandon", async (c) => {
  const user = c.get("user");
  const res = await c.env.DB.prepare("UPDATE batches SET status = 'abandoned' WHERE id = ?1 AND user_id = ?2 AND status = 'open'")
    .bind(c.req.param("id"), user.id)
    .run();
  return res.meta.changes ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
});

async function viewBatches(db: D1Database, userId: string, where: string, arg: string, limit = 50): Promise<BatchView[]> {
  const { results } = await db
    .prepare(
      `SELECT id, created_at, status, prompt_text, key_map, reply_model, reply_model_reported, imported_at, summary FROM batches
       WHERE user_id = ?1 AND ${where} ORDER BY created_at DESC LIMIT ?3`,
    )
    .bind(userId, arg, limit)
    .all<{
      id: string;
      created_at: string;
      status: BatchView["status"];
      prompt_text: string;
      key_map: string;
      reply_model: string | null;
      reply_model_reported: string | null;
      imported_at: string | null;
      summary: string | null;
    }>();
  const out: BatchView[] = [];
  for (const b of results) {
    const keyMap = JSON.parse(b.key_map) as Record<string, string>;
    const { results: rows } = await db
      .prepare("SELECT id, taken_at, tz, meal_type, note FROM meals WHERE user_id = ?1 AND id IN (SELECT value FROM json_each(?2))")
      .bind(userId, JSON.stringify(Object.values(keyMap)))
      .all<Omit<Meal, "photos">>();
    const meals = new Map((await attachPhotos(db, userId, rows)).map((m) => [m.id, m]));
    const { results: asked } = await db
      .prepare("SELECT topic, question, answer FROM questions WHERE user_id = ?1 AND batch_id = ?2 ORDER BY created_at")
      .bind(userId, b.id)
      .all<BatchView["asked"][number]>();
    out.push({
      id: b.id,
      created_at: b.created_at,
      status: b.status,
      prompt: b.prompt_text,
      reply_model: b.reply_model,
      reply_model_reported: b.reply_model_reported,
      imported_at: b.imported_at,
      summary: b.summary ? JSON.parse(b.summary) : null,
      asked,
      entries: Object.entries(keyMap)
        .filter(([, mealId]) => meals.has(mealId)) // a meal deleted after batching drops out
        .map(([key, mealId]) => {
          const meal = meals.get(mealId)!;
          return { key, meal, files: meal.photos.map((p) => ({ photo_id: p.id, name: photoFileName(key, p.position, p.taken_at ?? meal.taken_at) })) };
        }),
    });
  }
  return out;
}

// One entry per meal analyzed in the last DIGEST_DAYS days (its latest non-skipped analysis).
async function loadDigest(db: D1Database, userId: string): Promise<DigestEntry[]> {
  const since = Date.now() - DIGEST_DAYS * 86_400_000;
  const { results } = await db
    .prepare(
      `SELECT m.taken_at, m.meal_type, a.payload FROM meals m
       JOIN analyses a ON a.id = (SELECT id FROM analyses WHERE user_id = ?1 AND meal_id = m.id AND skipped = 0
                                  ORDER BY created_at DESC LIMIT 1)
       WHERE m.user_id = ?1 AND m.deleted_at IS NULL AND m.taken_ms >= ?2
       ORDER BY m.taken_ms DESC`,
    )
    .bind(userId, since)
    .all<{ taken_at: string; meal_type: DigestEntry["meal_type"]; payload: string }>();
  return results.map((r) => {
    const p = JSON.parse(r.payload) as Partial<DigestEntry> & { foods_used?: unknown };
    const n = (v: unknown) => (typeof v === "number" ? v : null);
    return {
      taken_at: r.taken_at,
      meal_type: r.meal_type,
      description: typeof p.description === "string" ? p.description : "meal",
      kcal: n(p.kcal),
      protein_g: n(p.protein_g),
      carbs_g: n(p.carbs_g),
      fat_g: n(p.fat_g),
      fiber_g: n(p.fiber_g),
      foods_used: Array.isArray(p.foods_used) ? p.foods_used.filter((x): x is string => typeof x === "string") : [],
    };
  });
}
