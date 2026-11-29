import { describe, expect, it } from "vitest";
import { parseDays } from "../../src/shared/energy";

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
