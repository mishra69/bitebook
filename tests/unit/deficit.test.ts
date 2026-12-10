import { describe, expect, it } from "vitest";
import { deficitBars, rangeTotal } from "../../src/app/lib/deficit";

const today = new Date(2026, 11, 10, 9, 0); // Thu Dec 10, local
const day = (date: string, burned: number, ate: number) => ({ date, burned, ate });

describe("the deficit chart's bars (D57)", () => {
  it("week: one bar per day for the 7 days before today, unscored days empty", () => {
    const bars = deficitBars([day("2026-12-09", 2900, 2400), day("2026-12-03", 2800, 3000), day("2026-12-10", 3000, 100)], "week", today);
    expect(bars.map((b) => b.from)).toEqual(["2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09"]);
    expect(bars[0]).toMatchObject({ label: "Thu", value: -200, days: 1, span: 1 });
    expect(bars[6]).toMatchObject({ label: "Wed", value: 500 });
    expect(bars[1].value).toBeNull();
  });
  it("4 weeks: four 7-day sums ending yesterday", () => {
    const bars = deficitBars([day("2026-12-09", 3000, 2500), day("2026-12-03", 3000, 2800), day("2026-12-02", 2000, 2600), day("2026-11-12", 3000, 2000)], "4weeks", today);
    expect(bars.map((b) => [b.from, b.to])).toEqual([
      ["2026-11-12", "2026-11-18"],
      ["2026-11-19", "2026-11-25"],
      ["2026-11-26", "2026-12-02"],
      ["2026-12-03", "2026-12-09"],
    ]);
    expect(bars.map((b) => b.value)).toEqual([1000, null, -600, 700]);
    expect(bars[3]).toMatchObject({ days: 2, span: 7, label: "12/3" });
  });
  it("year: twelve months, this one through yesterday", () => {
    const bars = deficitBars([day("2026-12-01", 3000, 2000), day("2026-01-15", 2500, 3000), day("2025-12-31", 3000, 0)], "year", today);
    expect(bars[0]).toMatchObject({ label: "Jan", from: "2026-01-01", to: "2026-01-31", value: -500 });
    expect(bars[11]).toMatchObject({ label: "Dec", from: "2026-12-01", to: "2026-12-09", value: 1000, span: 9 });
    expect(rangeTotal(bars)).toEqual({ days: 2, net: 500, perDay: 250 });
  });
});
