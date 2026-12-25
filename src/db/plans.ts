import { saveTime } from "./save-time";

export type SavedPlan = {
  term: string;
  slot: number;
  name: string;
  updatedAt: string;
  courseIds: string[];
  /** 1 to 3 when the student ordered the plans; absent means by slot. */
  position?: number;
};

type Row = {
  term: string;
  slot: number;
  name: string;
  position: number;
  course_ids: string;
  updated_at: string;
};
const COLUMNS = "term, slot, name, position, course_ids, updated_at";
const toPlan = (r: Row): SavedPlan => ({
  term: r.term,
  slot: r.slot,
  name: r.name,
  updatedAt: r.updated_at,
  courseIds: JSON.parse(r.course_ids) as string[],
  ...(r.position ? { position: r.position } : {}),
});

/** Deletes schedules of academic years before `oldest`. */
export async function purgePlansBefore(db: D1Database, userId: number, oldest: string) {
  await db.prepare("DELETE FROM plans WHERE user_id = ? AND term < ?").bind(userId, oldest).run();
}

/** Every plan of one user. */
export async function listPlans(db: D1Database, userId: number): Promise<SavedPlan[]> {
  const { results } = await db
    .prepare(`SELECT ${COLUMNS} FROM plans WHERE user_id = ? ORDER BY term, slot`)
    .bind(userId)
    .all<Row>();
  return results.map(toPlan);
}

export async function findPlan(
  db: D1Database,
  userId: number,
  term: string,
  slot: number,
): Promise<SavedPlan | null> {
  const row = await db
    .prepare(`SELECT ${COLUMNS} FROM plans WHERE user_id = ? AND term = ? AND slot = ?`)
    .bind(userId, term, slot)
    .first<Row>();
  return row && toPlan(row);
}

/**
 * Creates or replaces one plan, in one statement. `base` is the save time of the copy it replaces, null
 * for a new plan; when the stored copy is another one, nothing is written and the answer is null.
 * Without a base the plan is written over whatever is there. A null `position` keeps the stored one.
 */
export async function savePlan(
  db: D1Database,
  userId: number,
  term: string,
  slot: number,
  name: string,
  courseIds: string[],
  position: number | null,
  base?: string | null,
): Promise<SavedPlan | null> {
  const change = "name = ?4, position = COALESCE(?5, position), course_ids = ?6, updated_at = ?7";
  const values = [userId, term, slot, name, position, JSON.stringify(courseIds), saveTime(base)];
  const write =
    typeof base === "string"
      ? db
          .prepare(
            `UPDATE plans SET ${change}
             WHERE user_id = ?1 AND term = ?2 AND slot = ?3 AND updated_at = ?8 RETURNING ${COLUMNS}`,
          )
          .bind(...values, base)
      : db
          .prepare(
            `INSERT INTO plans (user_id, term, slot, name, position, course_ids, updated_at)
             VALUES (?1, ?2, ?3, ?4, COALESCE(?5, 0), ?6, ?7)
             ON CONFLICT (user_id, term, slot) DO ${base === null ? "NOTHING" : `UPDATE SET ${change}`}
             RETURNING ${COLUMNS}`,
          )
          .bind(...values);
  const row = await write.first<Row>();
  return row && toPlan(row);
}

/** Deletes one plan. With a `base`, only while that is the stored copy. False: nothing was deleted. */
export async function deletePlan(
  db: D1Database,
  userId: number,
  term: string,
  slot: number,
  base?: string,
): Promise<boolean> {
  const deleted = await db
    .prepare(
      `DELETE FROM plans WHERE user_id = ?1 AND term = ?2 AND slot = ?3
       AND (?4 IS NULL OR updated_at = ?4) RETURNING slot`,
    )
    .bind(userId, term, slot, base ?? null)
    .first();
  return deleted !== null;
}
