import { useEffect, useState } from "preact/hooks";
import { showToast } from "./lib/notify";

type Status = {
  key: { created_at: string; last_used_at: string | null } | null;
  last_run: { done_at: string; meals: number } | null;
  sent: number;
  changed_after: number;
  waiting: number;
  energy: { days: number; last_date: string | null; updated_at: string | null } | null;
  burn_pct: { active: number; resting: number };
};

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    showToast({ text: `${what} copied.` });
  } catch {
    showToast({ text: "Couldn't copy. Select it and copy instead." });
  }
}

// In Settings: Apple Health through an iOS Shortcut (D34). The key is shown once, with the
// steps to build the Shortcut; afterwards this shows when it last ran and what it sent.
export function AppleHealth() {
  const [s, setS] = useState<Status | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const load = () =>
    fetch("/api/apple-health")
      .then((r) => r.json() as Promise<Status>)
      .then(setS)
      .catch(() => {});
  useEffect(() => {
    load();
  }, []);

  const create = async () => {
    if (s?.key && !confirm("Make a new key? The Shortcut stops working until you paste the new one into it.")) return;
    const res = await fetch("/api/apple-health/key", { method: "POST" }).catch(() => null);
    if (!res?.ok) return showToast({ text: "Couldn't make a key. Are you online?" });
    setKey(((await res.json()) as { key: string }).key);
    load();
  };
  const revoke = async () => {
    if (!confirm("Turn off the Apple Health export? The Shortcut stops working.")) return;
    await fetch("/api/apple-health/key", { method: "DELETE" }).catch(() => null);
    setKey(null);
    load();
  };

  if (!s) return null;
  const url = `${location.origin}/shortcut/meals`;
  return (
    <>
      <h2 class="section-title">Apple Health</h2>
      <div class="card apple-health">
        <p class="muted small">
          Each night an iOS Shortcut sends the day's settled meals (energy, protein, carbs, fat, fiber) to Health at their
          meal times. A meal is sent once its estimate has settled: no question waiting, unchanged for 30 minutes. The same
          Shortcut brings back each day's burn (active and resting energy), for your deficit.
        </p>
        {s.key ? (
          <>
            <p>
              On · {s.last_run ? `last sent ${when(s.last_run.done_at)}, ${s.last_run.meals} meal${s.last_run.meals === 1 ? "" : "s"}` : "the Shortcut hasn't run yet"}
              {` · ${s.sent} sent in all · ${s.waiting} ready to send`}
            </p>
            <p class="muted small">
              {s.energy?.days
                ? `Burn from Health: ${s.energy.days} day${s.energy.days === 1 ? "" : "s"}, latest ${s.energy.last_date}, received ${when(s.energy.updated_at!)}`
                : "Burn from Health: not received yet."}
            </p>
            {s.energy?.days ? <BurnPct pct={s.burn_pct} onSaved={load} /> : null}
            {!key && (
              <details class="burn-guide">
                <summary>{s.energy?.days ? "How the Shortcut reads your burn" : "Add your burn to the Shortcut (new)"}</summary>
                <BurnSteps header="the same Authorization header as its other steps (the name pasted, not typed: the keyboard's suggestion adds a hidden space; the value copied from the first Get Contents of URL, Show More → Headers, or your password manager)" />
              </details>
            )}
            {s.changed_after > 0 && (
              <p class="muted small">
                {s.changed_after} meal{s.changed_after === 1 ? " was" : "s were"} re-estimated after being sent. Health keeps the earlier numbers.
              </p>
            )}
            <p>
              <button class="link" onClick={create}>New key</button> · <button class="link" onClick={revoke}>Turn off</button>
            </p>
          </>
        ) : (
          !key && <button class="button" onClick={create}>Set up the Shortcut</button>
        )}
        {key && <Guide url={url} keyValue={key} />}
      </div>
    </>
  );
}

