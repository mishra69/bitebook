-- D63: kept tips go into each prompt as habits (T1, T2…); a reply credits the ones a meal
-- followed, and Coach shows the count.
ALTER TABLE tips ADD COLUMN follows INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tips ADD COLUMN last_followed_at TEXT;
-- The prompt's habit labels: {"T1": "<tip id>", …}, as note_map is for notes.
ALTER TABLE batches ADD COLUMN tip_map TEXT;
