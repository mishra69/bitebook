-- Daily goals for the rings (D56): three measures where more is better. A day's deficit
-- (burned − eaten), protein and fiber are scored against them when read, so a changed goal
-- re-scores past days too.
ALTER TABLE users ADD COLUMN goal_deficit_kcal INTEGER NOT NULL DEFAULT 500;
ALTER TABLE users ADD COLUMN goal_protein_g INTEGER NOT NULL DEFAULT 130;
ALTER TABLE users ADD COLUMN goal_fiber_g INTEGER NOT NULL DEFAULT 30;
