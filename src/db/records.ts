import { type Entry, MAX_TERMS } from "../records/rules";
import { termOrder } from "../timetable/terms";
import { saveTime } from "./save-time";

export type TermRecord = { term: string; updatedAt: string; entries: Entry[] };

const order = (term: string) => (term === "other" ? Number.POSITIVE_INFINITY : termOrder(term));

export const byCode = (entries: Entry[]) =>
  [...entries].sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));

/** Every recorded term of one user, oldest first, `other` last. Courses are in code order. */
export async function listRecords(db: D1Database, userId: number): Promise<TermRecord[]> {
  const { results } = await db
    .prepare("SELECT term, updated_at, entries FROM record_terms WHERE user_id = ?")
    .bind(userId)
    .all<{ term: string; updated_at: string; entries: string }>();
  return results
    .map((t) => ({
      term: t.term,
      updatedAt: t.updated_at,
      entries: byCode(JSON.parse(t.entries) as Entry[]),
    }))
    .sort((a, b) => order(a.term) - order(b.term));
}

/**
 * Creates or replaces one term, in one statement. `base` is the save time of the copy it replaces, ""
 * for a new term. False: nothing was written, because the stored copy is another one or, for a new
 * term, because the account has MAX_TERMS already.
 */
export async function saveTerm(
  db: D1Database,
  userId: number,
  term: string,
  entries: Entry[],
  base: string,
): Promise<boolean> {
  const saved = await db
    .prepare(
      base
        ? `UPDATE record_terms SET entries = ?3, updated_at = ?4
           WHERE user_id = ?1 AND term = ?2 AND updated_at = ?5 RETURNING term`
        : `INSERT INTO record_terms (user_id, term, entries, updated_at) SELECT ?1, ?2, ?3, ?4
           WHERE (SELECT COUNT(*) FROM record_terms WHERE user_id = ?1) < ?5
           ON CONFLICT DO NOTHING RETURNING term`,
    )
    .bind(userId, term, JSON.stringify(entries), saveTime(base), base || MAX_TERMS)
    .first();
  return saved !== null;
}

/** Deletes one term while `base` is the stored copy. False: it is not, and nothing was deleted. */
export async function deleteTerm(db: D1Database, userId: number, term: string, base: string) {
  const deleted = await db
    .prepare(
      "DELETE FROM record_terms WHERE user_id = ? AND term = ? AND updated_at = ? RETURNING term",
    )
    .bind(userId, term, base)
    .first();
  return deleted !== null;
}
