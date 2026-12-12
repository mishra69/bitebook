import { describe, expect, it } from "vitest";
import { HINT_LEAD, buildHint, cleanSpellings, inExpectedScript, wordsIn } from "../../src/shared/spellings";
import { validateReply } from "../../src/shared/reply";
import { buildPrompt, REPLY_SCHEMA } from "../../src/shared/prompt";

describe("spelling hints for voice notes (D60)", () => {
  it("keeps short words from a reply, dropping placeholders, long phrases and repeats", () => {
    expect(cleanSpellings(["isabgol", " Lindt ", "ISABGOL", "<a word>", "a much too long phrase here", 3, ""])).toEqual(["isabgol", "Lindt"]);
    expect(cleanSpellings(undefined)).toEqual([]);
    expect(cleanSpellings(Array.from({ length: 20 }, (_, i) => `w${i}`))).toHaveLength(10);
  });
  it("builds the hint newest first and stops at the budget", () => {
    expect(buildHint(["isabgol", "pakode"])).toBe(`${HINT_LEAD} isabgol pakode`);
    const many = Array.from({ length: 200 }, (_, i) => `word${i}`);
    const hint = buildHint(many);
    expect(hint.startsWith(`${HINT_LEAD} word0 word1`)).toBe(true);
    expect(hint.split(" ").length).toBeLessThan(80);
  });
  it("finds hint words a transcript spells right, as whole words in any case", () => {
    expect(wordsIn("Protein shake with Isabgol, chia seeds", ["isabgol", "chia", "pakode", "chi"])).toEqual(["isabgol", "chia"]);
  });
  it("flags a transcript in a script other than Latin or Devanagari", () => {
    expect(inExpectedScript("regular shake with isabgol, 1 scoop")).toBe(true);
    expect(inExpectedScript("दाल और रोटी")).toBe(true);
    expect(inExpectedScript("half cup rajma We do a хотите sell")).toBe(false);
  });
  it("reads spellings from a reply, and never fails a reply over them", () => {
    const base = { schema: REPLY_SCHEMA, batch_id: "B1", model: null, meals: [{ key: "A", skipped: false, description: "shake", kcal: 300 }], remember: [], asked: [], summary: { text: "ok" } };
    const facts = { id: "B1", keys: ["A"], activeCodes: [] };
    expect(validateReply({ ...base, spellings: ["isabgol"] }, facts).reply?.spellings).toEqual(["isabgol"]);
    expect(validateReply({ ...base, spellings: "nonsense" }, facts).reply?.spellings).toEqual([]);
    expect(validateReply(base, facts).reply?.spellings).toEqual([]);
  });
  it("asks for them in the prompt (prompt/12)", () => {
    const p = buildPrompt({ batchId: "B1", notes: [], foods: [], digest: [], trend: { days: 0, kcal: null, protein_g: null, fiber_g: null }, asked: [], meals: [] });
    expect(p).toContain('"spellings"');
    expect(p).toContain("just the right word");
  });
});
