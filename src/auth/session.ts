import type { Context } from "hono";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { findUserById, type Role, type User } from "../db/users";

export type Session = { id: number; sub: string; role: Role; exp: number };
export type SessionEnv = {
  Bindings: { DB: D1Database; SESSION_SECRET: string };
  Variables: { session: Session | null; user: User };
};

const COOKIE = "session";
const MAX_AGE = 30 * 24 * 60 * 60;
const nowSeconds = () => Math.floor(Date.now() / 1000);

export async function startSession(
  c: Context<SessionEnv>,
  user: { id: number; googleSub: string; role: Role },
  now = nowSeconds(),
) {
  const session: Session = {
    id: user.id,
    sub: user.googleSub,
    role: user.role,
    exp: now + MAX_AGE,
  };
  await setSignedCookie(c, COOKIE, JSON.stringify(session), c.env.SESSION_SECRET, {
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: "/",
    maxAge: MAX_AGE,
  });
}

export const endSession = (c: Context<SessionEnv>) => deleteCookie(c, COOKIE, { path: "/" });

async function readSession(c: Context<SessionEnv>): Promise<Session | null> {
  const raw = await getSignedCookie(c, c.env.SESSION_SECRET, COOKIE);
  if (!raw) return null; // missing, or the signature did not match
  try {
    const s: unknown = JSON.parse(raw);
    const ok =
      typeof s === "object" &&
      s !== null &&
      "id" in s &&
      "sub" in s &&
      "role" in s &&
      "exp" in s &&
      typeof s.id === "number" &&
      typeof s.sub === "string" &&
      typeof s.role === "string" &&
      typeof s.exp === "number" &&
      s.exp > nowSeconds();
    return ok ? (s as Session) : null;
  } catch {
    return null;
  }
}

// Reads trust the cookie: no database read. Use requireUser on anything that writes.
export const sessionMiddleware = createMiddleware<SessionEnv>(async (c, next) => {
  c.set("session", await readSession(c));
  await next();
});

// Reloads the user row, so a deleted or demoted user is blocked at once.
export const requireUser = createMiddleware<SessionEnv>(async (c, next) => {
  const session = c.get("session");
  const found = session ? await findUserById(c.env.DB, session.id) : null;
  // SQLite can reuse a row id after a delete, so the Google id must match too.
  const user = found && found.googleSub === session?.sub ? found : null;
  if (!user) {
    if (session) endSession(c);
    return c.text("Sign in required", 401);
  }
  c.set("user", user);
  await next();
});
