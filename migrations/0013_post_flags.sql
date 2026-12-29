-- Reports of comments and replies, one for each user and post. A settled report stays, so the same user
-- cannot bring it back.
CREATE TABLE post_flags (
  post_id     INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT    NOT NULL CHECK (reason IN ('abuse', 'personal_info', 'other')),
  resolved_at TEXT,
  PRIMARY KEY (post_id, user_id)
);
CREATE INDEX post_flags_open ON post_flags (post_id) WHERE resolved_at IS NULL;
