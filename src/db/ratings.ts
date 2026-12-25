import {
  type Criterion,
  MIN_RATINGS,
  type Published,
  publish,
  type Scores,
} from "../ratings/rules";

export type PairingRatings = {
  code: string;
  name: string;
  /**
   * Scores from everybody but the viewer, each null until enough of them rated. With the viewer's
   * own rating in it, trying all ten scores would tell the sum of the others.
   */
  scores: Record<Criterion, Published | null>;
  /** The viewer's own rating. */
  own: Scores | null;
};
/** The pairings of a course (code), of an instructor (name), or the one pairing of both. */
export type Group = { code: string; name?: string } | { code?: undefined; name: string };

type Averages = Record<Criterion, number | null> & { raters: number };

/**
 * The pairings of a group that have a public score or the viewer's rating, and what this viewer may
 * know about each. Others with too few ratings, all counts and all averages stay in here.
 */
export async function pairingRatings(
  db: D1Database,
  viewerId: number,
  { code, name }: Group,
): Promise<PairingRatings[]> {
  const by = Object.entries({ course_code: code, instructor: name }).filter(
    ([, v]) => v !== undefined,
  );
  const { results } = await db
    .prepare(
      `SELECT course_code AS code, instructor AS name,
         COUNT(*) FILTER (WHERE user_id <> ?1) AS raters,
         AVG(teaching) FILTER (WHERE user_id <> ?1) AS teaching,
         AVG(attitude) FILTER (WHERE user_id <> ?1) AS attitude,
         AVG(difficulty) FILTER (WHERE user_id <> ?1) AS difficulty,
         MAX(CASE WHEN user_id = ?1 THEN teaching END) AS ownTeaching,
         MAX(CASE WHEN user_id = ?1 THEN attitude END) AS ownAttitude,
         MAX(CASE WHEN user_id = ?1 THEN difficulty END) AS ownDifficulty
       FROM ratings WHERE ${by.map(([column]) => `${column} = ?`).join(" AND ")}
       GROUP BY course_code, instructor`,
    )
    .bind(viewerId, ...by.map(([, value]) => value))
    .all<
      Averages & {
        code: string;
        name: string;
        ownTeaching: number | null;
        ownAttitude: number | null;
        ownDifficulty: number | null;
      }
    >();
  return results
    .map((row) => ({
      code: row.code,
      name: row.name,
      scores: {
        teaching: publish("teaching", row.teaching, row.raters),
        attitude: publish("attitude", row.attitude, row.raters),
        difficulty: publish("difficulty", row.difficulty, row.raters),
      },
      own:
        row.ownDifficulty === null
          ? null
          : {
              teaching: row.ownTeaching,
              attitude: row.ownAttitude,
              difficulty: row.ownDifficulty,
            },
    }))
    .filter((pairing) => pairing.own || pairing.scores.difficulty);
}

/**
 * The difficulty of a course, or the teaching and attitude of an instructor. Only pairings with a
 * public score count, so a hidden one cannot be worked out. Each student but the viewer counts once.
 */
export async function combinedScores(
  db: D1Database,
  viewerId: number,
  group: { code: string } | { name: string },
): Promise<PairingRatings["scores"]> {
  const [by, other, value] =
    "code" in group
      ? ["course_code", "instructor", group.code]
      : ["instructor", "course_code", group.name];
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS raters, AVG(teaching) AS teaching, AVG(attitude) AS attitude,
         AVG(difficulty) AS difficulty
       FROM (
         SELECT AVG(teaching) AS teaching, AVG(attitude) AS attitude, AVG(difficulty) AS difficulty
         FROM ratings WHERE ${by} = ?1 AND user_id <> ?3 AND ${other} IN (
           SELECT ${other} FROM ratings WHERE ${by} = ?1 AND user_id <> ?3
           GROUP BY ${other} HAVING COUNT(*) >= ?2
         )
         GROUP BY user_id
       )`,
    )
    .bind(value, MIN_RATINGS, viewerId)
    .first<Averages>();
  const score = (criterion: Criterion) =>
    // Of a course only the difficulty: its other averages can come from fewer students than counted.
    "code" in group === (criterion === "difficulty") && row
      ? publish(criterion, row[criterion], row.raters)
      : null;
  return {
    teaching: score("teaching"),
    attitude: score("attitude"),
    difficulty: score("difficulty"),
  };
}

/** Every rating the user gave, by course code. */
export async function ownRatings(db: D1Database, userId: number) {
  const { results } = await db
    .prepare(
      `SELECT course_code AS code, instructor AS name, teaching, attitude, difficulty
       FROM ratings WHERE user_id = ? ORDER BY course_code, instructor`,
    )
    .bind(userId)
    .all<Scores & { code: string; name: string }>();
  return results;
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
