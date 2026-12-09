import { AutoAnalysis } from "./AutoAnalysis";
import { ReminderSettings } from "./Reminders";
import { AppleHealth } from "./AppleHealth";
import { Goals } from "./Goals";

// Everything about how the app behaves for you, as opposed to what it knows about you
// (Memory). Reached from the avatar menu in the header (D37).
export function Settings({ email, onSignOut }: { email: string; onSignOut: () => void }) {
  return (
    <section class="settings" aria-label="Settings">
      <Goals />
      <AutoAnalysis />
      <ReminderSettings />
      <AppleHealth />
      <h2 class="section-title">Account</h2>
      <div class="card">
        <p>
          Signed in as <strong>{email}</strong>
        </p>
        <button class="button secondary" onClick={onSignOut}>Sign out</button>
      </div>
    </section>
  );
}
