import { readFileSync } from "node:fs";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { fixture, openApp, seedMeal } from "./helpers";

test.describe.configure({ mode: "serial" });

// D62: a reply's proposed notes wait for one-tap review; its habit tip goes to Coach.
const realReply = JSON.parse(readFileSync(fixture("replies/real-2026-10-18.txt"), "utf8"));
// Older than the 7-day trend, so these meals never move another test's numbers.
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

async function clearPending(request: APIRequestContext) {
  for (const b of (await (await request.get("/api/batches?status=open")).json()).batches) await request.post(`/api/batches/${b.id}/abandon`);
  for (const m of (await (await request.get("/api/batches/pending-meals")).json()).meals) await request.delete(`/api/meals/${m.id}`);
}
const noteBodies = async (request: APIRequestContext) =>
  ((await (await request.get("/api/notes")).json()).notes as { body: string }[]).map((n) => n.body);

test("proposed notes are added, replace their note, or get filled in with one tap; the tip lands in Coach", async ({ page, request }) => {
  await clearPending(request);
  expect((await request.post("/api/notes", { data: { body: "Coach test bowl is 400 ml." } })).status()).toBe(201);
  const a = await seedMeal(request, `${daysAgo(61)}T12:00:00-06:00`, "coach A");
  const b = await seedMeal(request, `${daysAgo(61)}T19:00:00-06:00`, "coach B");
  const batch = (await (await request.post("/api/batches", { data: { meal_ids: [a, b] } })).json()).batch;
  // The prompt labels notes so a reply can name the one to rewrite.
  const label = (batch.prompt as string).match(/\[(N\d+)\] Coach test bowl is 400 ml\./)![1];

  const reply = structuredClone(realReply);
  reply.batch_id = batch.id;
  reply.summary.suggestion = "Coach test: put the chips in a bowl and put the bag away.";
  reply.note_edits = [
    { note: label, text: "Coach test bowl is 500 ml.", reason: "You said the new bowls are bigger." },
    { note: null, text: "Coach test hummus bowl, full = ¼ cup (~140 kcal)", reason: "You measured it." },
    { note: null, text: "Coach test ice cream: ___ brand, 1 cup", reason: "Brand changes it by 150 kcal." },
  ];
  const res = await request.post(`/api/batches/${batch.id}/import`, { data: { reply: JSON.stringify(reply), model: "test model" } });
  expect(res.status()).toBe(200);
  expect((await res.json()).note_edits).toBe(3);

  // A blank can't be saved, whoever asks.
  const pending = (await (await request.get("/api/note-suggestions")).json()).suggestions as { id: string; body: string }[];
  const blank = pending.find((s) => s.body.includes("___"))!;
  expect((await request.post(`/api/note-suggestions/${blank.id}`, { data: { action: "apply" } })).status()).toBe(400);

  await openApp(page, "#/analyze");
  const section = page.getByRole("region", { name: "Suggested notes" });
  await expect(section.locator(".note-suggestion")).toHaveCount(3);

  // A rewrite shows the note as it is now, and Replace swaps it.
  const change = section.getByRole("article", { name: "Suggested change to a note" });
  await expect(change).toContainText("Now: Coach test bowl is 400 ml.");
  await change.getByRole("button", { name: "Replace" }).click();
  await expect(page.locator(".toast")).toContainText("Note updated.");
  expect(await noteBodies(request)).toContain("Coach test bowl is 500 ml.");
  expect(await noteBodies(request)).not.toContain("Coach test bowl is 400 ml.");

  // A new one: Add.
  const hummus = section.getByRole("article", { name: "Suggested note" }).filter({ hasText: "hummus" });
  await hummus.getByRole("button", { name: "Add" }).click();
  await expect(hummus).toHaveCount(0);
  expect(await noteBodies(request)).toContain("Coach test hummus bowl, full = ¼ cup (~140 kcal)");

  // One with a blank: only "Fill in", and Save waits until the blank is gone.
  const iceCream = section.getByRole("article", { name: "Suggested note" }).filter({ hasText: "ice cream" });
  await expect(iceCream.getByRole("button", { name: "Add" })).toHaveCount(0);
  await iceCream.getByRole("button", { name: "Fill in" }).click();
  const editing = section.locator(".note-suggestion"); // the last one left; its text is in the box now
  await expect(editing.getByRole("button", { name: "Save note" })).toBeDisabled();
  await editing.locator("textarea").fill("Coach test ice cream: Tillamook, 1 cup");
  await editing.getByRole("button", { name: "Save note" }).click();
  await expect(section).toHaveCount(0); // all reviewed
  expect(await noteBodies(request)).toContain("Coach test ice cream: Tillamook, 1 cup");

  // The habit tip is on Coach, reached from the avatar menu.
  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("menuitem", { name: "Coach" }).click();
  const coach = page.getByRole("region", { name: "Coach" });
  const tip = coach.locator(".tip", { hasText: "Coach test: put the chips in a bowl" });
  await expect(tip).toBeVisible();
  await tip.getByRole("button", { name: "Keep" }).click();
  await expect(coach.locator(".tips").first().locator(".tip", { hasText: "Coach test" })).toBeVisible(); // pinned under My tips
  await coach.locator(".tip", { hasText: "Coach test" }).getByRole("button", { name: "Dismiss" }).click();
  await expect(coach.locator(".tip", { hasText: "Coach test" })).toHaveCount(0);
  await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
  await expect(coach.locator(".tip", { hasText: "Coach test" }).getByRole("button", { name: "Unpin" })).toBeVisible(); // back, still kept
});

