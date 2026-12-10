import { Hono, type MiddlewareHandler } from "hono";
import type { AppEnv } from "./index";
import { ulid } from "../shared/ulid";
import { send } from "./push";
import { signInNotice, type Outcome } from "../shared/signin";
export type { Outcome };

// Telling the operator about sign-ins (D58): an email the allow list refuses, and an allowed
// user's first sign-in. Each is logged; the operator (the first email in ALLOWED_EMAILS) gets
// a push, at most once a day per refused email so retries don't flood the phone.
type Env = AppEnv["Bindings"];

export const operatorEmail = (env: Env) => env.ALLOWED_EMAILS.split(",")[0].trim().toLowerCase();

export async function noteSignIn(env: Env, email: string, outcome: Outcome, now = Date.now()) {
  if (outcome === "first" && email === operatorEmail(env)) return;
  const at = new Date(now).toISOString();
  const recent =
    outcome === "refused" &&
    (await env.DB.prepare("SELECT 1 FROM sign_in_attempts WHERE email = ?1 AND outcome = 'refused' AND notified = 1 AND at >= ?2")
      .bind(email, new Date(now - 86_400_000).toISOString())
      .first());
  let push: unknown = null;
  if (!recent) {
    const op = await env.DB.prepare("SELECT id FROM users WHERE email = ?1").bind(operatorEmail(env)).first<{ id: string }>();
    if (!op) push = { error: "operator_has_not_signed_in" };
    else
      try {
        push = await send(env, op.id, { ...signInNotice(outcome, email), navigate: "#/admin", tag: `signin-${outcome}-${email}` });
      } catch (e) {
        push = { error: String(e) };
      }
  }
  await env.DB.prepare("INSERT INTO sign_in_attempts (id, email, outcome, at, notified, push) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
    .bind(ulid(), email, outcome, at, recent ? 0 : 1, push === null ? null : JSON.stringify(push))
    .run();
}

// GET /api/admin — the operator's page (D58), not linked from the app: every user with their
// status and what their automatic analysis has cost, the emails waiting for approval, and
// the recent sign-in attempts. Operator only.
export const admin = new Hono<AppEnv>();
// Only the operator: the first email in ALLOWED_EMAILS (or the local dev user).
const operatorOnly: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = c.get("user");
  const devOperator = c.env.AUTH_DISABLED === "1" && user.id === "dev-user"; // local and tests (requireUser checks localhost)
  if (!devOperator && user.email.toLowerCase() !== operatorEmail(c.env)) return c.json({ error: "operator_only" }, 403);
  return next();
};
admin.use("/admin", operatorOnly);
admin.use("/admin/*", operatorOnly);

admin.get("/admin", async (c) => {
  const user = c.get("user");
  const devOperator = c.env.AUTH_DISABLED === "1" && user.id === "dev-user";
  const config = c.env.ALLOWED_EMAILS.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  const { results: access } = await c.env.DB.prepare("SELECT email, status, updated_at FROM access").all<{ email: string; status: string; updated_at: string }>();
  const approved = access.filter((a) => a.status === "allowed").map((a) => a.email);
  const dismissed = new Set(access.filter((a) => a.status === "dismissed").map((a) => a.email));
  const listed = [...config, ...approved];
  const since30 = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const { results: users } = await c.env.DB.prepare(
    `SELECT u.id, u.email, u.created_at, u.last_login_at, u.api_model,
       (SELECT COUNT(*) FROM meals m WHERE m.user_id = u.id AND m.deleted_at IS NULL) AS meals,
       (SELECT MAX(taken_at) FROM meals m WHERE m.user_id = u.id AND m.deleted_at IS NULL) AS last_meal,
       (SELECT COUNT(*) FROM meals m WHERE m.user_id = u.id AND m.deleted_at IS NULL AND m.created_at >= ?1) AS meals_30d,
       (SELECT COALESCE(SUM(cost_usd), 0) FROM batches b WHERE b.user_id = u.id) AS cost_usd,
       (SELECT COALESCE(SUM(cost_usd), 0) FROM batches b WHERE b.user_id = u.id AND b.created_at >= ?1) AS cost_30d,
       EXISTS (SELECT 1 FROM health_keys k WHERE k.user_id = u.id AND k.revoked_at IS NULL) AS health
     FROM users u ORDER BY u.last_login_at DESC`,
  )
    .bind(since30)
    .all<{ id: string; email: string; created_at: string; last_login_at: string; api_model: string | null; meals: number; last_meal: string | null; meals_30d: number; cost_usd: number; cost_30d: number; health: number }>();
  const signedIn = new Set(users.map((u) => u.email.toLowerCase()));
  const { results: refused } = await c.env.DB.prepare(
    "SELECT email, COUNT(*) AS tries, MIN(at) AS first_at, MAX(at) AS last_at FROM sign_in_attempts WHERE outcome = 'refused' GROUP BY email ORDER BY last_at DESC",
  ).all<{ email: string; tries: number; first_at: string; last_at: string }>();
  const { results: attempts } = await c.env.DB.prepare("SELECT email, outcome, at, notified FROM sign_in_attempts ORDER BY at DESC LIMIT 50").all<{
    email: string;
    outcome: Outcome;
    at: string;
    notified: number;
  }>();
  return c.json({
    users: users
      .filter((u) => u.id !== "dev-user" || devOperator)
      .map(({ id, ...u }) => ({
        ...u,
        status: listed.includes(u.email.toLowerCase()) || (devOperator && id === "dev-user") ? "active" : "removed",
        in_config: config.includes(u.email.toLowerCase()) || (devOperator && id === "dev-user"),
      })),
    // On the list but never signed in, and refused emails not (yet) on it.
    invited: listed.filter((e) => !signedIn.has(e)).map((e) => ({ email: e, in_config: config.includes(e) })),
    waiting: refused.filter((r) => !listed.includes(r.email) && !dismissed.has(r.email)),
    attempts,
  });
});

// POST /api/admin/access {email, status: allowed|removed|dismissed} — approve, take back or
// dismiss an email (D59). Emails in ALLOWED_EMAILS are managed there, not here.
admin.post("/admin/access", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { email?: unknown; status?: unknown } | null;
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const status = body?.status;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return c.json({ error: "email" }, 400);
  if (status !== "allowed" && status !== "removed" && status !== "dismissed") return c.json({ error: "status" }, 400);
  if (c.env.ALLOWED_EMAILS.split(",").map((e) => e.trim().toLowerCase()).includes(email)) return c.json({ error: "in_config" }, 409);
  await c.env.DB.prepare(
    "INSERT INTO access (email, status, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT (email) DO UPDATE SET status = ?2, updated_at = ?3",
  )
    .bind(email, status, new Date().toISOString())
    .run();
  return c.json({ ok: true });
});
