-- Each day's burn from Apple Health (D52): the Shortcut reads Active Energy and Resting
-- Energy per day and sends the last 30 days on every run, so a day's numbers are replaced
-- until they stop changing (late Watch syncs, the minutes after the 11:45 pm run).
-- `date` is the phone's local date, as Health grouped it. Total burn = active + resting.
CREATE TABLE energy_days (
  user_id       TEXT NOT NULL REFERENCES users(id),
  date          TEXT NOT NULL,              -- YYYY-MM-DD
  active_kcal   REAL,
  resting_kcal  REAL,
  updated_at    TEXT NOT NULL,
  PRIMARY KEY (user_id, date)
);
