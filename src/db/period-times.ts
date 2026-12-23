import { type TimeRow, type Times, timeRows } from "../timetable/schedule";

/** The saved period times. None means the official table is in use. */
export async function readTimeRows(db: D1Database): Promise<TimeRow[]> {
  const { results } = await db
    .prepare("SELECT is_super, period, start_min, end_min FROM period_times")
    .all<{ is_super: number; period: number; start_min: number; end_min: number }>();
  return results.map((r) => ({
    super: r.is_super === 1,
    period: r.period,
    start: r.start_min,
    end: r.end_min,
  }));
}

/** Replaces every saved time in one batch (all or nothing). Check them with `checkTimes` first. */
export async function saveTimes(db: D1Database, times: Times) {
  await db.batch([
    db.prepare("DELETE FROM period_times"),
    ...timeRows(times).map((r) =>
      db
        .prepare(
          "INSERT INTO period_times (is_super, period, start_min, end_min) VALUES (?, ?, ?, ?)",
        )
        .bind(r.super ? 1 : 0, r.period, r.start, r.end),
    ),
  ]);
}

/** Goes back to the official table. */
export async function resetTimes(db: D1Database) {
  await db.batch([db.prepare("DELETE FROM period_times")]);
}
