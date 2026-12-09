import { useEffect, useState } from "preact/hooks";
import { dayWindow, localDate, pctNote, type DayTotals, type Overview } from "./lib/overview";
import { scoreDay, tally, type Goals, type Score } from "../shared/rings";
import { onMealsChanged } from "./lib/notify";

// The daily rings (D56): deficit outside, protein, fiber inside; a full ring is a goal reached.

const n = (v: number) => Math.round(v).toLocaleString();
const RADII = [0.42, 0.29, 0.16]; // of the size: deficit, protein, fiber
const KEYS = ["deficit", "protein", "fiber"] as const;

export function DayRings({ score, size, label }: { score: Score; size: number; label: string }) {
  const c = size / 2;
  const w = size * 0.11;
  if (score.state === "today")
    return (
      <svg class="rings today" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${label}: not scored yet`}>
        {RADII.map((r) => (
          <circle key={r} cx={c} cy={c} r={r * size} />
        ))}
      </svg>
    );
  const fill = score.state === "scored" ? score.fill : { deficit: 0, protein: 0, fiber: 0 };
  const aria =
    score.state === "scored"
      ? `${label}: deficit ${score.deficit === null ? "unknown" : n(score.deficit)} kcal, protein ${n(score.protein)} g, fiber ${n(score.fiber)} g`
      : score.state === "waiting"
        ? `${label}: ${score.left} meal${score.left === 1 ? "" : "s"} waiting for analysis`
        : `${label}: nothing logged`;
  return (
    <svg class="rings" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={aria}>
      {KEYS.map((k, i) => {
        const r = RADII[i] * size;
        const len = 2 * Math.PI * r;
        return (
          <g key={k} class={`ring-${k}`}>
            <circle class="track" cx={c} cy={c} r={r} stroke-width={w} />
            {fill[k] > 0 && (
              <circle class="bar" cx={c} cy={c} r={r} stroke-width={w} stroke-dasharray={`${(len * fill[k]).toFixed(1)} ${len.toFixed(1)}`} transform={`rotate(-90 ${c} ${c})`} />
            )}
          </g>
        );
      })}
    </svg>
  );
}

// The line under the rings: the goals, and how burn is counted when it isn't 100% (D55).
function Footnote({ o }: { o: Pick<Overview, "goals" | "burn_pct"> }) {
  const pct = pctNote(o.burn_pct);
  return (
    <p class="muted small rings-note">
      Goals: {n(o.goals.deficit_kcal)} kcal deficit, {o.goals.protein_g} g protein, {o.goals.fiber_g} g fiber (<a href="#/settings">Settings</a>). Burn from
      Apple Health{pct ? `, ${pct}` : ""}.
    </p>
  );
}

function Tally({ scores, prefix }: { scores: Score[]; prefix?: string }) {
  const t = tally(scores);
  if (!t.days) return null;
  return (
    <p class="rings-tally small">
      {prefix}
      <span>
        <span class="dot ring-deficit" />
        Deficit {t.burnDays ? `${t.deficit} of ${t.burnDays}` : "no burn yet"}
      </span>
      <span>
        <span class="dot ring-protein" />
        Protein {t.protein} of {t.days}
      </span>
      <span>
        <span class="dot ring-fiber" />
        Fiber {t.fiber} of {t.days}
      </span>
    </p>
  );
}

const WEEKDAY = ["S", "M", "T", "W", "T", "F", "S"];
const letter = (date: string) => WEEKDAY[new Date(date + "T12:00:00").getDay()];

// Home, under Today: the last 7 days and today, dashed until tomorrow.
export function WeekRings({ o }: { o: Overview }) {
  const days = dayWindow(o, 8).reverse(); // oldest first; the last is today
  if (!days.slice(0, 7).some((d) => d.meals > 0)) return null;
  const scores = days.map((d, i) => scoreDay(d, o.goals, i === 7));
  return (
    <section class="card week-rings" aria-label="Last 7 days">
      <div class="rings-head">
        <strong>Last 7 days</strong>
        <a href="#/trends">Calendar</a>
      </div>
      <div class="rings-row">
        {days.map((d, i) => (
          <div key={d.date} class={"rings-day" + (i === 7 ? " is-today" : "")}>
            <span class="small">{letter(d.date)}</span>
            <DayRings score={scores[i]} size={36} label={i === 7 ? "Today" : d.date} />
            <span class="tiny muted">{under(scores[i])}</span>
          </div>
        ))}
      </div>
      <Tally scores={scores.slice(0, 7)} />
      <p class="muted small">Dashed: today, scored tomorrow morning once tonight's Shortcut brings its burn. Empty: meals waiting for analysis.</p>
      <Footnote o={o} />
    </section>
  );
}

function under(s: Score) {
  if (s.state === "today") return "today";
  if (s.state === "waiting") return "…";
  if (s.state === "empty") return "–";
  return `${Number(s.met.deficit) + Number(s.met.protein) + Number(s.met.fiber)}/3`;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYNAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (v: number) => String(v).padStart(2, "0");

// Trends → Rings: a month of days, like Fitness; tap a day for its numbers.
export function RingsCalendar({ o }: { o: Overview }) {
  const now = new Date();
  const [month, setMonth] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [days, setDays] = useState<Map<string, DayTotals> | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => onMealsChanged(() => setVersion((v) => v + 1)), []);

  const first = `${month.y}-${pad(month.m + 1)}-01`;
  const next = month.m === 11 ? `${month.y + 1}-01-01` : `${month.y}-${pad(month.m + 2)}-01`;
  useEffect(() => {
    let live = true;
    fetch(`/api/days?before=${next}&limit=31`)
      .then((r) => (r.ok ? (r.json() as Promise<{ days: DayTotals[] }>) : Promise.reject()))
      .then((d) => live && setDays(new Map(d.days.filter((x) => x.date >= first).map((x) => [x.date, x]))))
      .catch(() => live && setDays(new Map()));
    return () => {
      live = false;
    };
  }, [first, version]);

  const today = localDate();
  const count = new Date(month.y, month.m + 1, 0).getDate();
  const lead = new Date(month.y, month.m, 1).getDay();
  const dates = Array.from({ length: count }, (_, i) => `${month.y}-${pad(month.m + 1)}-${pad(i + 1)}`);
  const scores = new Map(dates.filter((d) => d <= today).map((d) => [d, scoreDay(days?.get(d), o.goals, d === today)]));
  const isCurrent = month.y === now.getFullYear() && month.m === now.getMonth();
  const shown = sel && sel >= first && sel < next ? sel : isCurrent ? today : null;
  const move = (by: number) => {
    setDays(null);
    setMonth(({ y, m }) => ({ y: m + by < 0 ? y - 1 : m + by > 11 ? y + 1 : y, m: (m + by + 12) % 12 }));
  };

  return (
    <div class="rings-calendar">
      <div class="month-nav">
        <button class="icon-button" aria-label="Previous month" onClick={() => move(-1)}>‹</button>
        <strong>
          {MONTHS[month.m]} {month.y}
        </strong>
        <button class="icon-button" aria-label="Next month" disabled={isCurrent} onClick={() => move(1)}>›</button>
      </div>
      <div class="month-grid" aria-busy={!days}>
        {WEEKDAY.map((w, i) => (
          <span key={i} class="wd tiny muted" aria-hidden="true">{w}</span>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <span key={`x${i}`} />
        ))}
        {dates.map((d) => {
          const s = scores.get(d);
          const label = `${DAYNAMES[new Date(d + "T12:00:00").getDay()]}, ${MONTHS[month.m].slice(0, 3)} ${Number(d.slice(8))}`;
          return s ? (
            <button key={d} class={"month-day" + (d === shown ? " on" : "")} aria-pressed={d === shown} onClick={() => setSel(d)}>
              <span class="tiny">{Number(d.slice(8))}</span>
              <DayRings score={days ? s : { state: "empty" }} size={38} label={label} />
            </button>
          ) : (
            <span key={d} class="month-day future">
              <span class="tiny">{Number(d.slice(8))}</span>
            </span>
          );
        })}
      </div>
      {days && <Tally scores={[...scores.values()]} prefix={`${MONTHS[month.m]}${isCurrent ? " so far" : ""}: `} />}
      {shown && scores.get(shown) && <DayDetail date={shown} score={days ? scores.get(shown)! : { state: "empty" }} goals={o.goals} />}
      <Footnote o={o} />
    </div>
  );
}

function DayDetail({ date, score, goals }: { date: string; score: Score; goals: Goals }) {
  const title = date === localDate() ? "Today" : new Date(date + "T12:00:00").toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  return (
    <section class="card day-detail" aria-label={title}>
      <strong>{title}</strong>
      {score.state === "today" && <p class="muted small">Scored tomorrow morning, once tonight's Shortcut brings today's burn.</p>}
      {score.state === "empty" && <p class="muted small">Nothing logged.</p>}
      {score.state === "waiting" && (
        <p class="muted small">
          {score.left} meal{score.left === 1 ? "" : "s"} waiting for analysis. Scored once {score.left === 1 ? "it's" : "they're"} analyzed.
        </p>
      )}
      {score.state === "scored" && (
        <>
          <Bar k="deficit" name="Deficit" value={score.deficit} goal={goals.deficit_kcal} unit="kcal" fill={score.fill.deficit} met={score.met.deficit} />
          <Bar k="protein" name="Protein" value={score.protein} goal={goals.protein_g} unit="g" fill={score.fill.protein} met={score.met.protein} />
          <Bar k="fiber" name="Fiber" value={score.fiber} goal={goals.fiber_g} unit="g" fill={score.fill.fiber} met={score.met.fiber} />
          <p class="muted small">{score.burned === null ? `Ate ${n(score.ate)} kcal · no burn from Apple Health for this day` : `Burned ${n(score.burned)} · ate ${n(score.ate)} kcal`}</p>
        </>
      )}
    </section>
  );
}

function Bar({ k, name, value, goal, unit, fill, met }: { k: string; name: string; value: number | null; goal: number; unit: string; fill: number; met: boolean }) {
  const text = value === null ? "unknown" : value < 0 ? `surplus ${n(-value)} ${unit}` : `${n(value)} of ${n(goal)} ${unit}${met ? " ✓" : ""}`;
  return (
    <div class={`goal-bar ring-${k}`}>
      <div class="goal-bar-head">
        <span>{name}</span>
        <span class={met ? "met" : ""}>{text}</span>
      </div>
      <div class="goal-bar-track">
        <div class="goal-bar-fill" style={{ width: `${Math.round(fill * 100)}%` }} />
      </div>
    </div>
  );
}
