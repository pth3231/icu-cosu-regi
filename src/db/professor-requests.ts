import type { User } from "./users";

export type RequestStatus = "pending" | "approved" | "rejected";
/** `mayAsk`: 1 once a rejected user may send a new request. */
export type ProfessorRequest = { status: RequestStatus; mayAsk: 0 | 1 };

const MAY_ASK = "status = 'rejected' AND decided_at <= datetime('now', '-24 hours')";
const NOTE_MAX = 500;

export async function getRequest(db: D1Database, userId: number): Promise<ProfessorRequest | null> {
  const row = await db
    .prepare(`SELECT status, ${MAY_ASK} AS mayAsk FROM professor_requests WHERE user_id = ?`)
    .bind(userId)
    .first<ProfessorRequest>();
  return row;
}

// At most one request is ever pending, and a rejected user waits 24 hours: this is the
// endpoint's rate limit, enforced by the database so it holds across every Worker instance.
export async function requestProfessorRole(
  db: D1Database,
  user: User,
  note: string,
): Promise<{ ok: true } | { error: "not_student" | "pending" | "cooldown" }> {
  if (user.role !== "student") return { error: "not_student" };
  // A form posts a line break as two characters; the field's maxlength counts one.
  const cleaned = note.replace(/\r\n/g, "\n").trim().slice(0, NOTE_MAX) || null;
  const result = await db
    .prepare(
      `INSERT INTO professor_requests (user_id, note) VALUES (?1, ?2)
       ON CONFLICT (user_id) DO UPDATE
         SET status = 'pending', note = ?2, created_at = datetime('now'), decided_at = NULL
         WHERE ${MAY_ASK}`,
    )
    .bind(user.id, cleaned)
    .run();
  if (result.meta.changes > 0) return { ok: true };
  const existing = await getRequest(db, user.id);
  return { error: existing?.status === "rejected" ? "cooldown" : "pending" };
}

export type PendingRequest = {
  userId: number;
  email: string;
  note: string | null;
};

export async function listPending(db: D1Database): Promise<PendingRequest[]> {
  const { results } = await db
    .prepare(
      `SELECT r.user_id, u.email, r.note FROM professor_requests r
       JOIN users u ON u.id = r.user_id WHERE r.status = 'pending' ORDER BY r.created_at`,
    )
    .all<{ user_id: number; email: string; note: string | null }>();
  return results.map((r) => ({ userId: r.user_id, email: r.email, note: r.note }));
}

// One D1 batch is one transaction: the role change only happens while the request is still
// pending, and the status only changes if it was pending.
export async function decide(
  db: D1Database,
  userId: number,
  decision: "approved" | "rejected",
): Promise<boolean> {
  const promote = db
    .prepare(
      `UPDATE users SET role = 'professor' WHERE id = ?1 AND role = 'student'
       AND EXISTS (SELECT 1 FROM professor_requests WHERE user_id = ?1 AND status = 'pending')`,
    )
    .bind(userId);
  const record = db
    .prepare(
      `UPDATE professor_requests SET status = ?2, decided_at = datetime('now')
       WHERE user_id = ?1 AND status = 'pending'`,
    )
    .bind(userId, decision);
  const results = await db.batch(decision === "approved" ? [promote, record] : [record]);
  return (results.at(-1)?.meta.changes ?? 0) > 0;
}
