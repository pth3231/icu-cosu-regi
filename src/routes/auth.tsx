import { type Context, Hono } from "hono";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import { decodeIdTokenPayload, validateClaims } from "../auth/claims";
import { cookieSecret, HOST_COOKIE, signOut, startSession } from "../auth/session";
import { findOrCreateUser, promoteIfAdmin } from "../db/users";
import type { Env } from "../env";
import { Layout } from "../views/layout";

const OAUTH_COOKIE = "oauth"; // sent as __Host-oauth
const OAUTH_SECONDS = 600; // how long a started sign-in can be finished
const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const random = () => b64url(crypto.getRandomValues(new Uint8Array(32)));

const TIMETABLE = "/timetable"; // its script sends the plans that wait in this browser
type Next = "/" | typeof TIMETABLE;

const notice = (title: string, message: string, next: Next = "/") => (
  <Layout title={title}>
    <h1 class="text-2xl font-bold tracking-tight">{title}</h1>
    <p class="mt-2 max-w-prose text-ink-soft">{message}</p>
    <a
      class="btn btn-primary mt-5"
      href={next === "/" ? "/auth/login" : "/auth/login?from=timetable"}
    >
      Try again
    </a>
  </Layout>
);

export const auth = new Hono<Env>();

auth.get("/login", async (c) => {
  const state = random();
  const nonce = random();
  const verifier = random();
  const challenge = b64url(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))),
  );
  const next: Next = c.req.query("from") === "timetable" ? TIMETABLE : "/";
  // State, nonce and the PKCE verifier stay in a short-lived signed cookie, never in the URL.
  await setSignedCookie(
    c,
    OAUTH_COOKIE,
    JSON.stringify({ state, nonce, verifier, next, exp: Date.now() + OAUTH_SECONDS * 1000 }),
    cookieSecret(c.env, "oauth"),
    { ...HOST_COOKIE, httpOnly: true, maxAge: OAUTH_SECONDS },
  );
  const url = new URL(GOOGLE_AUTH);
  url.search = new URLSearchParams({
    client_id: c.env.GOOGLE_CLIENT_ID,
    redirect_uri: `${new URL(c.req.url).origin}/auth/callback`,
    response_type: "code",
    scope: "openid email",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    hd: c.env.ICU_EMAIL_DOMAIN,
  }).toString();
  // The chooser is the only prompt we allow: it is how a user switches account.
  if (c.req.query("prompt") === "select_account") url.searchParams.set("prompt", "select_account");
  return c.redirect(url.toString(), 302);
});

auth.get("/callback", async (c) => {
  const raw = await getSignedCookie(c, cookieSecret(c.env, "oauth"), OAUTH_COOKIE, "host");
  deleteCookie(c, OAUTH_COOKIE, HOST_COOKIE);
  let saved: {
    state: string;
    nonce: string;
    verifier: string;
    next: Next;
    exp: number;
  } | null = null;
  try {
    saved = raw ? JSON.parse(raw) : null;
  } catch {
    saved = null;
  }
  const code = c.req.query("code");
  const refuse = (title: string, message: string, status: 400 | 403 | 502) =>
    c.html(notice(title, message, saved?.next), status);
  // The browser drops the cookie in time; a copy of it must end too.
  const live = saved && saved.exp > Date.now();
  if (!saved || !live || c.req.query("state") !== saved.state || c.req.query("error") || !code) {
    return refuse("Sign-in failed", "The sign-in was cancelled or expired.", 400);
  }

  const tokenRes = await fetch(GOOGLE_TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: c.env.GOOGLE_CLIENT_ID,
      client_secret: c.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${new URL(c.req.url).origin}/auth/callback`,
      grant_type: "authorization_code",
      code_verifier: saved.verifier,
    }),
  });
  const body = tokenRes.ok
    ? ((await tokenRes.json().catch(() => null)) as { id_token?: string })
    : null;
  const claims = body?.id_token ? decodeIdTokenPayload(body.id_token) : null;
  if (!claims) {
    console.error(`token exchange failed: ${tokenRes.status}`); // the status only: the body may hold secrets
    return refuse("Sign-in failed", "Google could not complete the sign-in.", 502);
  }

  const checked = validateClaims(claims, {
    clientId: c.env.GOOGLE_CLIENT_ID,
    nonce: saved.nonce,
    domain: c.env.ICU_EMAIL_DOMAIN,
    now: Math.floor(Date.now() / 1000),
  });
  if (!checked.ok) {
    console.log("sign-in rejected", checked.reason);
    return refuse("Sign-in refused", "Only ICU Google accounts can sign in.", 403);
  }

  const found = await findOrCreateUser(c.env.DB, {
    email: checked.email,
    googleSub: checked.googleSub,
  });
  if ("error" in found) {
    return refuse(
      "Sign-in refused",
      "This email is already linked to another Google account.",
      403,
    );
  }
  const user = await promoteIfAdmin(c.env.DB, found.user, c.env.ADMIN_EMAIL);
  await startSession(c, user);
  return c.redirect(saved.next, 302);
});

const signOutTo = (next: string) => async (c: Context<Env>) => {
  try {
    await signOut(c);
  } catch (err) {
    // The cookie is gone all the same: a shared computer must never stay signed in.
    const cause = err instanceof Error ? err.message : String(err);
    console.error(`${c.req.method} ${c.req.path}: sessions not ended: ${cause.slice(0, 300)}`);
    return c.html(
      notice(
        "Signed out on this browser only",
        "The server had a problem, so other devices may still be signed in. To sign them out too, sign in here again later and sign out.",
      ),
      500,
    );
  }
  return c.redirect(next, 303);
};

// POST so that another site cannot sign a user out with a link or image.
auth.post("/logout", signOutTo("/"));
auth.post("/switch", signOutTo("/auth/login?prompt=select_account"));
