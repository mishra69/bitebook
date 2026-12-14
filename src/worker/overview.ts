import { HANDLED } from "./handled";
import { counted } from "../shared/energy";
import { validGoals } from "../shared/rings";
import { Hono } from "hono";
import type { AppEnv } from "./index";

// GET /api/overview?days=30 — what Today and Trends show (D30): totals per local day from
// each meal's newest estimate, the model's questions waiting for an answer, its latest
// comment, and whether the chat handoff has work to do.
export const overview = new Hono<AppEnv>();

export type DayTotals = {
  date: string; // YYYY-MM-DD, the meal's own local date
  meals: number;
  analyzed: number;
  analyzing: number;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  fiber_meals: number; // analyzed meals with a fiber estimate (prompt/7 on)
  // The day's burn from Apple Health (D52), null until the Shortcut has sent it, counted at
  // the user's percentages (D55).
  active_kcal: number | null;
  resting_kcal: number | null;
};

// Totals per local day for the user's meals matching `where` (?2, ?3… bound to `args`).
async function dayTotals(db: D1Database, userId: string, where: string, ...args: (string | number)[]) {
  const { results: rows } = await db
    .prepare(
      `SELECT substr(m.taken_at, 1, 10) AS date, a.payload, ${HANDLED()} AS handled,
         EXISTS (SELECT 1 FROM analysis_jobs j WHERE j.user_id = ?1 AND j.meal_id = m.id AND j.status IN ('queued','running')) AS busy
       FROM meals m
       LEFT JOIN analyses a ON a.id = (SELECT id FROM analyses x WHERE x.user_id = ?1 AND x.meal_id = m.id AND x.skipped = 0
                                       ORDER BY x.created_at DESC LIMIT 1)
       WHERE m.user_id = ?1 AND m.deleted_at IS NULL AND ${where}`,
    )
    .bind(userId, ...args)
    .all<{ date: string; payload: string | null; handled: number; busy: number }>();
  const byDate = new Map<string, DayTotals>();
  for (const r of rows) {
    const d = byDate.get(r.date) ?? { date: r.date, meals: 0, analyzed: 0, analyzing: 0, kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0, fiber_meals: 0, active_kcal: null, resting_kcal: null };
    d.meals++;
    // Handled but with no counted estimate: skipped by the model, so it adds nothing (D51).
    if (r.handled && !r.payload) d.analyzed++;
    else if (r.payload) {
      const p = JSON.parse(r.payload) as Record<string, unknown>;
      const n = (k: string) => (typeof p[k] === "number" ? (p[k] as number) : 0);
      d.analyzed++;
      d.kcal += n("kcal");
      d.protein_g += n("protein_g");
      d.carbs_g += n("carbs_g");
      d.fat_g += n("fat_g");
      if (typeof p.fiber_g === "number") {
        d.fiber_g += p.fiber_g;
        d.fiber_meals++;
      }
    } else if (r.busy) d.analyzing++;
    byDate.set(r.date, d);
  }
  if (byDate.size) {
    const dates = [...byDate.keys()].sort();
    const pct = await burnPct(db, userId);
    const { results: burn } = await db
      .prepare("SELECT date, active_kcal, resting_kcal FROM energy_days WHERE user_id = ?1 AND date BETWEEN ?2 AND ?3")
      .bind(userId, dates[0], dates[dates.length - 1])
      .all<{ date: string; active_kcal: number | null; resting_kcal: number | null }>();
    for (const b of burn) {
      const d = byDate.get(b.date);
      if (d) Object.assign(d, { active_kcal: counted(b.active_kcal, pct.active), resting_kcal: counted(b.resting_kcal, pct.resting) });
    }
  }
  return byDate;
}

// How much of Health's burn the user counts (D55), as whole percentages.
export async function burnPct(db: D1Database, userId: string) {
  const r = await db.prepare("SELECT active_pct, resting_pct FROM users WHERE id = ?1").bind(userId).first<{ active_pct: number; resting_pct: number }>();
  return { active: r?.active_pct ?? 100, resting: r?.resting_pct ?? 100 };
}

const isDate = (s: string | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

// GET /api/days?before=YYYY-MM-DD&limit=30 — the days with meals before that local date,
// newest first, with their totals: the collapsed rows of earlier days on Meals (D39).
// next_before pages further back (null when there's nothing older).
overview.get("/days", async (c) => {
  const user = c.get("user");
  const before = c.req.query("before");
  if (!isDate(before)) return c.json({ error: "before" }, 400);
  const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 30) || 30, 1), 92);
  const { results: dates } = await c.env.DB.prepare(
    `SELECT DISTINCT substr(taken_at, 1, 10) AS date FROM meals
     WHERE user_id = ?1 AND deleted_at IS NULL AND substr(taken_at, 1, 10) < ?2 ORDER BY date DESC LIMIT ?3`,
  )
    .bind(user.id, before, limit + 1)
    .all<{ date: string }>();
  const page = dates.slice(0, limit);
  if (!page.length) return c.json({ days: [], next_before: null });
  const oldest = page[page.length - 1].date;
  const byDate = await dayTotals(c.env.DB, user.id, "substr(m.taken_at, 1, 10) BETWEEN ?2 AND ?3", oldest, page[0].date);
  return c.json({
    days: page.map((d) => byDate.get(d.date)!),
    next_before: dates.length > limit ? oldest : null,
  });
});

