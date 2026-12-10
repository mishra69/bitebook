import { expect, test } from "@playwright/test";
import { openApp, sql } from "./helpers";

// The operator's page (D58): reached only by its address, it lists users with their cost,
// emails waiting for approval, and recent sign-in attempts. Sign-in itself needs Google, so
// the attempts are seeded here; the dev user stands in for the operator (localhost only).
test("the operator's page shows users, who's waiting for approval, and recent attempts", async ({ page, request }) => {
  const now = Date.now();
  const at = (minsAgo: number) => new Date(now - minsAgo * 60_000).toISOString();
  sql(
    `DELETE FROM sign_in_attempts; ` +
      `INSERT INTO sign_in_attempts (id, email, outcome, at, notified) VALUES ('S1', 'stranger@example.com', 'refused', '${at(30)}', 1), ('S2', 'stranger@example.com', 'refused', '${at(5)}', 0), ('S3', 'friend@example.com', 'first', '${at(60)}', 1); ` +
      `INSERT INTO users (id, google_sub, email, created_at, last_login_at) VALUES ('dev-user', 'dev-user', 'dev@localhost', datetime('now'), datetime('now')) ON CONFLICT DO NOTHING; ` +
      `INSERT INTO batches (id, user_id, created_at, prompt_version, prompt_text, key_map, active_codes, status, channel, cost_usd) VALUES ('ADMIN-B1', 'dev-user', '${at(10)}', 'p', 'x', '{}', '[]', 'imported', 'api', 0.42)`,
  );
  const data = await (await request.get("/api/admin")).json();
  expect(data.waiting).toEqual([expect.objectContaining({ email: "stranger@example.com", tries: 2 })]);
  expect(data.users.find((u: { email: string }) => u.email === "dev@localhost")).toMatchObject({ status: "active", cost_30d: expect.any(Number) });

  await openApp(page, "#/admin");
  const admin = page.locator(".admin");
  await expect(admin).toContainText("Waiting for approval");
  await expect(admin.locator(".admin-list").first()).toContainText("stranger@example.com");
  await expect(admin).toContainText("2 attempts");
  await expect(admin.locator(".admin-user", { hasText: "dev@localhost" })).toContainText(/\$\d+\.\d\d last 30 days/);
  await expect(admin).toContainText("First sign-in: friend@example.com");
  await expect(admin).toContainText("no push (already told today)");
  // Linked from nowhere: the avatar menu doesn't offer it.
  await page.getByRole("button", { name: "Account" }).click();
  await expect(page.getByRole("menuitem", { name: /admin/i })).toHaveCount(0);
  sql("DELETE FROM sign_in_attempts; DELETE FROM batches WHERE id = 'ADMIN-B1'");
});
