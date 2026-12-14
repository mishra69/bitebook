-- D62: the reply's habit tips, kept for the Coach screen, and the notes it proposes, waiting
-- for the user's review.

-- One per imported batch that had a suggestion (and the ones before prompt/13, sorted once).
CREATE TABLE tips (
  id          TEXT PRIMARY KEY,                -- ULID
  user_id     TEXT NOT NULL REFERENCES users(id),
  batch_id    TEXT REFERENCES batches(id),
  body        TEXT NOT NULL,
  created_at  TEXT NOT NULL,                   -- when the reply was imported
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','kept','dismissed')),
  decided_at  TEXT
);
CREATE INDEX tips_by_user ON tips (user_id, created_at);

-- A note a reply proposed: new (note_id null) or a rewrite of an existing note.
CREATE TABLE note_suggestions (
  id          TEXT PRIMARY KEY,                -- ULID
  user_id     TEXT NOT NULL REFERENCES users(id),
  batch_id    TEXT NOT NULL REFERENCES batches(id),
  note_id     TEXT,                            -- the note to rewrite; null: a new note
  body        TEXT NOT NULL,                   -- may hold ___ where only the user knows the value
  reason      TEXT,
  created_at  TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','applied','dismissed')),
  decided_at  TEXT
);
CREATE INDEX note_suggestions_by_user ON note_suggestions (user_id, status);

-- The prompt's note labels: {"N1": "<note id>", …}, so a reply's "N2" finds its note.
ALTER TABLE batches ADD COLUMN note_map TEXT;
