import { useEffect, useState } from "preact/hooks";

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
  }[];
  invited: string[];
  waiting: { email: string; tries: number; first_at: string; last_at: string }[];
  attempts: { email: string; outcome: "refused" | "first"; at: string; notified: number }[];
};

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "never";
const usd = (v: number) => `$${v.toFixed(v < 10 ? 2 : 0)}`;

// The operator's page (D58), at #/admin and linked from nowhere: who uses Bitebook, what
// their automatic analysis costs, and who is waiting to be let in. Missed a push? It's here.
export function Admin() {
  const [d, setD] = useState<AdminData | null | "denied">(null);
  useEffect(() => {
    (async () => {
      const r = await fetch("/api/admin").catch(() => null);
      setD(r?.ok ? ((await r.json()) as AdminData) : "denied");
    })();
  }, []);
  if (d === null) return <p class="muted">Loading…</p>;
  if (d === "denied") return <p class="muted">Nothing here.</p>;
  const total = d.users.reduce((n, u) => n + u.cost_30d, 0);
  return (
    <section class="admin" aria-label="Admin">
      <h2 class="section-title">Waiting for approval</h2>
      <div class="card">
        {d.waiting.length === 0 ? (
          <p class="muted small">Nobody. Refused sign-ins show here until their email is added to ALLOWED_EMAILS.</p>
        ) : (
          <ul class="admin-list">
            {d.waiting.map((w) => (
              <li key={w.email}>
                <strong>{w.email}</strong>
                <span class="muted small">
                  {w.tries} attempt{w.tries === 1 ? "" : "s"}, last {when(w.last_at)}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p class="muted small">To let someone in, add their email to ALLOWED_EMAILS in wrangler.jsonc and deploy.</p>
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
        </div>
      ))}
      {d.invited.length > 0 && <p class="muted small">On the list, not signed in yet: {d.invited.join(", ")}</p>}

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
