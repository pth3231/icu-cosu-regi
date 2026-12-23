-- Period times edited by the admin, in minutes since midnight. No rows means the official table.
CREATE TABLE period_times (
  is_super  INTEGER NOT NULL CHECK (is_super IN (0, 1)),
  period    INTEGER NOT NULL CHECK (period BETWEEN 1 AND 8),
  start_min INTEGER NOT NULL CHECK (start_min BETWEEN 0 AND 1439),
  end_min   INTEGER NOT NULL CHECK (end_min BETWEEN 0 AND 1439),
  PRIMARY KEY (is_super, period),
  CHECK (end_min > start_min),
  CHECK (is_super = 0 OR period IN (4, 5, 7))
) STRICT;
