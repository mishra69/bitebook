import { localDate } from "./overview";

// The deficit chart's bars (D57): burned − eaten, summed per day, per 7 days or per month.
// Today is never in it (its burn arrives tonight); a bar covers only its scored days.
export type ScoredDay = { date: string; burned: number; ate: number };
export type Range = "week" | "4weeks" | "year";
export type Bar = { label: string; from: string; to: string; value: number | null; days: number; span: number };

const shift = (d: Date, days: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + days);
  return x;
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const short = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

function bar(label: string, from: string, to: string, span: number, byDate: Map<string, number>): Bar {
  let sum = 0;
  let days = 0;
  for (const [date, v] of byDate) if (date >= from && date <= to) (sum += v), days++;
  return { label, from, to, value: days ? sum : null, days, span };
}

export function deficitBars(scored: ScoredDay[], range: Range, today = new Date()): Bar[] {
  const byDate = new Map(scored.map((d) => [d.date, d.burned - d.ate]));
  const yesterday = shift(today, -1);
  if (range === "week")
    return Array.from({ length: 7 }, (_, i) => {
      const d = shift(yesterday, i - 6);
      const date = localDate(d);
      return bar(WEEKDAYS[d.getDay()], date, date, 1, byDate);
    });
  if (range === "4weeks")
    return Array.from({ length: 4 }, (_, i) => {
      const end = shift(yesterday, (i - 3) * 7);
      const from = localDate(shift(end, -6));
      return bar(short(from), from, localDate(end), 7, byDate);
    });
  return Array.from({ length: 12 }, (_, i) => {
    const first = new Date(yesterday.getFullYear(), yesterday.getMonth() - 11 + i, 1);
    const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
    const to = i === 11 ? localDate(yesterday) : localDate(last);
    return bar(MONTHS[first.getMonth()], localDate(first), to, Number(to.slice(8)), byDate);
  });
}

// The whole range: net deficit over its scored days, and the average per scored day.
export function rangeTotal(bars: Bar[]) {
  const days = bars.reduce((n, b) => n + b.days, 0);
  const net = bars.reduce((n, b) => n + (b.value ?? 0), 0);
  return { days, net, perDay: days ? net / days : null };
}
