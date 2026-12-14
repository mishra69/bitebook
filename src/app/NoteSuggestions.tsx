import { useEffect, useState } from "preact/hooks";
import { showToast } from "./lib/notify";

// Notes a reply proposed (D62): nothing is saved until the user taps. Shown after an import
// on Analyze, and on Memory until each is added or dismissed.
type Suggestion = { id: string; note_id: string | null; body: string; reason: string | null; current: string | null };
const BLANK = "___"; // where only the user knows the value (NOTE_BLANK)

export function NoteSuggestions({ onChanged }: { onChanged?: () => void }) {
  const [list, setList] = useState<Suggestion[]>([]);
  const load = () =>
    fetch("/api/note-suggestions")
      .then((r) => r.json() as Promise<{ suggestions: Suggestion[] }>)
      .then((d) => setList(d.suggestions))
      .catch(() => {});
  useEffect(() => void load(), []);

  const decide = async (s: Suggestion, action: "apply" | "dismiss", body?: string) => {
    const res = await fetch(`/api/note-suggestions/${s.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, body }),
    }).catch(() => null);
    if (!res?.ok) {
      showToast({ text: res?.status === 400 ? "Fill in the blanks first." : "Couldn't save. Are you online?" });
      return false;
    }
    if (action === "apply") showToast({ text: s.current !== null ? "Note updated." : "Note added." });
    await load();
    onChanged?.();
    return true;
  };

  if (list.length === 0) return null;
  return (
    <section class="note-suggestions" aria-label="Suggested notes">
      <h2 class="section-title">Suggested notes</h2>
      <p class="muted small">From your analyses. Every future batch sees your notes; nothing changes until you tap.</p>
      {list.map((s) => (
        <SuggestionCard key={s.id} s={s} onApply={(body) => decide(s, "apply", body)} onDismiss={() => decide(s, "dismiss")} />
      ))}
    </section>
  );
}

function SuggestionCard({ s, onApply, onDismiss }: { s: Suggestion; onApply: (body?: string) => Promise<boolean>; onDismiss: () => void }) {
  const blank = s.body.includes(BLANK);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(s.body);
  const replaces = s.current !== null;
  return (
    <article class="card note-suggestion" aria-label={replaces ? "Suggested change to a note" : "Suggested note"}>
      <p class="muted small">{replaces ? "Change a note" : "New note"}</p>
      {replaces && (
        <p class="note-old">
          <span class="muted small">Now: </span>
          {s.current}
        </p>
      )}
      {editing ? (
        <textarea class="note" rows={4} maxLength={2000} value={text} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} />
      ) : (
        <p class="note-new">
          {replaces && <span class="muted small">New: </span>}
          {s.body}
        </p>
      )}
      {s.reason && !editing && <p class="muted small">{s.reason}</p>}
      {editing && text.includes(BLANK) && <p class="muted small">Replace each {BLANK} with your value.</p>}
      <div class="actions">
        {editing ? (
          <>
            <button class="button" disabled={!text.trim() || text.includes(BLANK)} onClick={async () => (await onApply(text)) && setEditing(false)}>
              {replaces ? "Save change" : "Save note"}
            </button>
            <button class="link" onClick={() => (setEditing(false), setText(s.body))}>
              Cancel
            </button>
          </>
        ) : (
          <>
            {blank ? (
              <button class="button" onClick={() => setEditing(true)}>
                Fill in
              </button>
            ) : (
              <>
                <button class="button" onClick={() => onApply()}>
                  {replaces ? "Replace" : "Add"}
                </button>
                <button class="link" onClick={() => setEditing(true)}>
                  Edit first
                </button>
              </>
            )}
            <button class="link" onClick={onDismiss}>
              Dismiss
            </button>
          </>
        )}
      </div>
    </article>
  );
}
