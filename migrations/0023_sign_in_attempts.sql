-- Sign-in attempts worth telling the operator about (D58): an email refused by the allow
-- list, or an allowed user's first sign-in. Not a user's data, so no user_id: it belongs to
-- the operator (the first email in ALLOWED_EMAILS), who gets a push and a list in Settings.
-- Kept 90 days (src/worker/purge.ts).
CREATE TABLE sign_in_attempts (
  id        TEXT PRIMARY KEY,                -- ULID
  email     TEXT NOT NULL,                   -- lowercased, as Google verified it
  outcome   TEXT NOT NULL CHECK (outcome IN ('refused','first')),
  at        TEXT NOT NULL,
  notified  INTEGER NOT NULL DEFAULT 0,      -- 1: a push was attempted for this one
  push      TEXT                             -- JSON: what the push service said, or why not
);
CREATE INDEX sign_in_attempts_by_email ON sign_in_attempts (email, at);
