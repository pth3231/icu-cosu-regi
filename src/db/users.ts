import { randomId } from "./random-id";

export type Role = "student" | "professor" | "admin";
export type User = {
  id: number;
  email: string;
  googleSub: string;
  role: Role;
  /** Every session of the account carries this value. Replacing it ends them all. */
  sessionKey: string;
};

type Row = { id: number; email: string; google_sub: string; role: Role; session_key: string };
const COLUMNS = "id, email, google_sub, role, session_key";
const toUser = (r: Row): User => ({
  id: r.id,
  email: r.email,
  googleSub: r.google_sub,
  role: r.role,
  sessionKey: r.session_key,
});
const newKey = () => crypto.randomUUID();

async function findBySub(db: D1Database, googleSub: string): Promise<User | null> {
  const row = await db
    .prepare(`SELECT ${COLUMNS} FROM users WHERE google_sub = ?`)
    .bind(googleSub)
    .first<Row>();
  if (!row || row.session_key) return row && toUser(row);
  // A row from before the column gets its key once. CASE: two sign-ins at once share the first one.
  const keyed = await db
    .prepare(
      `UPDATE users SET session_key = CASE session_key WHEN '' THEN ? ELSE session_key END
       WHERE id = ? RETURNING ${COLUMNS}`,
    )
    .bind(newKey(), row.id)
    .first<Row>();
  return keyed && toUser(keyed);
}

// shortcut: a known user whose Google email changed keeps the stored email, upgrade when renames matter.
export async function findOrCreateUser(
  db: D1Database,
  input: { email: string; googleSub: string },
): Promise<{ user: User } | { error: "email_taken" }> {
  const existing = await findBySub(db, input.googleSub);
  if (existing) return { user: existing };

  const user: User = {
    // Not the next free number: that one is given again once the last account is deleted, and browsers
    // keep unsaved plans under it.
    id: randomId(),
    email: input.email.trim().toLowerCase(),
    googleSub: input.googleSub,
    role: "student",
    sessionKey: newKey(),
  };
  try {
    await db
      .prepare(
        "INSERT INTO users (id, email, google_sub, role, session_key) VALUES (?, ?, ?, ?, ?)",
      )
      .bind(user.id, user.email, user.googleSub, user.role, user.sessionKey)
      .run();
    return { user };
  } catch (err) {
    // The unique index is the authority, so a race between two sign-ins cannot create two accounts.
    if (!String(err).includes("UNIQUE")) throw err;
    // Two sign-ins for the same Google account can race: then the winner's row is ours.
    const winner = await findBySub(db, input.googleSub);
    return winner ? { user: winner } : { error: "email_taken" };
  }
}

export async function findUserById(db: D1Database, id: number): Promise<User | null> {
  const row = await db.prepare(`SELECT ${COLUMNS} FROM users WHERE id = ?`).bind(id).first<Row>();
  return row ? toUser(row) : null;
}

/** Ends every session of the account. Only a session that is itself still valid can do it. */
export async function replaceSessionKey(db: D1Database, id: number, current: string) {
  await db
    .prepare("UPDATE users SET session_key = ? WHERE id = ? AND session_key = ?")
    .bind(newKey(), id, current)
    .run();
}

/** Deletes the account and all it owns. Its posts stay as blank rows, to hold the replies of others. */
// shortcut: reads every report of a post, as post_flags has no index by user. Add one past 100,000 reports.
export async function deleteUser(db: D1Database, id: number) {
  await db.batch([
    db
      .prepare(
        `UPDATE posts SET body = '', shown_name = NULL, deleted_at = datetime('now')
         WHERE author_id = ? AND deleted_at IS NULL`,
      )
      .bind(id),
    db.prepare("DELETE FROM users WHERE id = ?").bind(id), // the foreign keys take the rest along
  ]);
}

// The account whose email is ADMIN_EMAIL becomes admin when it signs in.
export async function promoteIfAdmin(
  db: D1Database,
  user: User,
  adminEmail: string,
): Promise<User> {
  const admin = adminEmail.trim().toLowerCase();
  if (!admin || user.email !== admin || user.role === "admin") return user;
  await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").bind(user.id).run();
  return { ...user, role: "admin" };
}
