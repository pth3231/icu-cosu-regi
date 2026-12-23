-- Courses of finished terms, typed by the student or copied from a plan. A copy on purpose: records
-- outlive plans and catalog files. The term 'other' holds credits with no ICU term.
CREATE TABLE record_terms (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  term       TEXT    NOT NULL CHECK (term = 'other' OR term GLOB '2[01][0-9][0-9][SAW]'),
  updated_at TEXT    NOT NULL,
  PRIMARY KEY (user_id, term)
) WITHOUT ROWID;

CREATE TABLE records (
  user_id INTEGER NOT NULL,
  term    TEXT    NOT NULL,
  code    TEXT    NOT NULL CHECK (length(code) BETWEEN 1 AND 16),
  title   TEXT    NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  credits REAL    NOT NULL CHECK (credits BETWEEN 0 AND 30),
  counted INTEGER NOT NULL CHECK (counted IN (0, 1)),
  result  TEXT    NOT NULL CHECK (result IN ('passed', 'not_passed')),
  PRIMARY KEY (user_id, term, code),
  FOREIGN KEY (user_id, term) REFERENCES record_terms(user_id, term) ON DELETE CASCADE
) WITHOUT ROWID;
