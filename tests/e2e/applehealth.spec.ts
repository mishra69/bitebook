import { expect, test, type APIRequestContext } from "@playwright/test";
import { openApp, seedMeal, sql } from "./helpers";

// The Apple Health export (D34): what the Shortcut is handed, and that a confirmed run is
// never handed out again. The Shortcut itself (Health samples) can only be checked on an iPhone.
test.describe.configure({ mode: "serial" });

const created: string[] = [];
let key = "";
const shortcut = (request: APIRequestContext, path: string, method: "GET" | "POST" = "GET", k = key) =>
  request.fetch(path, { method, headers: { Authorization: `Bearer ${k}` } });

// An analyzed meal whose estimate is `ageMin` minutes old: settled after 30 (D61).
async function analyzedMeal(request: APIRequestContext, takenAt: string, note: string, ageMin: number, fiber: number | null = 6) {
  const id = await seedMeal(request, takenAt, note);
  created.push(id);
  const at = new Date(Date.now() - ageMin * 60_000).toISOString();
  const payload = JSON.stringify({ key: "A", skipped: false, description: note, kcal: 512.34, protein_g: 20, carbs_g: 60, fat_g: 15, fiber_g: fiber, confidence: "medium", foods_used: [], comment: null });
  sql(`INSERT INTO batches (id, user_id, created_at, prompt_version, prompt_text, key_map, active_codes, status) VALUES ('B${id}', 'dev-user', '${at}', 'prompt/10', 'x', '{"A":"${id}"}', '[]', 'imported')`);
  sql(`INSERT INTO analyses (id, user_id, meal_id, batch_id, model, prompt_version, schema_version, skipped, payload, created_at) VALUES ('A${id}', 'dev-user', '${id}', 'B${id}', 'test', 'prompt/10', 'bitebook.reply/1', 0, '${payload}', '${at}')`);
  return id;
}

test.afterAll(async ({ request }) => {
  await request.delete("/api/apple-health/key");
  for (const id of created) await request.delete(`/api/meals/${id}`);
});

test("the Shortcut gets settled meals once, with a date and plain numbers, and confirms them", async ({ request }) => {
  expect((await shortcut(request, "/shortcut/meals", "GET", "bb_nope")).status()).toBe(401);
  key = (await (await request.post("/api/apple-health/key")).json()).key;
  expect(key).toMatch(/^bb_[\w-]{32}$/);

  const a = await analyzedMeal(request, "2026-10-26T08:30:00-07:00", "health breakfast", 120);
  const b = await analyzedMeal(request, "2026-10-26T13:00:00-07:00", "health lunch old estimate", 35, null); // just past 30 minutes
  const fresh = await analyzedMeal(request, "2026-10-26T19:00:00-07:00", "health dinner just analyzed", 25); // not yet

  const first = await (await shortcut(request, "/shortcut/meals")).json();
  const ids = first.meals.map((m: { id: string }) => m.id);
  expect(ids).toEqual(expect.arrayContaining([a, b]));
  expect(ids).not.toContain(fresh); // not settled yet
  // Held back, and the reply says why and until when (D50).
  expect(first.settling).toBeGreaterThanOrEqual(1);
  expect(first.next_ready).toMatch(/^\d{1,2}:\d{2} [AP]M$/);
  expect(first.message).toMatch(/^\d+ meals? to send\. \d+ waiting to settle, the next at \d{1,2}:\d{2} [AP]M/);
  const meal = first.meals.find((m: { id: string }) => m.id === a);
  expect(meal).toEqual({ id: a, date: "October 26, 2026 at 8:30 AM", date_iso: "2026-10-26T08:30:00-07:00", kcal: 512.3, protein_g: 20, carbs_g: 60, fat_g: 15, fiber_g: 6 });
  expect(first.meals.find((m: { id: string }) => m.id === b)).not.toHaveProperty("fiber_g"); // unknown, not zero
  expect(first.done_url).toMatch(/\/shortcut\/done\/[0-9A-Z]{26}$/);

  // Not confirmed: handed out again. Confirmed: never again.
  expect((await (await shortcut(request, "/shortcut/meals")).json()).meals.map((m: { id: string }) => m.id)).toContain(a);
  const done = await shortcut(request, new URL(first.done_url).pathname, "POST");
  const doneBody = await done.json();
  expect(doneBody).toMatchObject({ ok: true });
  expect(doneBody.message).toMatch(/^\d+ meals? logged\./);
  expect(doneBody.message).toContain("waiting to settle"); // the fresh one
  const next = (await (await shortcut(request, "/shortcut/meals")).json()).meals.map((m: { id: string }) => m.id);
  expect(next).not.toContain(a);
  expect(next).not.toContain(b);

  const status = await (await request.get("/api/apple-health")).json();
  expect(status.sent).toBeGreaterThanOrEqual(2);
  expect(status.last_run.meals).toBeGreaterThanOrEqual(2);
});

