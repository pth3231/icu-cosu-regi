export type Role = "student" | "professor" | "admin";
export type User = { id: number; email: string; googleSub: string; role: Role };

type Row = { id: number; email: string; google_sub: string; role: Role };
const toUser = (r: Row): User => ({
  id: r.id,
  email: r.email,
  googleSub: r.google_sub,
  role: r.role,
});

// shortcut: a known user whose Google email changed keeps the stored email, upgrade when renames matter.
export async function findOrCreateUser(
  db: D1Database,
  input: { email: string; googleSub: string },
): Promise<{ user: User } | { error: "email_taken" }> {
  const existing = await db
    .prepare("SELECT id, email, google_sub, role FROM users WHERE google_sub = ?")
    .bind(input.googleSub)
    .first<Row>();
  if (existing) return { user: toUser(existing) };

  try {
    const created = await db
      .prepare(
        "INSERT INTO users (email, google_sub) VALUES (?, ?) RETURNING id, email, google_sub, role",
      )
      .bind(input.email.trim().toLowerCase(), input.googleSub)
      .first<Row>();
    if (!created) throw new Error("insert returned no row");
    return { user: toUser(created) };
  } catch (err) {
    // The unique index is the authority, so a race between two sign-ins cannot create two accounts.
    if (!String(err).includes("UNIQUE")) throw err;
    // Two sign-ins for the same Google account can race: then the winner's row is ours.
    const winner = await db
      .prepare("SELECT id, email, google_sub, role FROM users WHERE google_sub = ?")
      .bind(input.googleSub)
      .first<Row>();
    return winner ? { user: toUser(winner) } : { error: "email_taken" };
  }
}

export async function findUserById(db: D1Database, id: number): Promise<User | null> {
  const row = await db
    .prepare("SELECT id, email, google_sub, role FROM users WHERE id = ?")
    .bind(id)
    .first<Row>();
  return row ? toUser(row) : null;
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
