-- Reports that a course's details are wrong or have changed (docs/specs/8-ratings.md).
CREATE TABLE course_reports (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  term        TEXT    NOT NULL,
  course_id   TEXT    NOT NULL,
  course_code TEXT    NOT NULL,
  kind        TEXT    NOT NULL CHECK (kind IN ('time', 'room', 'instructor', 'cancelled', 'other')),
  detail      TEXT    NOT NULL CHECK (length(detail) BETWEEN 1 AND 500),
  status      TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'rejected')),
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  decided_at  TEXT
);
CREATE UNIQUE INDEX course_reports_one_open ON course_reports (user_id, term, course_id) WHERE status = 'open';
CREATE INDEX course_reports_status ON course_reports (status, id);
-- So that deleting an account does not read every report: the unique index holds open ones only.
CREATE INDEX course_reports_user ON course_reports (user_id);