test("a reply without a tip or note edits adds nothing to Coach or Memory", async ({ request }) => {
  await clearPending(request);
  const before = ((await (await request.get("/api/tips")).json()).tips as unknown[]).length;
  const a = await seedMeal(request, `${daysAgo(62)}T12:00:00-06:00`, "coach C");
  const b = await seedMeal(request, `${daysAgo(62)}T19:00:00-06:00`, "coach D");
  const batch = (await (await request.post("/api/batches", { data: { meal_ids: [a, b] } })).json()).batch;
  const reply = structuredClone(realReply);
  reply.batch_id = batch.id;
  reply.summary.suggestion = null;
  expect((await request.post(`/api/batches/${batch.id}/import`, { data: { reply: JSON.stringify(reply), model: "test model" } })).status()).toBe(200);
  expect(((await (await request.get("/api/tips")).json()).tips as unknown[]).length).toBe(before);
  expect((await (await request.get("/api/note-suggestions")).json()).suggestions).toEqual([]);
});

test("kept tips go into the prompt as habits, and a reply that credits one shows on Coach (D63)", async ({ page, request }) => {
  await clearPending(request);
  // The kept tip from the first test (prompt/14 lists only kept tips).
  const kept = ((await (await request.get("/api/tips")).json()).tips as { id: string; body: string; status: string }[]).find((t) => t.body.startsWith("Coach test:"))!;
  expect(kept.status).toBe("kept");
  const a = await seedMeal(request, `${daysAgo(63)}T12:00:00-06:00`, "coach E");
  const b = await seedMeal(request, `${daysAgo(63)}T19:00:00-06:00`, "coach F");
  const batch = (await (await request.post("/api/batches", { data: { meal_ids: [a, b] } })).json()).batch;
  const label = (batch.prompt as string).match(/\[(T\d+)\] Coach test: put the chips in a bowl/)![1];

  const reply = structuredClone(realReply);
  reply.batch_id = batch.id;
  reply.followed = [label, "T99"]; // an unknown label is ignored
  const res = await request.post(`/api/batches/${batch.id}/import`, { data: { reply: JSON.stringify(reply), model: "test model" } });
  expect((await res.json()).followed).toBe(1);

  await openApp(page, "#/coach");
  await expect(page.locator(".tip", { hasText: "Coach test:" }).locator(".followed")).toContainText("Followed once");
});