overview.get("/overview", async (c) => {
  const user = c.get("user");
  const days = Math.min(Math.max(Number(c.req.query("days") ?? 30) || 30, 1), 92);
  // A day of slack, since a meal's local date can be "tomorrow" in UTC terms and back.
  const since = Date.now() - (days + 1) * 86_400_000;
  const byDate = await dayTotals(c.env.DB, user.id, "m.taken_ms >= ?2", since);

  const [questions, latest, settings, chatWaiting, chatOpen] = await Promise.all([
    c.env.DB.prepare(
      `SELECT q.id, q.question, m.id AS meal_id, m.taken_at, m.meal_type FROM questions q JOIN meals m ON m.id = q.meal_id
       WHERE q.user_id = ?1 AND q.answer IS NULL AND m.deleted_at IS NULL ORDER BY q.created_at DESC LIMIT 10`,
    )
      .bind(user.id)
      .all<{ id: string; question: string; meal_id: string; taken_at: string; meal_type: string | null }>(),
    c.env.DB.prepare(
      "SELECT summary, reply_model, imported_at, channel FROM batches WHERE user_id = ?1 AND status = 'imported' AND summary IS NOT NULL ORDER BY imported_at DESC LIMIT 1",
    )
      .bind(user.id)
      .first<{ summary: string; reply_model: string; imported_at: string; channel: string }>(),
    c.env.DB.prepare("SELECT api_model, active_pct, resting_pct, goal_deficit_kcal, goal_protein_g, goal_fiber_g FROM users WHERE id = ?1")
      .bind(user.id)
      .first<{ api_model: string | null; active_pct: number; resting_pct: number; goal_deficit_kcal: number; goal_protein_g: number; goal_fiber_g: number }>(),
    // Same rule as the Analyze screen's list: not analyzed, not in an open batch, not queued.
    c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM meals m WHERE m.user_id = ?1 AND m.deleted_at IS NULL
         AND NOT ${HANDLED()}
         AND NOT EXISTS (SELECT 1 FROM batches b, json_each(b.key_map) k WHERE b.user_id = ?1 AND b.status = 'open' AND k.value = m.id)
         AND NOT EXISTS (SELECT 1 FROM analysis_jobs j WHERE j.user_id = ?1 AND j.meal_id = m.id AND j.status IN ('queued','running'))`,
    )
      .bind(user.id)
      .first<{ n: number }>(),
    // Batches handed to a chat and still waiting for their reply to be pasted back.
    c.env.DB.prepare("SELECT COUNT(*) AS n FROM batches WHERE user_id = ?1 AND status = 'open' AND channel = 'chat'").bind(user.id).first<{ n: number }>(),
  ]);

  return c.json({
    days: [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date)),
    questions: questions.results,
    latest: latest ? { ...(JSON.parse(latest.summary) as { text: string; suggestion: string | null }), model: latest.reply_model, at: latest.imported_at } : null,
    auto_model: settings?.api_model ?? null,
    burn_pct: { active: settings?.active_pct ?? 100, resting: settings?.resting_pct ?? 100 },
    goals: { deficit_kcal: settings?.goal_deficit_kcal ?? 500, protein_g: settings?.goal_protein_g ?? 130, fiber_g: settings?.goal_fiber_g ?? 30 },
    chat_waiting: chatWaiting?.n ?? 0,
    chat_open: chatOpen?.n ?? 0,
  });
});

// PUT /api/goals {deficit_kcal, protein_g, fiber_g} — the rings' daily goals (D56), whole
// numbers. Days are scored when read, so past days follow the new goals too.
overview.put("/goals", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!validGoals(body)) return c.json({ error: "goals" }, 400);
  await c.env.DB.prepare("UPDATE users SET goal_deficit_kcal = ?2, goal_protein_g = ?3, goal_fiber_g = ?4 WHERE id = ?1")
    .bind(c.get("user").id, body.deficit_kcal, body.protein_g, body.fiber_g)
    .run();
  return c.json({ ok: true, goals: { deficit_kcal: body.deficit_kcal, protein_g: body.protein_g, fiber_g: body.fiber_g } });
});

// GET /api/series?from=YYYY-MM-DD&to=YYYY-MM-DD — each day's totals and burn in a period
// (at most 400 days), for Trends → Charts (D64), and the first day with a meal, so paging
// back knows where to stop. The chart decides which days count.
overview.get("/series", async (c) => {
  const user = c.get("user");
  const from = c.req.query("from");
  const to = c.req.query("to");
  if (!isDate(from) || !isDate(to) || from > to || Date.parse(to) - Date.parse(from) > 400 * 86_400_000) return c.json({ error: "range" }, 400);
  const [byDate, first] = await Promise.all([
    dayTotals(c.env.DB, user.id, "substr(m.taken_at, 1, 10) BETWEEN ?2 AND ?3", from, to),
    c.env.DB.prepare("SELECT MIN(substr(taken_at, 1, 10)) AS d FROM meals WHERE user_id = ?1 AND deleted_at IS NULL").bind(user.id).first<{ d: string | null }>(),
  ]);
  return c.json({ days: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)), first: first?.d ?? null });
});
