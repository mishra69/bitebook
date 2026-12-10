-- Who may sign in, managed from the operator's page (D59). ALLOWED_EMAILS in wrangler.jsonc
-- still lets its emails in (the operator first, so the page can never lock them out); this
-- table adds the rest. 'allowed' lets the email in; 'removed' takes it back (its sessions
-- stop on their next request); 'dismissed' hides a refused email from "Waiting for approval".
-- The operator's, like sign_in_attempts: no user_id.
CREATE TABLE access (
  email       TEXT PRIMARY KEY,               -- lowercased
  status      TEXT NOT NULL CHECK (status IN ('allowed','removed','dismissed')),
  updated_at  TEXT NOT NULL
);
