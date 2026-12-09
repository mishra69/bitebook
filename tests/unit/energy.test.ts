import { describe, expect, it } from "vitest";
import { counted, parseDays, validPct } from "../../src/shared/energy";

describe("reading the burn the Shortcut sends (D52)", () => {
  it("reads one '<date>=<kcal>' line per day, taking the date's first ten characters", () => {
    const days = parseDays("2026-11-22T00:00:00-08:00=512.3\n2026-11-23 = 1,604 kcal\n");
    expect([...days]).toEqual([["2026-11-22", 512.3], ["2026-11-23", 1604]]);
  });
  it("skips lines it can't read, and adds up a day split over two lines", () => {
    const days = parseDays("hello\n2026-11-22=100\n2026-11-22=50\nnot-a-date=3\n2026-11-24=\n2026-11-25=999999");
    expect([...days]).toEqual([["2026-11-22", 150]]);
  });
  it("accepts a list of {date, kcal} too", () => {
    expect([...parseDays([{ date: "2026-11-22", kcal: 700 }, { date: "x", kcal: 1 }])]).toEqual([["2026-11-22", 700]]);
  });
  it("gives nothing for anything else", () => {
    expect(parseDays(undefined).size).toBe(0);
    expect(parseDays(42).size).toBe(0);
  });
});

describe("how much of Health's burn counts (D55)", () => {
  it("takes whole percentages from 50 to 150", () => {
    expect([50, 80, 100, 150].every(validPct)).toBe(true);
    expect([49, 151, 80.5, "80", null].some(validPct)).toBe(false);
  });
  it("counts a day's burn at its percentage, and leaves a missing one missing", () => {
    expect(counted(1000, 80)).toBe(800);
    expect(counted(null, 80)).toBeNull();
  });
});
