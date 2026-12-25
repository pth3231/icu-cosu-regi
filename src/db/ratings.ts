import { type Criterion, type Published, publish, type Scores } from "../ratings/rules";

type PublicScores = Record<Criterion, Published | null>;
export type PairingRatings = {
  code: string;
  name: string;
  /**
   * Scores from everybody but the viewer, each null until enough of them rated. With the viewer's
   * own rating in it, trying all ten scores would tell the sum of the others.
   */
  scores: PublicScores;
  /** The viewer's own rating. */
  own: Scores | null;
};
/** The pairings of a course (code), of an instructor (name), or the one pairing of both. */
export type Group = { code: string; name?: string } | { code?: undefined; name: string };

type Row = Scores & { userId: number; code: string; name: string };
type Averages = Record<Criterion, number | null>;

const given = (rows: Averages[], criterion: Criterion) =>
  rows.map((row) => row[criterion]).filter((n) => n !== null);
const mean = (numbers: number[]) =>
  numbers.length ? numbers.reduce((sum, n) => sum + n, 0) / numbers.length : null;

function averagesOf(rows: Averages[]): Averages {
  const average = (criterion: Criterion) => mean(given(rows, criterion));
  return {
    teaching: average("teaching"),
    attitude: average("attitude"),
    difficulty: average("difficulty"),
  };
}

/** Takes one row for each student. */
function publicScores(rows: Averages[]): PublicScores {
  const score = (criterion: Criterion) => {
    const numbers = given(rows, criterion);
    return publish(criterion, mean(numbers), numbers.length);
  };
  return {
    teaching: score("teaching"),
    attitude: score("attitude"),
    difficulty: score("difficulty"),
  };
}

function groupBy<K>(rows: Row[], keyOf: (row: Row) => K): Row[][] {
  const groups = new Map<K, Row[]>();
  for (const row of rows) {
    const group = groups.get(keyOf(row));
    if (group) group.push(row);
    else groups.set(keyOf(row), [row]);
  }
  return [...groups.values()];
}

/**
 * What this viewer may know about a group. Exact counts, averages and who rated stay in here.
 * - `pairings`: those with a public score or the viewer's rating.
 * - `combined`: only pairings with a public score count, so a hidden one cannot be worked out. Each
 *   student but the viewer counts once.
 *
 * The rows are read once and averaged here: in SQL each step reads them again, and D1 bills each read.
 */
export async function groupRatings(
  db: D1Database,
  viewerId: number,
  { code, name }: Group,
): Promise<{ pairings: PairingRatings[]; combined: PublicScores }> {
  const by = Object.entries({ course_code: code, instructor: name }).filter(
    ([, v]) => v !== undefined,
  );
  const { results } = await db
    .prepare(
      `SELECT user_id AS userId, course_code AS code, instructor AS name,
         teaching, attitude, difficulty
       FROM ratings WHERE ${by.map(([column]) => `${column} = ?`).join(" AND ")}`,
    )
    .bind(...by.map(([, value]) => value))
    .all<Row>();
  const pairings: PairingRatings[] = [];
  const counted: Row[] = [];
  // A code has no space, so the key is unique.
  for (const rows of groupBy(results, (row) => `${row.code} ${row.name}`)) {
    const { code, name } = rows[0] as Row;
    const others = rows.filter((row) => row.userId !== viewerId);
    const own = rows.find((row) => row.userId === viewerId);
    const scores = publicScores(others);
    if (own || scores.difficulty) {
      pairings.push({
        code,
        name,
        scores,
        own: own
          ? { teaching: own.teaching, attitude: own.attitude, difficulty: own.difficulty }
          : null,
      });
    }
    if (scores.difficulty) counted.push(...others);
  }
  return {
    pairings,
    combined: publicScores(groupBy(counted, (row) => row.userId).map(averagesOf)),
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
