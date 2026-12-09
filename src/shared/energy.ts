// Reading the burn the Apple Health Shortcut sends (D52). Building JSON in Shortcuts is
// fiddly, so each energy type comes as text, one day per line, made by a Text action in a
// Repeat: "<the sample's start date>=<its value>", e.g. "2026-11-22T00:00:00-08:00=512.3".
// Only the date's first ten characters and the number are read; anything else is ignored,
// and so are lines that don't parse. A list of {date, kcal} is accepted too.
export type DayKcal = Map<string, number>;

const MAX_KCAL = 20_000; // a day's burn; anything above is a unit or parsing mistake

export function parseDays(input: unknown): DayKcal {
  const out: DayKcal = new Map();
  const add = (date: unknown, kcal: unknown) => {
    const d = typeof date === "string" ? date.trim().slice(0, 10) : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) return;
    const digits = typeof kcal === "string" ? kcal.replace(/[^\d.]/g, "") : "";
    const n = typeof kcal === "number" ? kcal : digits ? Number(digits) : NaN; // blank is missing, not zero
    if (!Number.isFinite(n) || n < 0 || n > MAX_KCAL) return;
    out.set(d, (out.get(d) ?? 0) + n); // one day split across lines adds up
  };
  if (Array.isArray(input)) {
    for (const item of input) if (item && typeof item === "object") add((item as { date?: unknown }).date, (item as { kcal?: unknown }).kcal);
  } else if (typeof input === "string") {
    for (const line of input.split(/[\n;]+/)) {
      const i = line.indexOf("=");
      if (i > 0) add(line.slice(0, i), line.slice(i + 1));
    }
  }
  return out;
}

// How much of Health's burn counts (D55): a whole percentage per energy type, set by the
// user. Applied when burn is read, never when it's stored, so a change reaches every day.
export const PCT_MIN = 50;
export const PCT_MAX = 150;
export const validPct = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= PCT_MIN && (v as number) <= PCT_MAX;
export const counted = (kcal: number | null, pct: number) => (kcal === null ? null : (kcal * pct) / 100);