test("the Shortcut sends each day's burn, and Meals shows burn and deficit", async ({ page, request }) => {
  const day = (n: number) => new Date(Date.now() - n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  // A finished day with an analyzed meal (512 kcal), two days ago.
  await analyzedMeal(request, `${day(2)}T12:30:00-06:00`, "burn day lunch", 120);
  const lines = (pairs: [string, number][]) => pairs.map(([d, v]) => `${d}T00:00:00-06:00=${v}`).join("\n");
  const res = await shortcut(request, "/shortcut/energy", "POST");
  expect(res.status()).toBe(400); // no body
  const sent = await request.fetch("/shortcut/energy", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    data: { active: lines([[day(2), 612.5], [day(3), 400]]), resting: lines([[day(2), 1700], [day(3), 1650]]) + "\nnot a line" },
  });
  expect(await sent.json()).toMatchObject({ ok: true, days: 2, message: expect.stringContaining("Burn saved for 2 days") });
  // Sent again with new numbers (a late Watch sync): replaced, not added.
  await request.fetch("/shortcut/energy", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    data: { active: lines([[day(2), 700]]) },
  });
  // Or in the address, days separated by ";", for Shortcuts whose POST bodies never arrive (D53).
  const inUrl = await shortcut(request, `/shortcut/energy?active=${day(3)}=410;${day(4)}=300&resting=${encodeURIComponent(`${day(3)}=1640\n${day(4)}=1600`)}`);
  expect(await inUrl.json()).toMatchObject({ ok: true, days: 2 });
  expect((await shortcut(request, "/shortcut/energy")).status()).toBe(400);
  const { days } = await (await request.get(`/api/days?before=${day(1)}&limit=5`)).json();
  const d2 = days.find((d: { date: string }) => d.date === day(2));
  expect(d2).toMatchObject({ active_kcal: 700, resting_kcal: 1700 });
  expect((await (await request.get("/api/apple-health")).json()).energy.days).toBeGreaterThanOrEqual(2);

  // The day row: burned 2,400, ate its meals; the week card: usual burn and average deficit.
  await openApp(page);
  const row = page.locator("li.day").filter({ hasText: "Burned 2,400" });
  await expect(row.locator(".day-burn")).toContainText(/Burned 2,400 · (deficit|surplus) (≤ )?[\d,]+/);
  // Home: the last 7 days in rings, today dashed (D56).
  const week = page.locator(".week-rings");
  await expect(week.locator(".rings-day")).toHaveCount(8);
  await expect(week.locator(".rings-day.is-today svg.rings.today")).toHaveCount(1);
  await expect(week).toContainText(/Deficit \d+ of \d+/);
  await expect(week).not.toContainText("counted at");

  // Counting only part of Health's burn (D55): set in Settings, applied to past days too,
  // while the stored numbers stay as Health sent them.
  expect((await request.put("/api/apple-health/burn-pct", { data: { active: 40, resting: 90 } })).status()).toBe(400);
  await page.goto("/#/settings");
  const pct = page.locator(".burn-pct");
  await pct.getByLabel("Count active energy at").fill("80");
  await pct.getByLabel("Count resting energy at").fill("90");
  await pct.getByRole("button", { name: "Save" }).click();
  await expect(pct.getByRole("button", { name: "Save" })).toHaveCount(0);
  const after = (await (await request.get(`/api/days?before=${day(1)}&limit=5`)).json()).days.find((d: { date: string }) => d.date === day(2));
  expect(after).toMatchObject({ active_kcal: 560, resting_kcal: 1530 });
  expect(sql(`SELECT active_kcal FROM energy_days WHERE user_id = 'dev-user' AND date = '${day(2)}'`)[0].active_kcal).toBe(700);
  await openApp(page);
  await expect(page.locator("li.day").filter({ hasText: "Burned 2,090" })).toHaveCount(1);
  await expect(page.locator(".week-rings")).toContainText("active counted at 80%, resting at 90%");

  // Goals, set in Settings, score past days too; Trends shows the month, a day's numbers on tap.
  expect((await request.put("/api/goals", { data: { deficit_kcal: 10, protein_g: 20, fiber_g: 5 } })).status()).toBe(400);
  await page.goto("/#/settings");
  const goals = page.locator(".goals");
  await goals.getByLabel("Deficit").fill("1500");
  await goals.getByLabel("Protein").fill("20");
  await goals.getByLabel("Fiber").fill("5");
  await goals.getByRole("button", { name: "Save goals" }).click();
  await expect(goals.getByRole("button", { name: "Save goals" })).toHaveCount(0);
  await page.goto("/#/trends");
  const cal = page.locator(".rings-calendar");
  if (day(2).slice(0, 7) !== day(0).slice(0, 7)) await cal.getByRole("button", { name: "Previous month" }).click();
  const n2 = Number(day(2).slice(8));
  await cal.locator(".month-day").filter({ has: page.locator(`.tiny:text-is("${n2}")`) }).click();
  const detail = cal.locator(".day-detail");
  await expect(detail).toContainText(/Deficit[\s\S]*of 1,500 kcal/);
  await expect(detail).toContainText("Burned 2,090");
  await expect(cal).toContainText("Goals: 1,500 kcal deficit, 20 g protein, 5 g fiber");
  // Trends → Charts → deficit (D64): burned − eaten as bars, then eaten and burned as lines.
  const series = await (await request.get(`/api/series?from=${day(9)}&to=${day(0)}`)).json();
  expect(series.days.find((d: { date: string }) => d.date === day(2))).toMatchObject({ active_kcal: expect.any(Number) });
  expect((await request.get(`/api/series?from=${day(0)}&to=${day(9)}`)).status()).toBe(400);
  await page.getByRole("radio", { name: "Charts" }).click();
  const view = page.locator(".charts-view");
  await expect(view.locator(".readout").first()).toContainText(/Net (deficit|surplus) [\d,]+ kcal/);
  await expect(view.locator(".energy-chart .line.burned")).toHaveCount(1);
  await view.getByRole("radio", { name: "Year" }).click();
  await expect(view.locator(".deficit-chart text").filter({ hasText: /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)$/ })).toHaveCount(12);
  // This month opens as the 4 weeks to today, each bar a week's sum (D65).
  await view.locator(".chart-plot").first().press("ArrowRight");
  await view.getByRole("button", { name: /by week ›$/ }).click();
  await expect(view.getByRole("radio", { name: "4 weeks" })).toHaveAttribute("aria-checked", "true");
  await expect(view.locator(".deficit-chart text")).toHaveCount(4);
  await request.put("/api/goals", { data: { deficit_kcal: 500, protein_g: 130, fiber_g: 30 } });
  await request.put("/api/apple-health/burn-pct", { data: { active: 100, resting: 100 } });
});

