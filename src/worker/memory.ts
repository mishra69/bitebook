import { Hono } from "hono";
import type { AppEnv } from "./index";
import { isUlid, ulid } from "../shared/ulid";
import { KEEP_DAYS } from "../shared/spellings";
import { NOTE_BLANK } from "../shared/prompt";

// The user's side of memory (SPEC §3): notes they write, and remembered foods they can
// look at and retire. Replies maintain the foods; nothing here is required upkeep.
export const memory = new Hono<AppEnv>();
const MAX_NOTE = 2000;

memory.get("/notes", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, body, updated_at FROM notes WHERE user_id = ?1 ORDER BY created_at")
    .bind(c.get("user").id)
    .all();
  return c.json({ notes: results });
});

memory.post("/notes", async (c) => {
  const body = (await c.req.json<{ body?: unknown }>().catch(() => ({}) as { body?: unknown })).body;
  if (typeof body !== "string" || !body.trim() || body.length > MAX_NOTE) return c.json({ error: "bad_request" }, 400);
  const now = new Date().toISOString();
  const id = ulid();
  await c.env.DB.prepare("INSERT INTO notes (id, user_id, body, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)")
    .bind(id, c.get("user").id, body.trim(), now)
    .run();
  return c.json({ id }, 201);
});

memory.put("/notes/:id", async (c) => {
  const body = (await c.req.json<{ body?: unknown }>().catch(() => ({}) as { body?: unknown })).body;
  if (!isUlid(c.req.param("id")) || typeof body !== "string" || !body.trim() || body.length > MAX_NOTE) {
    return c.json({ error: "bad_request" }, 400);
  }
  const res = await c.env.DB.prepare("UPDATE notes SET body = ?3, updated_at = ?4 WHERE id = ?1 AND user_id = ?2")
    .bind(c.req.param("id"), c.get("user").id, body.trim(), new Date().toISOString())
    .run();
  return res.meta.changes ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
});

memory.delete("/notes/:id", async (c) => {
  const res = await c.env.DB.prepare("DELETE FROM notes WHERE id = ?1 AND user_id = ?2").bind(c.req.param("id"), c.get("user").id).run();
  return res.meta.changes ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
});

// Each food with how often it's been used: meals whose newest estimate lists its code, and
// the latest such meal. Derived at read time, so it's never stale and needs no backfill.
// It's what a later cleanup of rarely used foods will be judged on (SPEC §11).
memory.get("/foods", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT f.code, f.name, f.serving, f.kcal, f.protein_g, f.carbs_g, f.fat_g, f.fiber_g, f.status, f.created_at, f.updated_at,
       COALESCE(u.uses, 0) AS uses, u.last_used
     FROM foods f
     LEFT JOIN (
       SELECT j.value AS code, COUNT(*) AS uses, MAX(m.taken_at) AS last_used
       FROM meals m
       JOIN analyses a ON a.id = (SELECT id FROM analyses x WHERE x.user_id = ?1 AND x.meal_id = m.id AND x.skipped = 0
                                  ORDER BY x.created_at DESC LIMIT 1),
         json_each(json_extract(a.payload, '$.foods_used')) j
       WHERE m.user_id = ?1 AND m.deleted_at IS NULL
       GROUP BY j.value
     ) u ON u.code = f.code
     WHERE f.user_id = ?1 ORDER BY f.status, CAST(substr(f.code, 2) AS INTEGER)`,
  )
    .bind(c.get("user").id)
    .all();
  return c.json({ foods: results });
});

// Retire (or bring back) a remembered food: retired foods stay out of prompts.
memory.post("/foods/:code/:to{retire|restore}", async (c) => {
  const retire = c.req.param("to") === "retire";
  const now = new Date().toISOString();
  const res = await c.env.DB.prepare(
    "UPDATE foods SET status = ?3, retired_at = ?4, updated_at = ?5 WHERE user_id = ?1 AND code = ?2",
  )
    .bind(c.get("user").id, c.req.param("code"), retire ? "retired" : "active", retire ? now : null, now)
    .run();
  return res.meta.changes ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
});

// Questions a model asked before replying (prompt/4). Every prompt lists them so they aren't
// asked again; deleting one lets it be asked again.
memory.get("/questions", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, topic, question, answer, created_at FROM questions WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 200",
  )
    .bind(c.get("user").id)
    .all();
  return c.json({ questions: results });
});

memory.delete("/questions/:id", async (c) => {
  const res = await c.env.DB.prepare("DELETE FROM questions WHERE id = ?1 AND user_id = ?2").bind(c.req.param("id"), c.get("user").id).run();
  return res.meta.changes ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
});

// GET /api/spellings — the voice notes' spelling hints (D60), most recently used first, with
// whether each is still given to Whisper (used within KEEP_DAYS). Kept by the replies.
memory.get("/spellings", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT word, added_at, last_used_at, uses FROM spellings WHERE user_id = ?1 ORDER BY last_used_at DESC")
    .bind(c.get("user").id)
    .all<{ word: string; added_at: string; last_used_at: string; uses: number }>();
  return c.json({ spellings: results, keep_days: KEEP_DAYS });
});

// Notes a reply proposed (D62), waiting for review, with the note each would rewrite as it
// reads now (current null: a new note, or its note was deleted since, so it'd be added).
memory.get("/note-suggestions", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT s.id, s.note_id, s.body, s.reason, s.created_at, n.body AS current
     FROM note_suggestions s LEFT JOIN notes n ON n.id = s.note_id AND n.user_id = s.user_id
     WHERE s.user_id = ?1 AND s.status = 'pending' ORDER BY s.created_at`,
  )
    .bind(c.get("user").id)
    .all();
  return c.json({ suggestions: results });
});

