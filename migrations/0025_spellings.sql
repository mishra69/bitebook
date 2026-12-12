-- Spelling hints for voice notes (D60): words the analysis model found a transcript got
-- wrong, as it spelled them. Whisper is given the most recently used ones; a word is used
-- again when a reply reports it or a new transcript spells it right. Unused for 60 days, it
-- stops being given, and the daily purge deletes it.
CREATE TABLE spellings (
  user_id       TEXT NOT NULL REFERENCES users(id),
  word          TEXT NOT NULL COLLATE NOCASE, -- as the model spelled it; one row per word, any case
  added_at      TEXT NOT NULL,
  last_used_at  TEXT NOT NULL,
  uses          INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, word)
);
CREATE INDEX spellings_by_use ON spellings (user_id, last_used_at);
