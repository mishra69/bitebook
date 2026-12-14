import { useState } from "preact/hooks";
import { useOverview } from "./lib/overview";
import { RingsCalendar } from "./Rings";
import { ChartsView } from "./Charts";

// Two views (D64): Rings, and Charts (deficit or one nutrient, paged by week, 4 weeks or
// year). Under both, the model's latest comment (D30) and the chat handoff.
export function Trends() {
  const o = useOverview(30);
  const [view, setView] = useState<"rings" | "charts">("rings");
  if (!o) return <p class="muted">Loading…</p>;

  return (
    <section class="trends" aria-label="Trends">
      <div class="chips" role="radiogroup" aria-label="View">
        {(["rings", "charts"] as const).map((v) => (
          <button key={v} role="radio" aria-checked={view === v} class={"chip" + (view === v ? " on" : "")} onClick={() => setView(v)}>
            {v === "rings" ? "Rings" : "Charts"}
          </button>
        ))}
      </div>
      {view === "rings" ? <RingsCalendar o={o} /> : <ChartsView o={o} />}

      {o.latest && (
        <>
          <h2 class="section-title">Latest from the model</h2>
          <div class="card summary">
            <p>{o.latest.text}</p>
            {o.latest.suggestion && <p class="suggestion">💡 {o.latest.suggestion}</p>}
            <p class="muted small">
              {o.latest.model} · {new Date(o.latest.at).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}
            </p>
          </div>
        </>
      )}

      <p>
        <a class="link" href="#/analyze">
          {o.chat_waiting > 0
            ? `${o.chat_waiting} meal${o.chat_waiting === 1 ? "" : "s"} waiting → Analyze in a chat`
            : o.auto_model
              ? "Analyze in a chat instead"
              : "Analyze in a chat"}
        </a>
      </p>
    </section>
  );
}
