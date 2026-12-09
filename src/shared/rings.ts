// The daily rings (D56): deficit, protein and fiber, each a goal where more is better. A day
// is scored when it's over and every meal on it is analyzed; the deficit also needs the day's
// burn from Apple Health. Goals are applied when read, so changing one re-scores past days.
export type Goals = { deficit_kcal: number; protein_g: number; fiber_g: number };
export const DEFAULT_GOALS: Goals = { deficit_kcal: 500, protein_g: 130, fiber_g: 30 };
export const GOAL_RANGE: Record<keyof Goals, [number, number]> = {
  deficit_kcal: [50, 2000],
  protein_g: [10, 400],
  fiber_g: [5, 100],
};

export function validGoals(x: unknown): x is Goals {
  if (!x || typeof x !== "object") return false;
  return (Object.keys(GOAL_RANGE) as (keyof Goals)[]).every((k) => {
    const v = (x as Record<string, unknown>)[k];
    return Number.isInteger(v) && (v as number) >= GOAL_RANGE[k][0] && (v as number) <= GOAL_RANGE[k][1];
  });
}

type Day = {
  meals: number;
  analyzed: number;
  kcal: number;
  protein_g: number;
  fiber_g: number;
  active_kcal: number | null;
  resting_kcal: number | null;
};

export type Score =
  | { state: "today" } // its burn arrives tonight, so it's scored tomorrow
  | { state: "empty" } // nothing logged
  | { state: "waiting"; left: number } // meals not analyzed yet
  | {
      state: "scored";
      ate: number;
      burned: number | null; // null: no burn from Health for that day, so no deficit
      deficit: number | null;
      protein: number;
      fiber: number;
      // Each ring's fill, 0 to 1 (a surplus is 0), and whether its goal was reached.
      fill: { deficit: number; protein: number; fiber: number };
      met: { deficit: boolean; protein: boolean; fiber: boolean };
    };

const part = (v: number, goal: number) => Math.max(0, Math.min(1, v / goal));

export function scoreDay(d: Day | undefined, goals: Goals, isToday: boolean): Score {
  if (isToday) return { state: "today" };
  if (!d || d.meals === 0) return { state: "empty" };
  if (d.analyzed < d.meals) return { state: "waiting", left: d.meals - d.analyzed };
  const burned = d.active_kcal !== null && d.resting_kcal !== null ? d.active_kcal + d.resting_kcal : null;
  const deficit = burned === null ? null : burned - d.kcal;
  return {
    state: "scored",
    ate: d.kcal,
    burned,
    deficit,
    protein: d.protein_g,
    fiber: d.fiber_g,
    fill: { deficit: deficit === null ? 0 : part(deficit, goals.deficit_kcal), protein: part(d.protein_g, goals.protein_g), fiber: part(d.fiber_g, goals.fiber_g) },
    met: { deficit: deficit !== null && deficit >= goals.deficit_kcal, protein: d.protein_g >= goals.protein_g, fiber: d.fiber_g >= goals.fiber_g },
  };
}

// How many scored days reached each goal (the deficit only over days with a burn).
export function tally(scores: Score[]) {
  const scored = scores.filter((s) => s.state === "scored");
  const withBurn = scored.filter((s) => s.deficit !== null);
  return {
    days: scored.length,
    burnDays: withBurn.length,
    deficit: withBurn.filter((s) => s.met.deficit).length,
    protein: scored.filter((s) => s.met.protein).length,
    fiber: scored.filter((s) => s.met.fiber).length,
  };
}
