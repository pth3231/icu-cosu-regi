export type SavedPlan = {
  term: string;
  slot: number;
  name: string;
  updatedAt: string;
  courseIds: string[];
};

/** Every plan of one user: 2 reads. */
export async function listPlans(db: D1Database, userId: number): Promise<SavedPlan[]> {
  const [plans, courses] = await db.batch<Record<string, string | number>>([
    db
      .prepare(
        "SELECT term, slot, name, updated_at FROM plans WHERE user_id = ? ORDER BY term, slot",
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
): Promise<SavedPlan> {
  const updatedAt = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        `INSERT INTO plans (user_id, term, slot, name, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (user_id, term, slot) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`,
      )
      .bind(userId, term, slot, name, updatedAt),
    db
      .prepare("DELETE FROM plan_courses WHERE user_id = ? AND term = ? AND slot = ?")
      .bind(userId, term, slot),
    ...courseIds.map((id) =>
      db
        .prepare("INSERT INTO plan_courses (user_id, term, slot, course_id) VALUES (?, ?, ?, ?)")
        .bind(userId, term, slot, id),
    ),
  ]);
  return { term, slot, name, updatedAt, courseIds };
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
