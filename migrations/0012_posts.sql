-- Comments (depth 0) and replies (depth 1) on a course code and instructor. The constraints refuse a reply to
-- a reply, a reply under another pairing and a comment by a professor. Pages show the month of a post only.
CREATE TABLE posts (
  id           INTEGER PRIMARY KEY, -- random, set by the Worker, never the next number
  author_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  course_code  TEXT    NOT NULL,
  instructor   TEXT    NOT NULL,
  depth        INTEGER NOT NULL CHECK (depth IN (0, 1)),
  parent_id    INTEGER,
  parent_depth INTEGER,
  body         TEXT    NOT NULL CHECK (length(body) <= 1000),
  as_professor INTEGER NOT NULL DEFAULT 0 CHECK (as_professor IN (0, 1)),
  shown_name   TEXT,
  created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
  hidden_at    TEXT,
  deleted_at   TEXT,
  UNIQUE (id, depth, course_code, instructor),
  FOREIGN KEY (parent_id, parent_depth, course_code, instructor)
    REFERENCES posts (id, depth, course_code, instructor),
  CONSTRAINT posts_shape CHECK (
    (depth = 0 AND parent_id IS NULL AND parent_depth IS NULL) OR
    (depth = 1 AND parent_id IS NOT NULL AND parent_depth IS 0)),
  CONSTRAINT posts_professor_replies CHECK (as_professor = 0 OR depth = 1),
  CONSTRAINT posts_name CHECK (shown_name IS NULL OR (as_professor = 1 AND deleted_at IS NULL)),
  CONSTRAINT posts_wiped CHECK ((body = '') = (deleted_at IS NOT NULL)),
  CONSTRAINT posts_orphan CHECK (author_id IS NOT NULL OR deleted_at IS NOT NULL)
);
-- In the order of the page, so that a page of comments reads only its own rows.
CREATE INDEX posts_pairing ON posts
  (course_code, instructor, depth, strftime('%Y-%m', created_at, '+9 hours') DESC, id);
CREATE INDEX posts_instructor ON posts (instructor, course_code)
  WHERE hidden_at IS NULL AND deleted_at IS NULL;
CREATE INDEX posts_parent ON posts (parent_id);
CREATE INDEX posts_author ON posts (author_id);
CREATE INDEX posts_hidden ON posts (hidden_at) WHERE hidden_at IS NOT NULL;

-- The catalog name of a professor, set by the admin.
CREATE TABLE professor_names (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  instructor TEXT    NOT NULL UNIQUE CHECK (instructor NOT IN ('STAFF', 'TBA'))
);
