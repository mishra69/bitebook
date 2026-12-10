import { useEffect, useState } from "preact/hooks";
import { showToast } from "./lib/notify";

type AdminData = {
  users: {
    email: string;
    created_at: string;
    last_login_at: string;
    api_model: string | null;
    meals: number;
    meals_30d: number;
    last_meal: string | null;
    cost_usd: number;
    cost_30d: number;
    health: number;
    status: "active" | "removed";
    in_config: boolean;
  }[];
  invited: { email: string; in_config: boolean }[];
  waiting: { email: string; tries: number; first_at: string; last_at: string }[];
  attempts: { email: string; outcome: "refused" | "first"; at: string; notified: number }[];
};
type Access = "allowed" | "removed" | "dismissed";

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "never";
const usd = (v: number) => `$${v.toFixed(v < 10 ? 2 : 0)}`;

// The operator's page (D58, D59), at #/admin and linked from nowhere: who uses Bitebook,
// what their automatic analysis costs, who is waiting to be let in, and the buttons to let
// them in or out. Missed a push? It's here.
export function Admin() {
  const [d, setD] = useState<AdminData | null | "denied">(null);
  const [adding, setAdding] = useState("");
  const load = async () => {
    const r = await fetch("/api/admin").catch(() => null);
    setD(r?.ok ? ((await r.json()) as AdminData) : "denied");
  };
  useEffect(() => {
    load();
  }, []);

  const setAccess = async (email: string, status: Access, confirmText?: string) => {
    if (confirmText && !confirm(confirmText)) return false;
    const res = await fetch("/api/admin/access", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, status }),
    }).catch(() => null);
    if (!res?.ok) {
      showToast({ text: res?.status === 400 ? "That doesn't look like an email." : "Couldn't save. Are you online?" });
      return false;
    }
    const done = { allowed: `${email} can sign in now.`, removed: `${email} can't sign in any more.`, dismissed: `${email} dismissed.` };
    showToast({ text: done[status] });
    await load();
    return true;
  };

  if (d === null) return <p class="muted">Loading…</p>;
  if (d === "denied") return <p class="muted">Nothing here.</p>;
  const total = d.users.reduce((n, u) => n + u.cost_30d, 0);
  return (
    <section class="admin" aria-label="Admin">
      <h2 class="section-title">Waiting for approval</h2>
      <div class="card">
        {d.waiting.length === 0 ? (
          <p class="muted small">Nobody. Refused sign-ins show here.</p>
        ) : (
          <ul class="admin-list">
            {d.waiting.map((w) => (
              <li key={w.email}>
                <strong>{w.email}</strong>
                <span class="muted small">
                  {w.tries} attempt{w.tries === 1 ? "" : "s"}, last {when(w.last_at)}
                </span>
                <span class="admin-actions">
                  <button class="button small" onClick={() => setAccess(w.email, "allowed")}>Approve</button>
                  <button class="link" onClick={() => setAccess(w.email, "dismissed")}>Dismiss</button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <form
          class="admin-add"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await setAccess(adding.trim(), "allowed")) setAdding("");
          }}
        >
          <label>
            Let someone in before they try{" "}
            <input type="email" placeholder="name@example.com" value={adding} onInput={(e) => setAdding(e.currentTarget.value)} />
          </label>
          <button class="button secondary small" disabled={!adding.trim()}>Add</button>
        </form>
      </div>

      <h2 class="section-title">Users</h2>
      <p class="muted small">Automatic analysis cost, last 30 days: {usd(total)} in all. Chat batches cost nothing here.</p>
      {d.users.map((u) => (
        <div key={u.email} class="card admin-user">
          <p>
            <strong>{u.email}</strong> <span class={"tag " + u.status}>{u.status === "active" ? "Active" : "Removed"}</span>
          </p>
          <p class="small">
            {usd(u.cost_30d)} last 30 days · {usd(u.cost_usd)} in all
          </p>
          <p class="muted small">
            {u.meals} meals ({u.meals_30d} in 30 days), last {when(u.last_meal)} · signed in {when(u.last_login_at)} · since{" "}
            {new Date(u.created_at).toLocaleDateString()}
          </p>
          <p class="muted small">
            {u.api_model ? `Automatic analysis: ${u.api_model}` : "Chat batches"}
            {u.health ? " · Apple Health on" : ""}
          </p>
          {u.in_config ? (
            <p class="muted small">In ALLOWED_EMAILS (wrangler.jsonc): managed there.</p>
          ) : u.status === "active" ? (
            <button class="link" onClick={() => setAccess(u.email, "removed", `Remove ${u.email}? They're signed out on their next request. Their meals stay.`)}>
              Remove access
            </button>
          ) : (
            <button class="link" onClick={() => setAccess(u.email, "allowed")}>Allow again</button>
          )}
        </div>
      ))}
      {d.invited.length > 0 && (
        <div class="card">
          <p class="small">Allowed, not signed in yet</p>
          <ul class="admin-list">
            {d.invited.map((i) => (
              <li key={i.email}>
                <strong>{i.email}</strong>
                {i.in_config ? (
                  <span class="muted small">In ALLOWED_EMAILS</span>
                ) : (
                  <button class="link" onClick={() => setAccess(i.email, "removed")}>Take back</button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <h2 class="section-title">Recent sign-in attempts</h2>
      <div class="card">
        {d.attempts.length === 0 ? (
          <p class="muted small">None yet.</p>
        ) : (
          <ul class="admin-list">
            {d.attempts.map((a) => (
              <li key={a.email + a.at}>
                <span>
                  {a.outcome === "refused" ? "Refused" : "First sign-in"}: <strong>{a.email}</strong>
                </span>
                <span class="muted small">
                  {when(a.at)}
                  {a.notified ? " · push sent" : " · no push (already told today)"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
