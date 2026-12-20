import type { User } from "./users";

export type RequestStatus = "pending" | "approved" | "rejected";
export type ProfessorRequest = { status: RequestStatus; note: string | null; createdAt: string };

const COOLDOWN_HOURS = 24;
const NOTE_MAX = 500;

export async function getRequest(db: D1Database, userId: number): Promise<ProfessorRequest | null> {
  const row = await db
    .prepare("SELECT status, note, created_at FROM professor_requests WHERE user_id = ?")
    .bind(userId)
    .first<{ status: RequestStatus; note: string | null; created_at: string }>();
  return row ? { status: row.status, note: row.note, createdAt: row.created_at } : null;
}

// At most one request is ever pending, and a rejected user waits COOLDOWN_HOURS: this is the
// endpoint's rate limit, enforced by the database so it holds across every Worker instance.
export async function requestProfessorRole(
  db: D1Database,
  user: User,
  note: string,
): Promise<{ ok: true } | { error: "not_student" | "pending" | "cooldown" }> {
  if (user.role !== "student") return { error: "not_student" };
  const cleaned = note.trim().slice(0, NOTE_MAX) || null;
  const result = await db
    .prepare(
      `INSERT INTO professor_requests (user_id, note) VALUES (?1, ?2)
       ON CONFLICT (user_id) DO UPDATE
         SET status = 'pending', note = ?2, created_at = datetime('now'), decided_at = NULL
         WHERE status = 'rejected' AND decided_at <= datetime('now', ?3)`,
    )
    .bind(user.id, cleaned, `-${COOLDOWN_HOURS} hours`)
    .run();
  if (result.meta.changes > 0) return { ok: true };
  const existing = await getRequest(db, user.id);
  return { error: existing?.status === "rejected" ? "cooldown" : "pending" };
}
