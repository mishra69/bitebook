import { describe, expect, it } from "vitest";
import { scoreDay, tally, validGoals, DEFAULT_GOALS } from "../../src/shared/rings";

const day = (over: Partial<Parameters<typeof scoreDay>[0] & object> = {}) => ({
  meals: 3, analyzed: 3, kcal: 2000, protein_g: 140, fiber_g: 20, active_kcal: 700, resting_kcal: 1800, ...over,
});

describe("scoring a day for the rings (D56)", () => {
  it("leaves today unscored, whatever it holds", () => {
    expect(scoreDay(day(), DEFAULT_GOALS, true)).toEqual({ state: "today" });
  });
  it("waits while meals are unanalyzed, and marks a day with nothing logged as empty", () => {
    expect(scoreDay(day({ analyzed: 1 }), DEFAULT_GOALS, false)).toEqual({ state: "waiting", left: 2 });
    expect(scoreDay(undefined, DEFAULT_GOALS, false)).toEqual({ state: "empty" });
    expect(scoreDay(day({ meals: 0, analyzed: 0 }), DEFAULT_GOALS, false)).toEqual({ state: "empty" });
  });
  it("scores deficit (burned − eaten), protein and fiber against the goals, capping each ring at full", () => {
    const s = scoreDay(day(), DEFAULT_GOALS, false);
    expect(s).toMatchObject({ state: "scored", burned: 2500, deficit: 500, met: { deficit: true, protein: true, fiber: false } });
    if (s.state !== "scored") throw new Error();
    expect(s.fill).toEqual({ deficit: 1, protein: 1, fiber: 20 / 30 });
  });
  it("draws a surplus as an empty deficit ring, and no burn as no deficit", () => {
    expect(scoreDay(day({ kcal: 3000 }), DEFAULT_GOALS, false)).toMatchObject({ deficit: -500, fill: { deficit: 0 }, met: { deficit: false } });
    expect(scoreDay(day({ resting_kcal: null }), DEFAULT_GOALS, false)).toMatchObject({ burned: null, deficit: null, met: { deficit: false, protein: true } });
  });
  it("counts goals reached over scored days, the deficit only over days with a burn", () => {
    const scores = [day(), day({ resting_kcal: null }), day({ analyzed: 0 })].map((d) => scoreDay(d, DEFAULT_GOALS, false));
    expect(tally(scores)).toEqual({ days: 2, burnDays: 1, deficit: 1, protein: 2, fiber: 0 });
  });
  it("takes whole-number goals within range", () => {
    expect(validGoals({ deficit_kcal: 500, protein_g: 130, fiber_g: 30 })).toBe(true);
    expect(validGoals({ deficit_kcal: 10, protein_g: 130, fiber_g: 30 })).toBe(false);
    expect(validGoals({ deficit_kcal: 500, protein_g: 130.5, fiber_g: 30 })).toBe(false);
    expect(validGoals({ deficit_kcal: 500, protein_g: 130 })).toBe(false);
  });
});
