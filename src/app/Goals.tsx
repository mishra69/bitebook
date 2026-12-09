import { useEffect, useState } from "preact/hooks";
import { mealsChanged, showToast } from "./lib/notify";
import { GOAL_RANGE, type Goals as GoalValues } from "../shared/rings";

const FIELDS: { k: keyof GoalValues; label: string; unit: string }[] = [
  { k: "deficit_kcal", label: "Deficit", unit: "kcal a day" },
  { k: "protein_g", label: "Protein", unit: "g a day" },
  { k: "fiber_g", label: "Fiber", unit: "g a day" },
];

// In Settings: the rings' daily goals (D56). Days are scored when shown, so a change
// re-scores past days too.
export function Goals() {
  const [saved, setSaved] = useState<GoalValues | null>(null);
  const [draft, setDraft] = useState<Record<keyof GoalValues, string> | null>(null);
  const load = () =>
    fetch("/api/overview?days=1")
      .then((r) => r.json() as Promise<{ goals: GoalValues }>)
      .then(({ goals }) => {
        setSaved(goals);
        setDraft({ deficit_kcal: String(goals.deficit_kcal), protein_g: String(goals.protein_g), fiber_g: String(goals.fiber_g) });
      })
      .catch(() => {});
  useEffect(() => {
    load();
  }, []);
  if (!saved || !draft) return null;
  const changed = FIELDS.some(({ k }) => draft[k] !== String(saved[k]));
  const save = async () => {
    const body = Object.fromEntries(FIELDS.map(({ k }) => [k, Number(draft[k])]));
    const res = await fetch("/api/goals", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    if (res?.status === 400)
      return showToast({ text: `Use whole numbers: ${FIELDS.map(({ k, label }) => `${label.toLowerCase()} ${GOAL_RANGE[k][0]}–${GOAL_RANGE[k][1]}`).join(", ")}.` });
    if (!res?.ok) return showToast({ text: "Couldn't save. Are you online?" });
    showToast({ text: "Saved. Every day is scored against these now." });
    mealsChanged();
    load();
  };
  return (
    <>
      <h2 class="section-title">Goals</h2>
      <div class="card goals">
        <p class="muted small">
          The daily rings: more is better for all three. The deficit is what you burned (from Apple Health) minus what you ate. A change
          applies to every day, past ones too.
        </p>
        {FIELDS.map(({ k, label, unit }) => (
          <label key={k}>
            {label}{" "}
            <input type="number" inputMode="numeric" min={GOAL_RANGE[k][0]} max={GOAL_RANGE[k][1]} step={1} value={draft[k]} onInput={(e) => setDraft({ ...draft, [k]: e.currentTarget.value })} />{" "}
            {unit}
          </label>
        ))}
        {changed && <button class="button secondary" onClick={save}>Save goals</button>}
      </div>
    </>
  );
}
