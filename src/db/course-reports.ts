import { countedWrite } from "./write-quota";

export const REPORT_KINDS = {
  time: "Time",
  room: "Room",
  instructor: "Instructor",
  cancelled: "Cancelled",
  other: "Something else",
};
export type ReportKind = keyof typeof REPORT_KINDS;
export type Decision = "accepted" | "rejected";

export type ReportedCourse = { term: string; id: string; code: string };
export type OpenReport = {
  id: number;
  term: string;
  courseId: string;
  code: string;
  kind: ReportKind;
  detail: string;
};

export const hasOpenReport = async (
  db: D1Database,
  userId: number,
  term: string,
  courseId: string,
) =>
  (await db
    .prepare(
      "SELECT 1 FROM course_reports WHERE user_id = ? AND term = ? AND course_id = ? AND status = 'open'",
    )
    .bind(userId, term, courseId)
    .first()) !== null;

/** "open" when this student already waits for a review of the course, "limit" past the daily limit. */
export async function addReport(
  db: D1Database,
  userId: number,
  { term, id, code }: ReportedCourse,
  kind: ReportKind,
  detail: string,
): Promise<"sent" | "open" | "limit"> {
  const insert = db
    .prepare(
      "INSERT INTO course_reports (user_id, term, course_id, course_code, kind, detail) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(userId, term, id, code, kind, detail);
  try {
    return (await countedWrite(db, userId, "course_reports", insert)) ? "sent" : "limit";
  } catch (err) {
    // The unique index decides, so two sends at once cannot both be kept.
    if (String(err).includes("UNIQUE constraint failed: course_reports")) return "open";
    throw err;
  }
}

/** The oldest 50 reports that wait, without who sent them. */
export const listOpenReports = async (db: D1Database) =>
  (
    await db
      .prepare(
        `SELECT id, term, course_id AS courseId, course_code AS code, kind, detail
         FROM course_reports WHERE status = 'open' ORDER BY id LIMIT 50`,
      )
      .all<OpenReport>()
  ).results;

/** False when no open report has this id. */
export async function decideReport(db: D1Database, id: number, decision: Decision) {
  const { meta } = await db
    .prepare(
      "UPDATE course_reports SET status = ?, decided_at = datetime('now') WHERE id = ? AND status = 'open'",
    )
    .bind(decision, id)
    .run();
  return meta.changes > 0;
}
