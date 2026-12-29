/** Runs the write and counts it for today. False when the daily limit is reached: nothing changed. */
export async function countedWrite(
  db: D1Database,
  userId: number,
  kind: "ratings" | "posts" | "flags" | "course_reports",
  write: D1PreparedStatement,
): Promise<boolean> {
  try {
    await db.batch([
      // The columns not named are 0 in the new row.
      db
        .prepare(
          `INSERT INTO write_quota (user_id, day, ${kind}) VALUES (?, date('now', '+9 hours'), 1)
           ON CONFLICT (user_id) DO UPDATE SET
             ratings = excluded.ratings + CASE WHEN day = excluded.day THEN ratings ELSE 0 END,
             posts = excluded.posts + CASE WHEN day = excluded.day THEN posts ELSE 0 END,
             flags = excluded.flags + CASE WHEN day = excluded.day THEN flags ELSE 0 END,
             course_reports = excluded.course_reports
               + CASE WHEN day = excluded.day THEN course_reports ELSE 0 END,
             day = excluded.day`,
        )
        .bind(userId),
      write,
    ]);
    return true;
  } catch (err) {
    if (String(err).includes(`quota_${kind}`)) return false;
    throw err;
  }
}
