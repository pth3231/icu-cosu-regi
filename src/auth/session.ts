import type { Context } from "hono";
import { deleteCookie, getCookie, getSignedCookie, setCookie, setSignedCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { findUserById, type Role, replaceSessionKey, type User } from "../db/users";
import type { Bindings, Env } from "../env";
import { MessagePage } from "../views/message";

export type Session = { id: number; key: string; role: Role; start: number; exp: number };
export type SessionEnv = Env;

const COOKIE = "session"; // sent as __Host-session
const DAY = 24 * 60 * 60;
const IDLE = 7 * DAY; // renewed while the student keeps using the site ...
const LONGEST = 30 * DAY; // ... but a new sign-in is needed this long after the last one
export const HOST_COOKIE = { prefix: "host", path: "/", secure: true, sameSite: "Lax" } as const;
const nowSeconds = () => Math.floor(Date.now() / 1000);

/** A signing key for each cookie, so a value signed for one is never accepted as another. */
export function cookieSecret(env: Bindings, purpose: "session" | "oauth") {
  if (!env.SESSION_SECRET) throw new Error("SESSION_SECRET is not set");
  return `${env.SESSION_SECRET}:${purpose}`;
}

async function writeSession(
  c: Context<SessionEnv>,
  user: Pick<User, "id" | "sessionKey" | "role">,
  start: number,
  exp: number,
  now: number,
) {
  const session: Session = { id: user.id, key: user.sessionKey, role: user.role, start, exp };
  await setSignedCookie(c, COOKIE, JSON.stringify(session), cookieSecret(c.env, "session"), {
    ...HOST_COOKIE,
    httpOnly: true,
    maxAge: exp - now,
  });
}

/**
 * Tells an open page whose browser this is now (0: signed out). The page's script reads it, so it
 * holds the id only, and the server never trusts it. An ended session leaves it: only a sign-out or
 * another account makes an open page drop what is typed into it.
 */
const noteUser = (c: Context<SessionEnv>, id: number) =>
  setCookie(c, "user", String(id), { ...HOST_COOKIE, maxAge: LONGEST });

export async function startSession(
  c: Context<SessionEnv>,
  user: Pick<User, "id" | "sessionKey" | "role">,
  now = nowSeconds(),
) {
  await writeSession(c, user, now, now + IDLE, now);
  noteUser(c, user.id);
}

const endSession = (c: Context<SessionEnv>) => {
  deleteCookie(c, COOKIE, HOST_COOKIE);
};

export function signOutHere(c: Context<SessionEnv>) {
  endSession(c);
  noteUser(c, 0);
}

/** Signs this browser out, then ends the account's sessions everywhere else (one row written). */
export async function signOut(c: Context<SessionEnv>) {
  signOutHere(c);
  const session = c.get("session");
  if (session) await replaceSessionKey(c.env.DB, session.id, session.key);
}

async function readSession(c: Context<SessionEnv>): Promise<Session | null> {
  if (!getCookie(c, COOKIE, "host")) return null;
  const raw = await getSignedCookie(c, cookieSecret(c.env, "session"), COOKIE, "host");
  if (!raw) return null; // missing, or the signature did not match
  try {
    const s: unknown = JSON.parse(raw);
    const ok =
      typeof s === "object" &&
      s !== null &&
      "id" in s &&
      "key" in s &&
      "role" in s &&
      "start" in s &&
      "exp" in s &&
      typeof s.id === "number" &&
      typeof s.key === "string" &&
      s.key !== "" &&
      typeof s.role === "string" &&
      typeof s.start === "number" &&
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

// Reloads the user row, so an ended session and a deleted or demoted user are blocked at once.
export const guard = (refuse: (c: Context<SessionEnv>) => Response | Promise<Response>) =>
  createMiddleware<SessionEnv>(async (c, next) => {
    const session = c.get("session");
    const found = session ? await findUserById(c.env.DB, session.id) : null;
    const user = found && found.sessionKey === session?.key ? found : null;
    if (!session || !user) {
      if (session) endSession(c);
      c.set("session", null); // the refusal is a signed-out page
      return refuse(c);
    }
    const now = nowSeconds();
    const exp = Math.min(now + IDLE, session.start + LONGEST);
    if (exp - session.exp >= DAY || user.role !== session.role)
      await writeSession(c, user, session.start, exp, now);
    c.set("user", user);
    await next();
  });

export const signedOut = (c: Context<SessionEnv>) =>
  c.html(
    MessagePage({
      title: "You are signed out",
      // Also the answer to a second tap on a button that ended the session, so it speaks of this form only.
      text: "This form came after the sign-out, so it changed nothing. Sign in, then open the page again to retry.",
      link: { href: "/auth/login", text: "Sign in" },
    }),
    401,
  );
// For forms: answers 401. A form with typed text uses guard() and gives the text back.
export const requireUser = guard(signedOut);
// For pages: sends the visitor to sign in.
export const requireUserPage = guard((c) => c.redirect("/auth/login", 302));

/** False once the signed-in account has sent too many changes this minute (limit in wrangler.jsonc). */
export const mayWrite = async (c: Context<SessionEnv>) =>
  (await c.env.WRITES.limit({ key: String(c.get("user").id) })).success;
