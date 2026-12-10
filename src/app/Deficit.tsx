import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { deficitBars, rangeTotal, type Bar, type Range, type ScoredDay } from "./lib/deficit";
import { onMealsChanged } from "./lib/notify";
import { pctNote, type Overview } from "./lib/overview";

const RANGES: { k: Range; label: string }[] = [
  { k: "week", label: "Week" },
  { k: "4weeks", label: "4 weeks" },
  { k: "year", label: "Year" },
];
const fmt = (v: number) => Math.round(v).toLocaleString();
const signed = (v: number) => `${v >= 0 ? "deficit" : "surplus"} ${fmt(Math.abs(v))} kcal`;
const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
const span = (b: Bar) => (b.from === b.to ? md(b.from) : `${md(b.from)}–${md(b.to)}`);

// Trends → Deficit (D57): burned − eaten as bars above (deficit) or below (surplus) zero, by
// day for the last week, by 7 days for the last 4 weeks, by month for the last year.
export function DeficitView({ o }: { o: Pick<Overview, "burn_pct"> }) {
  const [range, setRange] = useState<Range>("week");
  const [scored, setScored] = useState<ScoredDay[] | null>(null);
  const [focus, setFocus] = useState<number | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => onMealsChanged(() => setVersion((v) => v + 1)), []);
  useEffect(() => {
    fetch("/api/deficit?days=400")
      .then((r) => (r.ok ? (r.json() as Promise<{ days: ScoredDay[] }>) : Promise.reject()))
      .then((d) => setScored(d.days))
      .catch(() => setScored([]));
  }, [version]);
  if (!scored) return <p class="muted">Loading…</p>;

  const bars = deficitBars(scored, range);
  const total = rangeTotal(bars);
  const pct = pctNote(o.burn_pct);
  const pick = (r: Range) => {
    setRange(r);
    setFocus(null);
  };
  return (
    <div class="deficit-view">
      <div class="chips" role="radiogroup" aria-label="Range">
        {RANGES.map((r) => (
          <button key={r.k} role="radio" aria-checked={range === r.k} class={"chip small" + (range === r.k ? " on" : "")} onClick={() => pick(r.k)}>
            {r.label}
          </button>
        ))}
      </div>
      <div class="card">
        <p class="readout">
          {total.perDay === null ? (
            <span class="muted">No scored days in this range yet.</span>
          ) : (
            <>
              <strong>Net {signed(total.net)}</strong>{" "}
              <span class="muted small">
                over {total.days} scored day{total.days === 1 ? "" : "s"}, {fmt(Math.abs(total.perDay))} a day
              </span>
            </>
          )}
        </p>
        <DeficitChart bars={bars} focus={focus} onFocus={setFocus} />
        <p class="muted small">
          Up: deficit (burned more than you ate). Down: surplus. Each bar adds up its scored days: finished, every meal analyzed, burn in from Apple
          Health{pct ? `, ${pct}` : ""}. Today isn't in it until tomorrow.
        </p>
        <details>
          <summary class="small">Show as a table</summary>
          <table class="trend-table">
            <thead>
              <tr>
                <th>{range === "year" ? "Month" : range === "week" ? "Day" : "7 days"}</th>
                <th>Net</th>
                <th>Days</th>
              </tr>
            </thead>
            <tbody>
              {[...bars].reverse().map((b) => (
                <tr key={b.from}>
                  <td>{b.span === 1 ? `${b.label} ${md(b.from)}` : span(b)}</td>
                  <td>{b.value === null ? "—" : signed(b.value)}</td>
                  <td>
                    {b.days}/{b.span}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </div>
    </div>
  );
}

// Bars from a zero line, up for a deficit and down for a surplus, 4 px rounded at the data
// end. Read by dragging, like the nutrient chart (Trends.tsx explains the pointer handling).
function DeficitChart({ bars, focus, onFocus }: { bars: Bar[]; focus: number | null; onFocus: (i: number | null) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const W = 340;
  const H = 170;
  const bottom = 22;
  const plot = H - bottom;
  const values = bars.map((b) => b.value ?? 0);
  const top = Math.max(1, ...values) * 1.1;
  const low = Math.min(0, ...values) * 1.1;
  const y = (v: number) => ((top - v) / (top - low)) * plot;
  const zero = y(0);
  const slot = W / bars.length;
  const bw = Math.min(24, slot - 4);

  const pick = (clientX: number) => {
    const svg = wrap.current?.querySelector("svg");
    if (!svg) return;
    const r = svg.getBoundingClientRect();
    onFocus(Math.max(0, Math.min(bars.length - 1, Math.floor(((clientX - r.left) / r.width) * bars.length))));
  };
  const onPointer = (e: PointerEvent) => {
    e.preventDefault();
    pick(e.clientX);
  };
  useLayoutEffect(() => {
    const t = tip.current;
    const w = wrap.current;
    if (!t || !w || focus === null) return;
    const cx = ((focus + 0.5) / bars.length) * w.clientWidth;
    t.style.left = `${Math.max(0, Math.min(w.clientWidth - t.offsetWidth, cx - t.offsetWidth / 2))}px`;
  });

  const f = focus !== null ? bars[focus] : null;
  return (
    <div
      ref={wrap}
      class="chart-plot"
      tabIndex={0}
      aria-label="Net deficit per bar. Drag across, or use the arrow keys, to read one."
      onPointerDown={(e) => {
        try {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        } catch {
          /* gone already */
        }
        onPointer(e);
      }}
      onPointerMove={onPointer}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        const i = focus === null ? bars.length - 1 : Math.max(0, Math.min(bars.length - 1, focus + (e.key === "ArrowLeft" ? -1 : 1)));
        onFocus(i);
      }}
    >
      <div ref={tip} class={"chart-tip" + (f ? " is-on" : "")} aria-live="polite">
        {f && (
          <>
            <strong>{f.value === null ? "not scored" : signed(f.value)}</strong>
            <br />
            <span class="ro-dim">
              {f.span === 1 ? `${f.label} ${md(f.from)}` : span(f)}
              {f.span > 1 && ` · ${f.days}/${f.span} days`}
              {f.span > 1 && f.value !== null && ` · ${fmt(Math.abs(f.value / f.days))}/day`}
            </span>
          </>
        )}
      </div>
      <svg class="chart deficit-chart" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        {focus !== null && <rect class="focus-band" x={focus * slot} y={0} width={slot} height={plot} />}
        {bars.map((b, i) => {
          const x = i * slot + (slot - bw) / 2;
          const v = b.value ?? 0;
          const h = Math.abs(y(v) - zero);
          const r = Math.min(4, bw / 2, h);
          const up = v >= 0;
          const end = up ? zero - h : zero + h;
          const d = up
            ? `M${x},${zero} V${end + r} Q${x},${end} ${x + r},${end} H${x + bw - r} Q${x + bw},${end} ${x + bw},${end + r} V${zero} Z`
            : `M${x},${zero} V${end - r} Q${x},${end} ${x + r},${end} H${x + bw - r} Q${x + bw},${end} ${x + bw},${end - r} V${zero} Z`;
          return (
            <g key={b.from}>
              {b.value !== null && h > 0 && <path class={up ? "bar deficit" : "bar surplus"} d={d} />}
              {b.value === null && (
                <text x={i * slot + slot / 2} y={zero - 4} text-anchor="middle">
                  –
                </text>
              )}
              <text x={i * slot + slot / 2} y={H - 6} text-anchor="middle">
                {b.label}
              </text>
            </g>
          );
        })}
        <line class="zero" x1={0} x2={W} y1={zero} y2={zero} />
      </svg>
    </div>
  );
}
