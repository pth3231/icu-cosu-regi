// The released query code, as it was before one row per plan and term (#224). It runs against the new schema
// between the migration and the deploy, and after a rollback. Delete it when 0009's views are dropped.
import type { Entry } from "../../../src/records/rules";
import { termOrder } from "../../../src/timetable/terms";

export type TermRecord = { term: string; updatedAt: string; entries: Entry[] };

const order = (term: string) => (term === "other" ? Number.POSITIVE_INFINITY : termOrder(term));

/** Every recorded term of one user, oldest first, `other` last. Courses are in code order. */
export async function listRecords(db: D1Database, userId: number): Promise<TermRecord[]> {
  const [terms, courses] = await db.batch<Record<string, string | number>>([
    db.prepare("SELECT term, updated_at FROM record_terms WHERE user_id = ?").bind(userId),
    db
      .prepare(
        "SELECT term, code, title, credits, counted, result FROM records WHERE user_id = ? ORDER BY code",
      )
      .bind(userId),
  ]);
  return (terms?.results ?? [])
    .map((t) => ({
      term: String(t.term),
      updatedAt: String(t.updated_at),
      entries: (courses?.results ?? [])
        .filter((r) => r.term === t.term)
        .map((r) => ({
          code: String(r.code),
          title: String(r.title),
          credits: Number(r.credits),
          creditsCounted: r.counted === 1,
          result: r.result as Entry["result"],
        })),
    }))
    .sort((a, b) => order(a.term) - order(b.term));
}

/** Creates or replaces one term and its courses in one batch (all or nothing). */
export async function saveTerm(db: D1Database, userId: number, term: string, entries: Entry[]) {
  await db.batch([
    db
      .prepare(
        `INSERT INTO record_terms (user_id, term, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (user_id, term) DO UPDATE SET updated_at = excluded.updated_at`,
      )
      .bind(userId, term, new Date().toISOString()),
    db.prepare("DELETE FROM records WHERE user_id = ? AND term = ?").bind(userId, term),
    ...entries.map((e) =>
      db
        .prepare(
          "INSERT INTO records (user_id, term, code, title, credits, counted, result) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(userId, term, e.code, e.title, e.credits, e.creditsCounted ? 1 : 0, e.result),
    ),
  ]);
}

/** Deletes one term; its courses go with it (cascade). */
export async function deleteTerm(db: D1Database, userId: number, term: string) {
  await db
    .prepare("DELETE FROM record_terms WHERE user_id = ? AND term = ?")
    .bind(userId, term)
    .run();
}
