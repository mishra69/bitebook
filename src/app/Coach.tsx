import { useEffect, useState } from "preact/hooks";
import { showToast } from "./lib/notify";

// Every habit tip a reply gave (D62), newest first; the kept ones stay on top. The start of
// coaching: later, kept tips can go into the prompt so it builds on them.
type Tip = { id: string; body: string; created_at: string; status: "open" | "kept"; follows: number; last_followed_at: string | null };

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

export function Coach() {
  const [tips, setTips] = useState<Tip[] | null>(null);
  const load = () =>
    fetch("/api/tips")
      .then((r) => r.json() as Promise<{ tips: Tip[] }>)
      .then((d) => setTips(d.tips))
      .catch(() => showToast({ text: "Couldn't load tips. Are you online?" }));
  useEffect(() => void load(), []);

  const set = async (t: Tip, status: "open" | "kept" | "dismissed") => {
    const res = await fetch(`/api/tips/${t.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    }).catch(() => null);
    if (!res?.ok) return showToast({ text: "Couldn't save. Are you online?" });
    await load();
    if (status === "dismissed") showToast({ text: "Tip dismissed.", action: { label: "Undo", run: () => void set(t, t.status) } });
  };

  if (tips === null) return <p class="muted">Loading…</p>;
  const kept = tips.filter((t) => t.status === "kept");
  const rest = tips.filter((t) => t.status !== "kept");
  const item = (t: Tip) => (
    <li key={t.id} class="tip">
      <p>{t.body}</p>
      {t.follows > 0 && (
        <p class="followed small">
          ✓ Followed {t.follows === 1 ? "once" : `${t.follows} times`} · last {new Date(t.last_followed_at!).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
        </p>
      )}
      <div class="tip-foot">
        <span class="muted small">{day(t.created_at)}</span>
        <span class="push">
          {t.status === "kept" ? (
            <button class="link" onClick={() => set(t, "open")}>Unpin</button>
          ) : (
            <button class="link" onClick={() => set(t, "kept")}>Keep</button>
          )}{" "}
          <button class="link" onClick={() => set(t, "dismissed")}>Dismiss</button>
        </span>
      </div>
    </li>
  );
  return (
    <section class="coach" aria-label="Coach">
      <h2 class="section-title">My tips</h2>
      {kept.length === 0 ? (
        <p class="muted small">Tap Keep on a tip worth remembering and it stays here. Each analysis is told about your kept tips and says when a meal follows one.</p>
      ) : (
        <ul class="tips">{kept.map(item)}</ul>
      )}
      <h2 class="section-title">All tips</h2>
      <p class="muted small">One from each analysis, newest first.</p>
      {rest.length === 0 ? <p class="muted">No tips yet. They come with each analysis.</p> : <ul class="tips">{rest.map(item)}</ul>}
    </section>
  );
}