// POST /api/note-suggestions/:id {action: "apply" | "dismiss", body?} — apply saves the note
// (body: the user's edit of it), replacing the one it rewrites if that still exists.
memory.post("/note-suggestions/:id", async (c) => {
  const user = c.get("user");
  const id = c.req.param("id");
  const req = await c.req.json<{ action?: unknown; body?: unknown }>().catch(() => ({}) as { action?: unknown; body?: unknown });
  if (!isUlid(id) || (req.action !== "apply" && req.action !== "dismiss")) return c.json({ error: "bad_request" }, 400);
  const s = await c.env.DB.prepare("SELECT note_id, body FROM note_suggestions WHERE id = ?1 AND user_id = ?2 AND status = 'pending'")
    .bind(id, user.id)
    .first<{ note_id: string | null; body: string }>();
  if (!s) return c.json({ error: "not_found" }, 404);
  const now = new Date().toISOString();
  const decide = (status: string) =>
    c.env.DB.prepare("UPDATE note_suggestions SET status = ?3, decided_at = ?4 WHERE id = ?1 AND user_id = ?2").bind(id, user.id, status, now);
  if (req.action === "dismiss") {
    await decide("dismissed").run();
    return c.json({ ok: true });
  }
  const body = (typeof req.body === "string" ? req.body : s.body).trim();
  if (!body || body.length > MAX_NOTE) return c.json({ error: "bad_request" }, 400);
  if (body.includes(NOTE_BLANK)) return c.json({ error: "blank_left", message: `Fill in the ${NOTE_BLANK} first.` }, 400);
  const existing = s.note_id
    ? await c.env.DB.prepare("SELECT 1 FROM notes WHERE id = ?1 AND user_id = ?2").bind(s.note_id, user.id).first()
    : null;
  const save = existing
    ? c.env.DB.prepare("UPDATE notes SET body = ?3, updated_at = ?4 WHERE id = ?1 AND user_id = ?2").bind(s.note_id, user.id, body, now)
    : c.env.DB.prepare("INSERT INTO notes (id, user_id, body, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)").bind(ulid(), user.id, body, now);
  await c.env.DB.batch([save, decide("applied")]);
  return c.json({ ok: true, replaced: Boolean(existing) });
});
