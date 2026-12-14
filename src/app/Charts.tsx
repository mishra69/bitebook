import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { onMealsChanged } from "./lib/notify";
import { localDate, pctNote, type DayTotals, type Overview } from "./lib/overview";
import {
  buckets,
  canGoBack,
  deficitPoints,
  deficitTotal,
  energyPoints,
  isDay,
  md,
  nutrientAverage,
  nutrientPoints,
  periodLabel,
  step,
  weekday,
  type Bucket,
  type NutrientKey,
  type Range,
} from "./lib/series";

// Trends → Charts (D64, D65): deficit (with eaten and burned under it) or one nutrient, for a
// week, 4 weeks or a year, paged back to the first meal. A week or month bar opens into
// days or weeks: tapping a bar reads it, so the way in is a link under the chart.
type Metric = "deficit" | NutrientKey;
const METRICS: { k: Metric; label: string; unit: string }[] = [
  { k: "deficit", label: "deficit", unit: "kcal" },
  { k: "protein_g", label: "protein", unit: "g" },
  { k: "carbs_g", label: "carbs", unit: "g" },
  { k: "fat_g", label: "fat", unit: "g" },
  { k: "fiber_g", label: "fiber", unit: "g" },
];
const RANGES: { k: Range; label: string }[] = [
  { k: "week", label: "Week" },
  { k: "4weeks", label: "4 weeks" },
  { k: "year", label: "Year" },
];
const fmt = (v: number) => Math.round(v).toLocaleString();
const signed = (v: number) => `${v >= 0 ? "deficit" : "surplus"} ${fmt(Math.abs(v))} kcal`;
const when = (b: Bucket) => (isDay(b) ? `${weekday(b.from)} ${md(b.from)}` : b.label.includes("/") ? `${md(b.from)} – ${md(b.to)}` : `${b.label} ${b.from.slice(0, 4)}`);
const per = (b: Bucket[]) => (isDay(b[0]) ? "day" : b.length === 4 ? "week" : "month");

type Series = { days: DayTotals[]; first: string | null };

export function ChartsView({ o }: { o: Pick<Overview, "burn_pct"> }) {
  const [metric, setMetric] = useState<Metric>("deficit");
  const [range, setRange] = useState<Range>("week");
  const today = localDate();
  const [end, setEnd] = useState(today);
  const [focus, setFocus] = useState<number | null>(null);
  const [series, setSeries] = useState<Series | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => onMealsChanged(() => setVersion((v) => v + 1)), []);

  const b = buckets(range, end);
  const from = b[0].from;
  const to = b[b.length - 1].to;
  useEffect(() => {
    let live = true;
    fetch(`/api/series?from=${from}&to=${to}`)
      .then((r) => (r.ok ? (r.json() as Promise<Series>) : Promise.reject()))
      .then((s) => live && setSeries(s))
      .catch(() => live && setSeries({ days: [], first: null }));
    return () => void (live = false);
  }, [from, to, version]);

  const go = (r: Range, e: string) => {
    setRange(r);
    setEnd(e);
    setFocus(null);
  };
  // A week opens as its 7 days; a month, as the 4 weeks ending on its last day.
  const fb = focus !== null ? b[focus] : null;
  const drill =
    fb && !isDay(fb) ? (
      <button class="link drill" onClick={() => go(range === "year" ? "4weeks" : "week", fb.to)}>
        {range === "year" ? `Open ${fb.label} by week ›` : `Open ${md(fb.from)} – ${md(fb.to)} by day ›`}
      </button>
    ) : null;
  const m = METRICS.find((x) => x.k === metric)!;
  return (
    <div class="charts-view">
      <div class="chips" role="radiogroup" aria-label="Chart">
        {METRICS.map((x) => (
          <button key={x.k} role="radio" aria-checked={metric === x.k} class={"chip" + (metric === x.k ? " on" : "")} onClick={() => (setMetric(x.k), setFocus(null))}>
            {x.label}
          </button>
        ))}
      </div>
      <div class="chips" role="radiogroup" aria-label="Range">
        {RANGES.map((r) => (
          <button key={r.k} role="radio" aria-checked={range === r.k} class={"chip small" + (range === r.k ? " on" : "")} onClick={() => go(r.k, today)}>
            {r.label}
          </button>
        ))}
      </div>
      <div class="pager">
        <button class="chip small" aria-label="Earlier" disabled={!series || !canGoBack(b, series.first)} onClick={() => go(range, step(range, end, -1, today))}>
          ‹
        </button>
        <strong class="period" aria-live="polite">
          {periodLabel(range, b)}
        </strong>
        <button class="chip small" aria-label="Later" disabled={end >= today} onClick={() => go(range, step(range, end, 1, today))}>
          ›
        </button>
      </div>
      {!series ? (
        <p class="muted">Loading…</p>
      ) : metric === "deficit" ? (
        <DeficitPage days={series.days} b={b} focus={focus} onFocus={setFocus} pct={pctNote(o.burn_pct)} drill={drill} />
      ) : (
        <NutrientPage days={series.days} b={b} k={metric} label={m.label} unit={m.unit} focus={focus} onFocus={setFocus} drill={drill} />
      )}
    </div>
  );
}

