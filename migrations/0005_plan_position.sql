-- The order of the plans in the plan bar. 0 means "by slot" (plans saved before this column).
ALTER TABLE plans ADD COLUMN position INTEGER NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 3);
