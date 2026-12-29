-- One row per plan and per record term: the courses move into it as a JSON list, so a save writes one row.
-- course_ids: ["30001", ...] in plan order.
-- entries: [{"code","title","credits","creditsCounted","result"}, ...], one per course.
ALTER TABLE plans ADD COLUMN course_ids TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(course_ids) AND json_type(course_ids) = 'array');
ALTER TABLE record_terms ADD COLUMN entries TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(entries) AND json_type(entries) = 'array');

UPDATE plans SET course_ids = (
  SELECT json_group_array(course_id) FROM (
    SELECT c.course_id FROM plan_courses c
    WHERE c.user_id = plans.user_id AND c.term = plans.term AND c.slot = plans.slot
    ORDER BY c.rowid
  )
);
-- 17 digits: a third must come back as exactly the same number.
UPDATE record_terms SET entries = (
  SELECT json_group_array(json(entry)) FROM (
    SELECT json_object('code', r.code, 'title', r.title, 'credits', json(printf('%!.17g', r.credits)),
      'creditsCounted', json(iif(r.counted, 'true', 'false')), 'result', r.result) AS entry
    FROM records r
    WHERE r.user_id = record_terms.user_id AND r.term = record_terms.term
    ORDER BY r.code
  )
);

-- The old rows stay for one release as a copy of this moment. They still go with their plan, term or account.
ALTER TABLE plan_courses RENAME TO plan_courses_old;
ALTER TABLE records RENAME TO records_old;

-- The released code runs until the deploy, and again after a rollback. Under the old names it reads and
-- writes the new columns, so there is only one copy of the truth. Drop these with the old tables (#236).
-- While they exist a full export cannot be imported as it is: it lists the triggers before their views.
-- Back up with --no-schema, see "Backup and restore" in docs/ideas/3-auth-and-deployment.md.
CREATE VIEW plan_courses AS
  SELECT p.user_id, p.term, p.slot, c.value AS course_id, c.key AS rowid
  FROM plans p, json_each(p.course_ids) c;
CREATE TRIGGER plan_courses_insert INSTEAD OF INSERT ON plan_courses BEGIN
  UPDATE plans SET course_ids = json_insert(course_ids, '$[#]', NEW.course_id)
  WHERE user_id = NEW.user_id AND term = NEW.term AND slot = NEW.slot;
END;
-- The released code only ever deletes all courses of a plan, or of a term.
CREATE TRIGGER plan_courses_delete INSTEAD OF DELETE ON plan_courses BEGIN
  UPDATE plans SET course_ids = '[]'
  WHERE user_id = OLD.user_id AND term = OLD.term AND slot = OLD.slot;
END;

CREATE VIEW records AS
  SELECT t.user_id, t.term, e.value ->> '$.code' AS code, e.value ->> '$.title' AS title,
    e.value ->> '$.credits' AS credits, e.value ->> '$.creditsCounted' AS counted,
    e.value ->> '$.result' AS result
  FROM record_terms t, json_each(t.entries) e;
CREATE TRIGGER records_insert INSTEAD OF INSERT ON records BEGIN
  UPDATE record_terms SET entries = json_insert(entries, '$[#]', json_object(
    'code', NEW.code, 'title', NEW.title, 'credits', json(printf('%!.17g', NEW.credits)),
    'creditsCounted', json(iif(NEW.counted, 'true', 'false')), 'result', NEW.result))
  WHERE user_id = NEW.user_id AND term = NEW.term;
END;
CREATE TRIGGER records_delete INSTEAD OF DELETE ON records BEGIN
  UPDATE record_terms SET entries = '[]' WHERE user_id = OLD.user_id AND term = OLD.term;
END;
