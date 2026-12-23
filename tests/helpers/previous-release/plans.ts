// The released query code, as it was before one row per plan and term (#224). It runs against the new schema
// between the migration and the deploy, and after a rollback. Delete it when 0009's views are dropped.
export type SavedPlan = {
  term: string;
  slot: number;
  name: string;
  updatedAt: string;
  courseIds: string[];
  /** 1 to 3 when the student ordered the plans; absent means by slot. */
  position?: number;
};

/** Deletes schedules of academic years before `oldest`; their courses go with them (cascade). */
export async function purgePlansBefore(db: D1Database, userId: number, oldest: string) {
  await db.prepare("DELETE FROM plans WHERE user_id = ? AND term < ?").bind(userId, oldest).run();
}

/** Every plan of one user: 2 reads. */
export async function listPlans(db: D1Database, userId: number): Promise<SavedPlan[]> {
  const [plans, courses] = await db.batch<Record<string, string | number>>([
    db
      .prepare(
        "SELECT term, slot, name, position, updated_at FROM plans WHERE user_id = ? ORDER BY term, slot",
      )
      .bind(userId),
    db
      .prepare("SELECT term, slot, course_id FROM plan_courses WHERE user_id = ? ORDER BY rowid")
      .bind(userId),
  ]);
  const byPlan = new Map<string, string[]>();
  for (const c of courses?.results ?? []) {
    const key = `${c.term}/${c.slot}`;
    byPlan.set(key, [...(byPlan.get(key) ?? []), String(c.course_id)]);
  }
  return (plans?.results ?? []).map((p) => ({
    term: String(p.term),
    slot: Number(p.slot),
    name: String(p.name),
    updatedAt: String(p.updated_at),
    courseIds: byPlan.get(`${p.term}/${p.slot}`) ?? [],
    ...(Number(p.position) ? { position: Number(p.position) } : {}),
  }));
}

/** The stored save time of one plan, or null when the account has no such plan. */
export async function savedAtOf(
  db: D1Database,
  userId: number,
  term: string,
  slot: number,
): Promise<string | null> {
  const row = await db
    .prepare("SELECT updated_at FROM plans WHERE user_id = ? AND term = ? AND slot = ?")
    .bind(userId, term, slot)
    .first<{ updated_at: string }>();
  return row?.updated_at ?? null;
}

/** Creates or replaces one plan and its courses in one batch (all or nothing). */
export async function savePlan(
  db: D1Database,
  userId: number,
  term: string,
  slot: number,
  name: string,
  courseIds: string[],
  position: number | null,
): Promise<SavedPlan> {
  const updatedAt = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        `INSERT INTO plans (user_id, term, slot, name, position, updated_at) VALUES (?, ?, ?, ?, COALESCE(?, 0), ?)
         ON CONFLICT (user_id, term, slot) DO UPDATE SET name = excluded.name, position = COALESCE(?, plans.position), updated_at = excluded.updated_at`,
      )
      .bind(userId, term, slot, name, position, updatedAt, position),
    db
      .prepare("DELETE FROM plan_courses WHERE user_id = ? AND term = ? AND slot = ?")
      .bind(userId, term, slot),
    ...courseIds.map((id) =>
      db
        .prepare("INSERT INTO plan_courses (user_id, term, slot, course_id) VALUES (?, ?, ?, ?)")
        .bind(userId, term, slot, id),
    ),
  ]);
  // null keeps the stored position, so read it back for the answer.
  const stored = await db
    .prepare("SELECT position FROM plans WHERE user_id = ? AND term = ? AND slot = ?")
    .bind(userId, term, slot)
    .first<{ position: number }>();
  const kept = Number(stored?.position ?? 0);
  return { term, slot, name, updatedAt, courseIds, ...(kept ? { position: kept } : {}) };
}

export async function deletePlan(db: D1Database, userId: number, term: string, slot: number) {
  await db.batch([
    db
      .prepare("DELETE FROM plan_courses WHERE user_id = ? AND term = ? AND slot = ?")
      .bind(userId, term, slot),
    db
      .prepare("DELETE FROM plans WHERE user_id = ? AND term = ? AND slot = ?")
      .bind(userId, term, slot),
  ]);
}
