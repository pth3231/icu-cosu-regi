-- An optional note for the admin (for example a faculty page link) and when the admin decided.
ALTER TABLE professor_requests ADD COLUMN note TEXT;
ALTER TABLE professor_requests ADD COLUMN decided_at TEXT;