function DeficitPage({ days, b, focus, onFocus, pct, drill }: { days: DayTotals[]; b: Bucket[]; focus: number | null; onFocus: (i: number | null) => void; pct: string | null; drill: ComponentChildren }) {
  const today = localDate();
  const def = deficitPoints(days, b, today);
  const total = deficitTotal(def);
  const energy = energyPoints(days, b, today);
  const avg = (k: "ate" | "burned") => {
    const xs = energy.map((e) => e[k]).filter((v): v is number => v !== null);
    return xs.length ? xs.reduce((x, y) => x + y, 0) / xs.length : null;
  };
  const ate = avg("ate");
  const burned = avg("burned");
  const f = focus !== null ? focus : null;
  return (
    <>
      <div class="card">
        <p class="readout">
          {total.perDay === null ? (
            <span class="muted">No scored days in this period.</span>
          ) : (
            <>
              <strong>Net {signed(total.net)}</strong>{" "}
              <span class="muted small">
                over {total.days} scored day{total.days === 1 ? "" : "s"}, {fmt(Math.abs(total.perDay))} a day
              </span>
            </>
          )}
        </p>
        <Plot
          n={b.length}
          focus={f}
          onFocus={onFocus}
          label="Deficit per bar. Drag across, or use the arrow keys, to read one."
          tip={
            f !== null && (
              <>
                <strong>{def[f].value === null ? "not scored" : signed(def[f].value!)}</strong>
                <br />
                <span class="ro-dim">
                  {when(b[f])}
                  {b[f].span > 1 && ` · ${def[f].days}/${b[f].span} days`}
                </span>
              </>
            )
          }
        >
          <DeficitBars b={b} values={def.map((p) => p.value)} focus={f} />
        </Plot>
        {drill}
        <p class="muted small">
          Up: deficit (burned more than you ate). Down: surplus. Each bar adds up its {per(b)}'s scored days:
          finished, every meal analyzed, burn in from Apple Health{pct ? `, ${pct}` : ""}. Today counts from tomorrow.
        </p>
      </div>
      <div class="card">
        <p class="readout">
          {ate === null && burned === null ? (
            <span class="muted">Nothing eaten or burned in this period yet.</span>
          ) : (
            <>
              <strong>
                Ate {ate === null ? "–" : fmt(ate)} · burned {burned === null ? "–" : fmt(burned)}
              </strong>{" "}
              <span class="muted small">kcal a day on average</span>
            </>
          )}
        </p>
        <Plot
          n={b.length}
          focus={f}
          onFocus={onFocus}
          label="Eaten and burned. Drag across, or use the arrow keys, to read one."
          tip={
            f !== null && (
              <>
                <strong>
                  ate {energy[f].ate === null ? "–" : fmt(energy[f].ate!)} · burned {energy[f].burned === null ? "–" : fmt(energy[f].burned!)}
                </strong>
                <br />
                <span class="ro-dim">
                  {when(b[f])}
                  {b[f].span > 1 && " · daily average"}
                </span>
              </>
            )
          }
        >
          <EnergyLines b={b} points={energy} focus={f} />
        </Plot>
        <p class="muted small">
          Eaten counts days with every meal analyzed; burned is from Apple Health{pct ? `, ${pct}` : ""}. Today is left out until it's over.{isDay(b[0]) ? "" : ` Each point is the ${per(b)}'s average day.`}
        </p>
      </div>
    </>
  );
}

function NutrientPage(props: { days: DayTotals[]; b: Bucket[]; k: NutrientKey; label: string; unit: string; focus: number | null; onFocus: (i: number | null) => void; drill: ComponentChildren }) {
  const { days, b, k, label, unit, focus, onFocus, drill } = props;
  const pts = nutrientPoints(days, b, k);
  const avg = nutrientAverage(days, b, k);
  const daily = isDay(b[0]);
  return (
    <div class="card">
      <p class="readout">
        {avg.value !== null ? (
          <>
            <strong>
              {fmt(avg.value)} {unit}
            </strong>{" "}
            <span class="muted small">
              a day on average, over {avg.days} fully analyzed day{avg.days === 1 ? "" : "s"}
            </span>
          </>
        ) : (
          <span class="muted">No fully analyzed days in this period.</span>
        )}
      </p>
      <Plot
        n={b.length}
        focus={focus}
        onFocus={onFocus}
        label={`Daily ${label}. Drag across, or use the arrow keys, to read one.`}
        tip={
          focus !== null && (
            <>
              <strong>{pts[focus].value === null ? "nothing counted" : `${fmt(pts[focus].value!)} ${unit}${daily ? "" : " a day"}`}</strong>
              <br />
              <span class="ro-dim">
                {when(b[focus])}
                {pts[focus].partial && " · not all analyzed"}
                {!daily && ` · ${pts[focus].days} days`}
              </span>
            </>
          )
        }
      >
        <Bars b={b} points={pts} avg={avg.value} focus={focus} />
      </Plot>
      {drill}
      <p class="muted small">
        {daily ? "Paler bars: not every meal that day is analyzed yet, so the total is low." : `Each bar is the ${per(b)}'s average over its fully analyzed days.`}
      </p>
      <details>
        <summary class="small">Show as a table</summary>
        <table class="trend-table">
          <thead>
            <tr>
              <th>{daily ? "Day" : per(b) === "week" ? "Week" : "Month"}</th>
              <th>{label}</th>
            </tr>
          </thead>
          <tbody>
            {[...b].reverse().map((bk, i) => {
              const p = pts[b.length - 1 - i];
              return (
                <tr key={bk.from}>
                  <td>{when(bk)}</td>
                  <td>{p.value === null ? "—" : `${fmt(p.value)}${p.partial ? " (partial)" : ""}`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </details>
    </div>
  );
}

// The plot box shared by every chart: one column per bar is the drag target, and the pill
// is pinned to the top and kept inside the card. The drag is taken on this <div>, not the
// <svg>: WebKit ignores touch-action on SVG elements, so on an iPhone the page would scroll
// out from under the read (pattern from github.com/mishra69/cadence, frontend/js/charts.js).
function Plot({ n, focus, onFocus, label, tip, children }: { n: number; focus: number | null; onFocus: (i: number | null) => void; label: string; tip: ComponentChildren; children: ComponentChildren }) {
  const wrap = useRef<HTMLDivElement>(null);
  const tipEl = useRef<HTMLDivElement>(null);
  const pick = (clientX: number) => {
    const svg = wrap.current?.querySelector("svg");
    if (!svg) return;
    const r = svg.getBoundingClientRect();
    onFocus(Math.max(0, Math.min(n - 1, Math.floor(((clientX - r.left) / r.width) * n))));
  };
  const onPointer = (e: PointerEvent) => {
    e.preventDefault(); // a drag that starts on the plot is a read, never a scroll
    pick(e.clientX);
  };
  useLayoutEffect(() => {
    const t = tipEl.current;
    const w = wrap.current;
    if (!t || !w || focus === null) return;
    const cx = ((focus + 0.5) / n) * w.clientWidth;
    t.style.left = `${Math.max(0, Math.min(w.clientWidth - t.offsetWidth, cx - t.offsetWidth / 2))}px`;
  });
  return (
    <div
      ref={wrap}
      class="chart-plot"
      tabIndex={0}
      aria-label={label}
      onPointerDown={(e) => {
        try {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); // keeps the read alive past the edge
        } catch {
          /* already gone; the drag still works while over the plot */
        }
        onPointer(e);
      }}
      onPointerMove={onPointer}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        onFocus(focus === null ? n - 1 : Math.max(0, Math.min(n - 1, focus + (e.key === "ArrowLeft" ? -1 : 1))));
      }}
    >
      <div ref={tipEl} class={"chart-tip" + (tip ? " is-on" : "")} aria-live="polite">
        {tip}
      </div>
      {children}
    </div>
  );
}

const W = 340;
const H = 160;
const BOTTOM = 22;
const PLOT = H - BOTTOM;
// Every label for 7 or 12 bars; for 28 days, one a week, ending on the last day.
const showLabel = (i: number, n: number) => n <= 12 || (n - 1 - i) % 7 === 0;
function Axis({ b }: { b: Bucket[] }) {
  const slot = W / b.length;
  return (
    <>
      {b.map((bk, i) =>
        showLabel(i, b.length) ? (
          <text key={bk.from} x={i * slot + slot / 2} y={H - 6} text-anchor="middle">
            {bk.label}
          </text>
        ) : null,
      )}
    </>
  );
}
const Band = ({ focus, n }: { focus: number | null; n: number }) =>
  focus === null ? null : <rect class="focus-band" x={(focus * W) / n} y={0} width={W / n} height={PLOT} />;

// A bar from a baseline to a value, 4 px rounded at the data end (the dataviz mark spec).
function barPath(x: number, w: number, base: number, end: number) {
  const h = Math.abs(base - end);
  const r = Math.min(4, w / 2, h);
  return end <= base
    ? `M${x},${base} V${end + r} Q${x},${end} ${x + r},${end} H${x + w - r} Q${x + w},${end} ${x + w},${end + r} V${base} Z`
    : `M${x},${base} V${end - r} Q${x},${end} ${x + r},${end} H${x + w - r} Q${x + w},${end} ${x + w},${end - r} V${base} Z`;
}

function DeficitBars({ b, values, focus }: { b: Bucket[]; values: (number | null)[]; focus: number | null }) {
  const vs = values.map((v) => v ?? 0);
  const top = Math.max(1, ...vs) * 1.1;
  const low = Math.min(0, ...vs) * 1.1;
  const y = (v: number) => ((top - v) / (top - low)) * PLOT;
  const zero = y(0);
  const slot = W / b.length;
  const bw = Math.min(24, slot - 2);
  return (
    <svg class="chart deficit-chart" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <Band focus={focus} n={b.length} />
      {values.map((v, i) =>
        v !== null && v !== 0 ? <path key={i} class={v > 0 ? "bar deficit" : "bar surplus"} d={barPath(i * slot + (slot - bw) / 2, bw, zero, y(v))} /> : null,
      )}
      <line class="zero" x1={0} x2={W} y1={zero} y2={zero} />
      <Axis b={b} />
    </svg>
  );
}

function Bars({ b, points, avg, focus }: { b: Bucket[]; points: { value: number | null; partial: boolean }[]; avg: number | null; focus: number | null }) {
  const max = Math.max(1, ...points.map((p) => p.value ?? 0), avg ?? 0) * 1.1;
  const y = (v: number) => PLOT - (v / max) * PLOT;
  const slot = W / b.length;
  const bw = Math.min(24, slot - 2);
  return (
    <svg class="chart" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <Band focus={focus} n={b.length} />
      <line class="grid" x1={0} x2={W} y1={PLOT} y2={PLOT} />
      {points.map((p, i) =>
        p.value ? <path key={i} class={"bar" + (p.partial ? " partial" : "")} d={barPath(i * slot + (slot - bw) / 2, bw, PLOT, y(p.value))} /> : null,
      )}
      {avg !== null && (
        <>
          <line class="avg" x1={0} x2={W} y1={y(avg)} y2={y(avg)} />
          <text x={2} y={y(avg) - 4}>
            avg {fmt(avg)}
          </text>
        </>
      )}
      <Axis b={b} />
    </svg>
  );
}

// Eaten and burned as two lines on one kcal scale (not from zero: the gap between them is
// the point). A missing value breaks its line; each point also gets a dot, so a lone day
// still shows. Labelled at their last point instead of a legend.
function EnergyLines({ b, points, focus }: { b: Bucket[]; points: { ate: number | null; burned: number | null }[]; focus: number | null }) {
  const all = points.flatMap((p) => [p.ate, p.burned]).filter((v): v is number => v !== null);
  const slot = W / b.length;
  const x = (i: number) => i * slot + slot / 2;
  if (!all.length) {
    return (
      <svg class="chart" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        <Axis b={b} />
      </svg>
    );
  }
  const hi = Math.max(...all);
  const lo = Math.min(...all);
  const pad = Math.max(100, (hi - lo) * 0.15);
  const top = hi + pad;
  const bottom = Math.max(0, lo - pad);
  const y = (v: number) => 14 + ((top - v) / (top - bottom)) * (PLOT - 14);
  const line = (k: "ate" | "burned") => {
    let d = "";
    let prev = false;
    points.forEach((p, i) => {
      const v = p[k];
      if (v === null) return void (prev = false);
      d += `${prev ? "L" : "M"}${x(i)},${y(v)} `;
      prev = true;
    });
    return d;
  };
  const last = (k: "ate" | "burned") => {
    for (let i = points.length - 1; i >= 0; i--) if (points[i][k] !== null) return i;
    return -1;
  };
  const la = last("ate");
  const lb = last("burned");
  // Keep the two end labels apart when the lines end close together.
  const ya = la >= 0 ? y(points[la].ate!) : 0;
  const yb = lb >= 0 ? y(points[lb].burned!) : 0;
  const apart = la >= 0 && lb >= 0 && Math.abs(ya - yb) < 12 ? (ya < yb ? [-6, 6] : [6, -6]) : [0, 0];
  return (
    <svg class="chart energy-chart" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <Band focus={focus} n={b.length} />
      <line class="grid" x1={0} x2={W} y1={y(top - pad)} y2={y(top - pad)} />
      <text x={2} y={y(top - pad) - 3}>
        {fmt(hi)}
      </text>
      <line class="grid" x1={0} x2={W} y1={y(bottom + pad)} y2={y(bottom + pad)} />
      <text x={2} y={y(bottom + pad) - 3}>
        {fmt(lo)}
      </text>
      <path class="line burned" d={line("burned")} />
      <path class="line ate" d={line("ate")} />
      {points.map((p, i) => (
        <g key={i}>
          {p.burned !== null && <circle class="dot burned" cx={x(i)} cy={y(p.burned)} r={2.5} />}
          {p.ate !== null && <circle class="dot ate" cx={x(i)} cy={y(p.ate)} r={2.5} />}
        </g>
      ))}
      {lb >= 0 && (
        <text class="end burned" x={Math.min(W - 2, x(lb) - 6)} y={yb + apart[1] - 6} text-anchor="end">
          burned
        </text>
      )}
      {la >= 0 && (
        <text class="end ate" x={Math.min(W - 2, x(la) - 6)} y={ya + apart[0] + 14} text-anchor="end">
          ate
        </text>
      )}
      <Axis b={b} />
    </svg>
  );
}
