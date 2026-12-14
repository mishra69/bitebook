import { describe, expect, it } from "vitest";
import { buckets, canGoBack, step, deficitPoints, deficitTotal, energyPoints, nutrientAverage, nutrientPoints, periodLabel } from "../../src/app/lib/series";
import type { DayTotals } from "../../src/app/lib/overview";

const day = (date: string, kcal: number, burn: [number, number] | null, over: Partial<DayTotals> = {}): DayTotals => ({
  date, meals: 2, analyzed: 2, analyzing: 0, kcal, protein_g: 100, carbs_g: 200, fat_g: 50, fiber_g: 20, fiber_meals: 2,
  active_kcal: burn ? burn[0] : null, resting_kcal: burn ? burn[1] : null, ...over,
});

describe("Charts periods and paging (D64, D65)", () => {
  const T = "2026-12-10"; // a Thursday
  it("week: 7 days ending on the given day, and paging by 7", () => {
    const w = buckets("week", T);
    expect([w[0].from, w[6].to, w[6].label]).toEqual(["2026-12-04", "2026-12-10", "Thu"]);
    expect(periodLabel("week", w)).toBe("Dec 4 – 10");
    const prev = buckets("week", step("week", T, -1, T));
    expect([prev[0].from, prev[6].to]).toEqual(["2026-11-27", "2026-12-03"]);
    expect(periodLabel("week", prev)).toBe("Nov 27 – Dec 3");
    expect(step("week", "2026-12-07", 1, T)).toBe(T); // never past today
  });
  it("4 weeks: four 7-day bars; a year: 12 months, this one through today", () => {
    const f = buckets("4weeks", step("4weeks", T, -1, T));
    expect(f.map((x) => [x.from, x.to, x.span])).toEqual([
      ["2026-10-16", "2026-10-22", 7], ["2026-10-23", "2026-10-29", 7], ["2026-10-30", "2026-11-05", 7], ["2026-11-06", "2026-11-12", 7],
    ]);
    expect(f[0].label).toBe("10/16");
    const y = buckets("year", T);
    expect(y[0]).toMatchObject({ from: "2026-01-01", label: "Jan" });
    expect(y[11]).toMatchObject({ from: "2026-12-01", to: "2026-12-10", span: 10 });
    expect(periodLabel("year", y)).toBe("Jan – Dec 2026");
    expect(step("year", T, -1, T)).toBe("2025-12-31");
    expect(periodLabel("year", buckets("year", "2025-12-31"))).toBe("Jan – Dec 2025");
  });
  it("drilling in: a month opens as the 4 weeks to its last day, a week as its days", () => {
    expect(buckets("4weeks", "2026-11-30").map((x) => x.from)).toEqual(["2026-11-03", "2026-11-10", "2026-11-17", "2026-11-24"]);
    expect(buckets("week", "2026-11-30")[0].from).toBe("2026-11-24");
  });
  it("pages back only while there's data before the period", () => {
    const w = buckets("week", T);
    expect(canGoBack(w, "2026-10-17")).toBe(true);
    expect(canGoBack(w, "2026-12-05")).toBe(false);
    expect(canGoBack(w, null)).toBe(false);
  });
});

describe("what each bar shows (D64, D65)", () => {
  const days = [
    day("2026-12-08", 2000, [600, 1800]), // deficit 400
    day("2026-12-09", 2900, [500, 1800]), // surplus 600
    day("2026-12-10", 900, [200, 900]), // today: never scored
    day("2026-12-07", 1500, [500, 1700], { analyzed: 1 }), // not fully analyzed
    day("2026-12-06", 1800, null), // no burn yet
  ];
  const w = buckets("week", "2026-12-10");
  it("deficit: burned − eaten over scored days only, never today", () => {
    const p = deficitPoints(days, w, "2026-12-10");
    expect(p.map((x) => x.value)).toEqual([null, null, null, null, 400, -600, null]);
    expect(deficitTotal(p)).toEqual({ days: 2, net: -200, perDay: -100 });
  });
  it("eaten and burned: eaten only on fully analyzed days, burned whenever Health sent it", () => {
    const e = energyPoints(days, w, "2026-12-10");
    expect(e[2]).toEqual({ ate: 1800, burned: null });
    expect(e[3]).toEqual({ ate: null, burned: 2200 });
    expect(e[6]).toEqual({ ate: null, burned: null }); // today is left out
  });
  it("a week's or month's point is the average day, a deficit bar the sum", () => {
    const y = buckets("year", "2026-12-10");
    expect(energyPoints(days, y, "2026-12-10")[11].ate).toBeCloseTo((2000 + 2900 + 1800) / 3);
    expect(deficitPoints(days, buckets("4weeks", "2026-12-10"), "2026-12-10")[3]).toEqual({ value: -200, days: 2 });
    expect(deficitPoints(days, y, "2026-12-10")[11]).toEqual({ value: -200, days: 2 });
  });
  it("nutrients: a pale bar for a half-analyzed day, averages over counted days", () => {
    const p = nutrientPoints(days, w, "protein_g");
    expect(p[3]).toEqual({ value: 100, partial: true, days: 0 });
    expect(p[0]).toEqual({ value: null, partial: false, days: 0 });
    expect(nutrientAverage(days, w, "protein_g")).toEqual({ value: 100, days: 4 });
    // Fiber counts only when every estimate has it.
    expect(nutrientPoints([day("2026-12-08", 1, null, { fiber_meals: 1 })], w, "fiber_g")[4].partial).toBe(true);
  });
});