test("a meal re-estimated after it was sent is counted, and a revoked key stops working", async ({ request }) => {
  const sentMeal = created[0];
  const at = new Date().toISOString();
  sql(`INSERT INTO analyses (id, user_id, meal_id, batch_id, model, prompt_version, schema_version, skipped, payload, created_at) VALUES ('R${sentMeal}', 'dev-user', '${sentMeal}', 'B${sentMeal}', 'test', 'prompt/10', 'bitebook.reply/1', 0, '{"kcal":700}', '${at}')`);
  expect((await (await request.get("/api/apple-health")).json()).changed_after).toBe(1);

  await request.delete("/api/apple-health/key");
  expect((await shortcut(request, "/shortcut/meals")).status()).toBe(401);
});

test("Settings sets it up: a key shown once, with the Shortcut steps", async ({ page }) => {
  await openApp(page, "#/settings");
  const card = page.locator(".apple-health");
  await card.getByRole("button", { name: "Set up the Shortcut" }).click();
  await expect(card.locator(".mono")).toHaveText(/^bb_[\w-]{32}$/);
  await expect(card.locator(".guide")).toContainText("Log Health Sample");
  // The guide's long address wraps: nothing on a phone scrolls sideways.
  const screen = page.locator("main.screen");
  expect(await screen.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await expect(card.locator(".guide")).toContainText("done_url");
  await page.reload();
  await expect(card.locator(".mono")).toHaveCount(0); // never shown again
  await expect(card).toContainText(/^.*On · /); // set up; the earlier run's history stays
});
