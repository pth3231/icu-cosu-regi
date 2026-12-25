import { type Criterion, type Published, publish, type Scores } from "../ratings/rules";

export type PairingRatings = {
  /**
   * Scores from everybody but the viewer, each null until enough of them rated. With the viewer's
   * own rating in it, trying all ten scores would tell the sum of the others.
   */
  scores: Record<Criterion, Published | null>;
  /** The viewer's own rating. */
  own: Scores | null;
};

/** What one viewer may know about a pairing. Counts, averages and other raters stay in here. */
export async function pairingRatings(
  db: D1Database,
  viewerId: number,
  code: string,
  instructor: string,
): Promise<PairingRatings> {
  const [all, mine] = await db.batch<Record<string, number | null>>([
    db
      .prepare(
        `SELECT COUNT(*) AS raters, AVG(teaching) AS teaching, AVG(attitude) AS attitude,
           AVG(difficulty) AS difficulty
         FROM ratings WHERE course_code = ? AND instructor = ? AND user_id <> ?`,
      )
      .bind(code, instructor, viewerId),
    db
      .prepare(
        `SELECT teaching, attitude, difficulty FROM ratings
         WHERE user_id = ? AND course_code = ? AND instructor = ?`,
      )
      .bind(viewerId, code, instructor),
  ]);
  const row = all?.results[0];
  const score = (criterion: Criterion) =>
    publish(criterion, row?.[criterion] ?? null, row?.raters ?? 0);
  return {
    scores: {
      teaching: score("teaching"),
      attitude: score("attitude"),
      difficulty: score("difficulty"),
    },
    own: (mine?.results[0] as Scores | undefined) ?? null,
  };
}

/** Creates or replaces the user's rating. False when the daily limit is reached: nothing changed. */
export async function saveRating(
  db: D1Database,
  userId: number,
  code: string,
  instructor: string,
  scores: Scores,
): Promise<boolean> {
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO write_quota (user_id, day, ratings) VALUES (?1, date('now', '+9 hours'), 1)
           ON CONFLICT (user_id) DO UPDATE SET
             ratings = CASE WHEN day = excluded.day THEN ratings + 1 ELSE 1 END,
             posts = CASE WHEN day = excluded.day THEN posts ELSE 0 END,
             flags = CASE WHEN day = excluded.day THEN flags ELSE 0 END,
             course_reports = CASE WHEN day = excluded.day THEN course_reports ELSE 0 END,
             day = excluded.day`,
        )
        .bind(userId),
      db
        .prepare(
          `INSERT INTO ratings (user_id, course_code, instructor, teaching, attitude, difficulty)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (user_id, course_code, instructor) DO UPDATE SET
             teaching = excluded.teaching, attitude = excluded.attitude, difficulty = excluded.difficulty`,
        )
        .bind(userId, code, instructor, scores.teaching, scores.attitude, scores.difficulty),
    ]);
    return true;
  } catch (err) {
    if (String(err).includes("quota_ratings")) return false;
    throw err;
  }
}

export async function deleteRating(
  db: D1Database,
  userId: number,
  code: string,
  instructor: string,
) {
  await db
    .prepare("DELETE FROM ratings WHERE user_id = ? AND course_code = ? AND instructor = ?")
    .bind(userId, code, instructor)
    .run();
}
