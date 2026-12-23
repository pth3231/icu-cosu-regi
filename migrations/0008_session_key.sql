-- Every session of an account carries this value; replacing it ends them all. Empty means "none yet":
-- it matches no session, and the next sign-in fills it. Code that does not know the column still works.
ALTER TABLE users ADD COLUMN session_key TEXT NOT NULL DEFAULT '';
