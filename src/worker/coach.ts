import { Hono } from "hono";
import type { AppEnv } from "./index";
import { isUlid } from "../shared/ulid";

// The Coach screen (D62): every habit tip a reply gave, newest first, with the ones the
// user kept pinned on top. Dismissed ones are hidden.
export const coach = new Hono<AppEnv>();

coach.get("/tips", async (c) => {
  const user = c.get("user");
  const [tips, dismissed] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT id, body, created_at, status, follows, last_followed_at FROM tips WHERE user_id = ?1 AND status != 'dismissed'
       ORDER BY status = 'kept' DESC, created_at DESC`,
    ).bind(user.id),
    c.env.DB.prepare("SELECT COUNT(*) AS n FROM tips WHERE user_id = ?1 AND status = 'dismissed'").bind(user.id),
  ]);
  return c.json({ tips: tips.results, dismissed: (dismissed.results[0] as { n: number }).n });
});

// POST /api/tips/:id {status: "kept" | "open" | "dismissed"}
coach.post("/tips/:id", async (c) => {
  const status = (await c.req.json<{ status?: unknown }>().catch(() => ({}) as { status?: unknown })).status;
  if (!isUlid(c.req.param("id")) || typeof status !== "string" || !["kept", "open", "dismissed"].includes(status)) {
    return c.json({ error: "bad_request" }, 400);
  }
  const res = await c.env.DB.prepare("UPDATE tips SET status = ?3, decided_at = ?4 WHERE id = ?1 AND user_id = ?2")
    .bind(c.req.param("id"), c.get("user").id, status, new Date().toISOString())
    .run();
  return res.meta.changes ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
});
