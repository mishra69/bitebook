import { burned, localDate, type DayTotals } from "./overview";

// Trends → Charts (D64, D65): one period at a time, ending on a given day (today at first),
// paged back and forward. A week is 7 daily bars; 4 weeks, four 7-day bars; a year, 12 months.
export type Range = "week" | "4weeks" | "year";
export type Bucket = { from: string; to: string; label: string; span: number };
export type NutrientKey = "protein_g" | "carbs_g" | "fat_g" | "fiber_g";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const at = (date: string) => new Date(date + "T12:00:00");
const plus = (date: string, days: number) => {
  const x = at(date);
  x.setDate(x.getDate() + days);
  return localDate(x);
};
export const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
export const weekday = (date: string) => WEEKDAYS[at(date).getDay()];
export const isDay = (b: Bucket) => b.from === b.to;

// The period that ends on `end` (a YYYY-MM-DD; for a year, the 12 months through its month).
export function buckets(range: Range, end: string): Bucket[] {
  if (range === "week") {
    return Array.from({ length: 7 }, (_, i) => {
      const d = plus(end, i - 6);
      return { from: d, to: d, label: weekday(d), span: 1 };
    });
  }
  if (range === "4weeks") {
    return Array.from({ length: 4 }, (_, i) => {
      const to = plus(end, (i - 3) * 7);
      const from = plus(to, -6);
      return { from, to, label: md(from), span: 7 };
    });
  }
  const e = at(end);
  return Array.from({ length: 12 }, (_, i) => {
    const first = new Date(e.getFullYear(), e.getMonth() - 11 + i, 1);
    const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
    const to = localDate(last) > end ? end : localDate(last);
    return { from: localDate(first), to, label: MONTHS[first.getMonth()], span: Number(to.slice(8)) };
  });
}

// The end of the period before (dir −1) or after (+1) the one ending on `end`, never past today.
export function step(range: Range, end: string, dir: -1 | 1, today = localDate()): string {
  let next: string;
  if (range === "year") {
    const e = at(end);
    next = localDate(new Date(e.getFullYear(), e.getMonth() + 12 * dir + 1, 0)); // that month's last day
  } else next = plus(end, dir * (range === "week" ? 7 : 28));
  return next > today ? today : next;
}

// "Dec 8 – 14", "Nov 17 – Dec 14", "Jan – Dec 2026", "Jan 2026 – Dec 2026"… for the pager.
export function periodLabel(range: Range, b: Bucket[]): string {
  const from = b[0].from;
  const to = b[b.length - 1].to;
  const mon = (d: string) => MONTHS[Number(d.slice(5, 7)) - 1];
  const day = (d: string) => Number(d.slice(8, 10));
  if (range === "year") {
    return from.slice(0, 4) === to.slice(0, 4) ? `${mon(from)} – ${mon(to)} ${to.slice(0, 4)}` : `${mon(from)} ${from.slice(0, 4)} – ${mon(to)} ${to.slice(0, 4)}`;
  }
  return mon(from) === mon(to) ? `${mon(from)} ${day(from)} – ${day(to)}` : `${mon(from)} ${day(from)} – ${mon(to)} ${day(to)}`;
}

const complete = (d: DayTotals | undefined): d is DayTotals => !!d && d.meals > 0 && d.analyzed === d.meals;
// A nutrient's day counts when every meal is analyzed (and, for fiber, every estimate has it).
const counts = (d: DayTotals | undefined, k: NutrientKey): d is DayTotals => complete(d) && (k !== "fiber_g" || d.fiber_meals === d.analyzed);
const inBucket = (days: DayTotals[], b: Bucket) => days.filter((d) => d.date >= b.from && d.date <= b.to);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

// A nutrient per bar: a day's total (pale while some of its meals aren't analyzed), or a
// week's or month's average over its counted days.
export type NutrientPoint = { value: number | null; partial: boolean; days: number };
export function nutrientPoints(days: DayTotals[], b: Bucket[], k: NutrientKey): NutrientPoint[] {
  return b.map((bk) => {
    const inside = inBucket(days, bk);
    if (isDay(bk)) {
      const d = inside[0];
      return d && d.meals > 0 ? { value: d[k], partial: !counts(d, k), days: counts(d, k) ? 1 : 0 } : { value: null, partial: false, days: 0 };
    }
    const c = inside.filter((d) => counts(d, k));
    return { value: mean(c.map((d) => d[k])), partial: false, days: c.length };
  });
}
// The period's average per counted day.
export function nutrientAverage(days: DayTotals[], b: Bucket[], k: NutrientKey) {
  const c = days.filter((d) => d.date >= b[0].from && d.date <= b[b.length - 1].to && counts(d, k));
  return { value: mean(c.map((d) => d[k])), days: c.length };
}

// A scored day (D57): finished, every meal analyzed, both halves of the burn in.
const scored = (d: DayTotals, today: string) => complete(d) && d.date < today && burned(d) !== null;

// Deficit per bar: burned − eaten, summed over the bar's scored days (null: none scored).
export type DeficitPoint = { value: number | null; days: number };
export function deficitPoints(days: DayTotals[], b: Bucket[], today = localDate()): DeficitPoint[] {
  return b.map((bk) => {
    const s = inBucket(days, bk).filter((d) => scored(d, today));
    return { value: s.length ? s.reduce((n, d) => n + burned(d)! - d.kcal, 0) : null, days: s.length };
  });
}
export function deficitTotal(points: DeficitPoint[]) {
  const days = points.reduce((n, p) => n + p.days, 0);
  const net = points.reduce((n, p) => n + (p.value ?? 0), 0);
  return { days, net, perDay: days ? net / days : null };
}

// Eaten and burned per bar: a day's numbers, or a week's or month's daily averages. Eaten counts only
// fully analyzed days; burned, any day Health sent (today's arrives tonight).
export type EnergyPoint = { ate: number | null; burned: number | null };
// Today is left out: it's half a day of eating against a burn that arrives tonight.
export function energyPoints(days: DayTotals[], b: Bucket[], today = localDate()): EnergyPoint[] {
  return b.map((bk) => {
    const inside = inBucket(days, bk).filter((d) => d.date < today);
    return {
      ate: mean(inside.filter(complete).map((d) => d.kcal)),
      burned: mean(inside.map(burned).filter((v): v is number => v !== null)),
    };
  });
}

// Paging back stops at the period holding the first logged meal.
export const canGoBack = (b: Bucket[], first: string | null) => first !== null && b[0].from > first;
