export type Professor = { id: number; email: string; name: string | null };

/** Every approved professor, with the catalog name the admin linked. */
export async function listProfessors(db: D1Database): Promise<Professor[]> {
  const { results } = await db
    .prepare(
      `SELECT id, email, instructor AS name FROM users LEFT JOIN professor_names ON user_id = id
       WHERE role = 'professor' ORDER BY email`,
    )
    .all<Professor>();
  return results;
}

export const linkedName = (db: D1Database, userId: number) =>
  db
    .prepare("SELECT instructor FROM professor_names WHERE user_id = ?")
    .bind(userId)
    .first<string>("instructor");

/** Links the professor to a name, or to none when it is empty. Replies under another name lose it. */
export async function setName(
  db: D1Database,
  userId: number,
  name: string,
): Promise<"done" | "missing" | "taken"> {
  const link = name
    ? db
        .prepare(
          `INSERT INTO professor_names (user_id, instructor)
           SELECT id, ? FROM users WHERE id = ? AND role = 'professor'
           ON CONFLICT (user_id) DO UPDATE SET instructor = excluded.instructor`,
        )
        .bind(name, userId)
    : db.prepare("DELETE FROM professor_names WHERE user_id = ?").bind(userId);
  try {
    const [, , professor] = await db.batch([
      link,
      db
        .prepare("UPDATE posts SET shown_name = NULL WHERE author_id = ? AND shown_name <> ?")
        .bind(userId, name),
      db.prepare("SELECT 1 FROM users WHERE id = ? AND role = 'professor'").bind(userId),
    ]);
    return professor?.results.length ? "done" : "missing";
  } catch (err) {
    // The unique index decides, so two links at once cannot share a name. Nothing was changed.
    if (String(err).includes("professor_names.instructor")) return "taken";
    throw err;
  }
}
