-- One rating per student, course code and instructor. An instructor is the exact catalog text. STAFF and
-- TBA are not people, so those rows hold difficulty only. No date on purpose: it could point to a writer.
CREATE TABLE ratings (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_code TEXT    NOT NULL CHECK (length(course_code) BETWEEN 1 AND 10),
  instructor  TEXT    NOT NULL CHECK (length(instructor) BETWEEN 1 AND 100),
  teaching    INTEGER CHECK (teaching IN (1,2,3,4,5,6,7,8,9,10)),
  attitude    INTEGER CHECK (attitude IN (1,2,3,4,5,6,7,8,9,10)),
  difficulty  INTEGER NOT NULL CHECK (difficulty IN (1,2,3,4,5,6,7,8,9,10)),
  PRIMARY KEY (user_id, course_code, instructor),
  CONSTRAINT ratings_person CHECK (CASE WHEN instructor IN ('STAFF', 'TBA')
    THEN teaching IS NULL AND attitude IS NULL
    ELSE teaching IS NOT NULL AND attitude IS NOT NULL END)
);
CREATE INDEX ratings_pairing ON ratings (course_code, instructor);
CREATE INDEX ratings_instructor ON ratings (instructor);

-- What each user wrote on one day (Japan time). A failed check refuses the write it is batched with.
CREATE TABLE write_quota (
  user_id        INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  day            TEXT    NOT NULL,
  ratings        INTEGER NOT NULL DEFAULT 0 CONSTRAINT quota_ratings CHECK (ratings <= 40),
  posts          INTEGER NOT NULL DEFAULT 0 CONSTRAINT quota_posts CHECK (posts <= 10),
  flags          INTEGER NOT NULL DEFAULT 0 CONSTRAINT quota_flags CHECK (flags <= 10),
  course_reports INTEGER NOT NULL DEFAULT 0 CONSTRAINT quota_course_reports CHECK (course_reports <= 5)
);
