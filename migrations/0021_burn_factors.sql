-- How much of Apple Health's burn to count (D55): Health tends to overestimate, so the user
-- sets a percentage for active and for resting energy. energy_days keeps the raw numbers;
-- the percentages are applied when burn is read, to every day, so changing one recomputes
-- the past too.
ALTER TABLE users ADD COLUMN active_pct INTEGER NOT NULL DEFAULT 100;
ALTER TABLE users ADD COLUMN resting_pct INTEGER NOT NULL DEFAULT 100;
