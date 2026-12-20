-- Up to 3 plans per user and term. Courses are listed in plan_courses; the catalog file is the source
-- of course details, so only the course id is stored.
CREATE TABLE plans (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  term       TEXT    NOT NULL,
  slot       INTEGER NOT NULL CHECK (slot BETWEEN 1 AND 3),
  name       TEXT    NOT NULL DEFAULT '',
  updated_at TEXT    NOT NULL,
  PRIMARY KEY (user_id, term, slot)
);

CREATE TABLE plan_courses (
  user_id   INTEGER NOT NULL,
  term      TEXT    NOT NULL,
  slot      INTEGER NOT NULL,
  course_id TEXT    NOT NULL,
  PRIMARY KEY (user_id, term, slot, course_id),
  FOREIGN KEY (user_id, term, slot) REFERENCES plans(user_id, term, slot) ON DELETE CASCADE
);