// How much of Health's burn counts (D55). Health tends to overestimate, active energy most;
// the percentages apply to every day, past ones too, since the raw numbers are kept.
function BurnPct({ pct, onSaved }: { pct: { active: number; resting: number }; onSaved: () => void }) {
  const [active, setActive] = useState(String(pct.active));
  const [resting, setResting] = useState(String(pct.resting));
  const changed = active !== String(pct.active) || resting !== String(pct.resting);
  const save = async () => {
    const body = { active: Number(active), resting: Number(resting) };
    const res = await fetch("/api/apple-health/burn-pct", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    if (res?.status === 400) return showToast({ text: "Use whole numbers from 50 to 150." });
    if (!res?.ok) return showToast({ text: "Couldn't save. Are you online?" });
    showToast({ text: "Saved. Every day's burn is counted this way now." });
    onSaved();
  };
  return (
    <div class="burn-pct">
      <p class="muted small">
        Health often overestimates what you burn, active energy most. Count only part of it; this applies to every day, past
        ones too.
      </p>
      <label>
        Count active energy at <input type="number" inputMode="numeric" min={50} max={150} step={1} value={active} onInput={(e) => setActive(e.currentTarget.value)} /> %
      </label>
      <label>
        Count resting energy at <input type="number" inputMode="numeric" min={50} max={150} step={1} value={resting} onInput={(e) => setResting(e.currentTarget.value)} /> %
      </label>
      {changed && <button class="button secondary" onClick={save}>Save</button>}
    </div>
  );
}

// The end of the same Shortcut: read Active and Resting Energy per day and send them (D52),
// so one Shortcut and one automation do both directions.
function BurnSteps({ header }: { header: string }) {
  const url = `${location.origin}/shortcut/energy?active=`;
  return (
    <ol class="steps">
      <li>
        <b>Find Health Samples</b> where Type is <b>Active Energy</b> and Start Date <b>is in the last 30 days</b>; Unit <b>kcal</b>;
        Group By <b>Day</b>; Fill Missing <b>off</b>; Sort by Start Date.
      </li>
      <li>
        <b>Repeat with Each</b> item in <i>Health Samples</i>: a <b>Text</b> action holding the <i>Repeat Item</i>’s <b>Start Date</b>{" "}
        (tap it, Date Format <b>ISO 8601</b>), then <code>=</code>, then the <i>Repeat Item</i>’s <b>Value</b>. <b>End Repeat</b>, then{" "}
        <b>Combine Text</b> with <b>Custom</b> <code>;</code> and <b>Set Variable</b> <code>Active</code>.
      </li>
      <li>
        The same for <b>Resting Energy</b>, into a variable <code>Resting</code>.
      </li>
      <li>
        <b>Get Contents of URL</b>, Method <b>GET</b>, {header}, no request body. Its address: <code>{url}</code>{" "}
        <button class="link" onClick={() => copy(url, "Address")}>copy</button>, then the <i>Active</i> variable, then{" "}
        <code>&amp;resting=</code>, then the <i>Resting</i> variable. The burn travels in the address: on iPhone a Shortcut’s request with a
        body may never arrive. It answers with how many days were saved.
      </li>
    </ol>
  );
}

function Guide({ url, keyValue }: { url: string; keyValue: string }) {
  const header = `Bearer ${keyValue}`;
  return (
    <div class="guide">
      <p>
        <strong>Your key</strong> (shown only now; make a new one any time):
      </p>
      <p class="mono">{keyValue}</p>
      <p>
        <button class="button secondary" onClick={() => copy(url, "Address")}>Copy address</button>{" "}
        <button class="button secondary" onClick={() => copy(header, "Header value")}>Copy header value</button>
      </p>
      <p class="muted small">
        Save the key in your password manager now: Bitebook keeps only a fingerprint of it and can't show it again. In the
        Shortcut, paste it into one <b>Text</b> action at the top and use that Text as the header value in every step.
      </p>
      <p><strong>Build the Shortcut</strong> (Shortcuts app → +, name it “Bitebook to Health”):</p>
      <ol class="steps">
        <li>
          <b>Get Contents of URL</b>: paste the address. Tap ▸ to show more: Method <b>GET</b>, Headers → add <code>Authorization</code> with the
          header value (the Text from the top). Paste the word <code>Authorization</code> too, don't type it: the keyboard’s suggestion adds a
          hidden space, and a header name with a space makes iPhone drop the request (“The network connection was lost”).
        </li>
        <li>
          <b>Get Dictionary Value</b>: Value for <code>meals</code> in <i>Contents of URL</i>.
        </li>
        <li>
          <b>Repeat with Each</b> item in <i>Dictionary Value</i>. Inside the repeat:
          <ol>
            <li>
              <b>Get Dictionary Value</b> <code>date</code> in <i>Repeat Item</i>, then <b>Get Dates from Input</b> on it.
            </li>
            <li>
              <b>Get Dictionary Value</b> <code>kcal</code> in <i>Repeat Item</i>, then <b>Log Health Sample</b>: Dietary Energy, value{" "}
              <i>Dictionary Value</i>, kcal, Date <i>Dates</i>.
            </li>
            <li>
              The same for <code>protein_g</code> → Protein, <code>carbs_g</code> → Carbohydrates, <code>fat_g</code> → Total Fat (all in g).
            </li>
            <li>
              <b>Get Dictionary Value</b> <code>fiber_g</code>, then <b>If</b> it <i>has any value</i>: <b>Log Health Sample</b> Fiber (g),
              Date <i>Dates</i>. Older estimates have no fiber.
            </li>
          </ol>
        </li>
        <li>
          After <b>End Repeat</b>: <b>Get Dictionary Value</b> <code>done_url</code> in <i>Contents of URL</i>, then <b>Get Contents of URL</b>{" "}
          on it with Method <b>POST</b> and the same Authorization header. This tells Bitebook the meals are in Health, so they're never sent twice.
        </li>
        <li>
          Then read your burn and send it: the steps below.
          <BurnSteps header="the same Authorization header" />
        </li>
        <li>
          Optional: <b>Get Dictionary Value</b> <code>message</code> in that last <i>Contents of URL</i>, then <b>Show Notification</b> with
          it. You'll see what was logged and what's waiting, e.g. “0 meals logged. 3 waiting to settle, the next at 9:53 AM.”
        </li>
        <li>
          Check each <b>Log Health Sample</b>: its Value must be the <i>Dictionary Value</i> from the step just above it (tap it to see
          which step it comes from; Shortcuts names them all alike), and its Date must be <i>Dates</i>.
        </li>
        <li>Run it once by hand and allow Health access when asked. The first run sends every past meal.</li>
        <li>
          Automation tab → + → <b>Time of Day</b>, 11:45 PM, Daily → <b>Run Immediately</b> → run “Bitebook to Health”.
        </li>
      </ol>
    </div>
  );
}
