import { Hono } from "hono";
import { setSignedCookie } from "hono/cookie";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cookieSecret } from "../src/auth/session";
import type { Bindings } from "../src/env";
import app from "../src/index";
import { timetablePage } from "../src/views/timetable";
import { noAssets } from "./helpers/assets";
import { createTestDb, noLimit } from "./helpers/db";

let db: D1Database;
let dispose: () => Promise<void>;
let env: Bindings;

const ORIGIN = "http://localhost:8787";
const b64url = (o: unknown) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const jwt = (claims: Record<string, unknown>) =>
  `${b64url({ alg: "RS256" })}.${b64url(claims)}.sig`;
const call = (path: string, init: RequestInit = {}) => app.request(`${ORIGIN}${path}`, init, env);
const cookieOf = (res: Response, name: string) =>
  (res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`)) ?? "").split(";")[0] ?? "";

beforeAll(async () => {
  ({ db, dispose } = await createTestDb());
  env = {
    DB: db,
    SESSION_SECRET: "test-secret-test-secret-test-secret",
    WRITES: noLimit,
    GOOGLE_CLIENT_ID: "client-1",
    GOOGLE_CLIENT_SECRET: "client-secret-1",
    ICU_EMAIL_DOMAIN: "icu.ac.jp",
    ASSETS: noAssets,
    ADMIN_EMAIL: "",
  };
});
afterAll(() => dispose());
beforeEach(async () => {
  await db.batch([db.prepare("DELETE FROM professor_requests"), db.prepare("DELETE FROM users")]);
});
afterEach(() => vi.restoreAllMocks());

// Starts a sign-in and returns what Google would have seen.
async function startLogin(query = "") {
  const res = await call(`/auth/login${query}`);
  const url = new URL(res.headers.get("location") ?? "");
  return { res, url, oauth: cookieOf(res, "__Host-oauth") };
}

const goodClaims = (nonce: string, change: Record<string, unknown> = {}) => ({
  iss: "https://accounts.google.com",
  aud: "client-1",
  exp: Math.floor(Date.now() / 1000) + 300,
  nonce,
  email: "ann@icu.ac.jp",
  email_verified: true,
  hd: "icu.ac.jp",
  sub: "sub-1",
  ...change,
});

const mockToken = (idToken: string, status = 200) =>
  vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response(JSON.stringify({ id_token: idToken }), { status }));

const count = async () =>
  (await db.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>())?.n ?? -1;

describe("GET /auth/login", () => {
  it("sends the browser to Google with PKCE, state, nonce and the ICU hint", async () => {
    const { res, url } = await startLogin();
    expect(res.status).toBe(302);
    expect(`${url.origin}${url.pathname}`).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    const p = url.searchParams;
    expect(p.get("client_id")).toBe("client-1");
    expect(p.get("redirect_uri")).toBe(`${ORIGIN}/auth/callback`);
    expect(p.get("response_type")).toBe("code");
    expect(p.get("scope")).toBe("openid email");
    expect(p.get("code_challenge_method")).toBe("S256");
    expect(p.get("code_challenge")).toBeTruthy();
    expect(p.get("state")).toBeTruthy();
    expect(p.get("nonce")).toBeTruthy();
    expect(p.get("hd")).toBe("icu.ac.jp");
    expect(p.has("prompt")).toBe(false);
  });

  it("keeps its secrets in a short-lived HttpOnly cookie, never in the URL", async () => {
    const { res, url } = await startLogin();
    const header = res.headers.getSetCookie().find((c) => c.startsWith("__Host-oauth=")) ?? "";
    for (const part of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/;", "Max-Age=600"]) {
      expect(header).toContain(part);
    }
    expect(url.href).not.toContain("client-secret-1");
    expect(url.searchParams.has("code_verifier")).toBe(false);
  });

  it("asks Google for the account chooser only when told to", async () => {
    expect((await startLogin("?prompt=select_account")).url.searchParams.get("prompt")).toBe(
      "select_account",
    );
    expect((await startLogin("?prompt=none")).url.searchParams.has("prompt")).toBe(false);
  });
});

describe("GET /auth/callback", () => {
  it("refuses a sign-in started more than 10 minutes ago, without asking Google", async () => {
    const { url, oauth } = await startLogin();
    const fetchMock = mockToken(
      jwt(goodClaims(url.searchParams.get("nonce") ?? "", { exp: Date.now() / 1000 + 900 })),
    );
    const back = () =>
      call(`/auth/callback?code=abc&state=${url.searchParams.get("state")}`, {
        headers: { cookie: oauth },
      });
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start + 601_000);
    const res = await back();
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("cancelled or expired");
    expect(fetchMock).not.toHaveBeenCalled();
    clock.mockReturnValue(start + 590_000);
    expect((await back()).status).toBe(302);
  });

  it("signs in a valid ICU account: creates the user, sets the session, goes home", async () => {
    const { url, oauth } = await startLogin();
    const nonce = url.searchParams.get("nonce") ?? "";
    const fetchMock = mockToken(jwt(goodClaims(nonce)));
    const res = await call(`/auth/callback?code=abc&state=${url.searchParams.get("state")}`, {
      headers: { cookie: oauth },
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/");
    expect(cookieOf(res, "__Host-session")).toMatch(/^__Host-session=/);
    expect(res.headers.getSetCookie().some((c) => /^__Host-oauth=;.*Max-Age=0/.test(c))).toBe(true);
    expect(await count()).toBe(1);

    const [tokenUrl, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(tokenUrl)).toBe("https://oauth2.googleapis.com/token");
    const body = new URLSearchParams(String((init as RequestInit).body));
    expect(body.get("code")).toBe("abc");
    expect(body.get("client_secret")).toBe("client-secret-1");
    expect(body.get("redirect_uri")).toBe(`${ORIGIN}/auth/callback`);
    expect(body.get("grant_type")).toBe("authorization_code");
    // The verifier sent to Google must hash to the challenge we gave Google.
    const hash = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(body.get("code_verifier") ?? ""),
    );
    const challenge = btoa(String.fromCharCode(...new Uint8Array(hash)))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect(challenge).toBe(url.searchParams.get("code_challenge"));
  });

  it("rejects a wrong state without calling Google", async () => {
    const { oauth } = await startLogin();
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const res = await call("/auth/callback?code=abc&state=forged", { headers: { cookie: oauth } });
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await count()).toBe(0);
  });

  it("refuses a session signed with the key of the sign-in cookie", async () => {
    const value = decodeURIComponent((await signIn()).slice("__Host-session=".length));
    const session = value.slice(0, value.lastIndexOf("."));
    const accountWith = async (purpose: "session" | "oauth") => {
      const signer = new Hono<{ Bindings: Bindings }>();
      signer.get("/", async (c) => {
        await setSignedCookie(c, "__Host-session", session, cookieSecret(c.env, purpose), {
          path: "/",
          secure: true,
        });
        return c.text("");
      });
      const cookie = cookieOf(await signer.request("/", {}, env), "__Host-session");
      return (await call("/account", { headers: { cookie } })).status;
    };
    expect(await accountWith("session")).toBe(200);
    expect(await accountWith("oauth")).toBe(302);
  });

  it("rejects a callback with no sign-in in progress", async () => {
    expect((await call("/auth/callback?code=abc&state=x")).status).toBe(400);
  });

  it("handles Google reporting an error", async () => {
    const { url, oauth } = await startLogin();
    const res = await call(
      `/auth/callback?error=access_denied&state=${url.searchParams.get("state")}`,
      { headers: { cookie: oauth } },
    );
    expect(res.status).toBe(400);
  });

  it("rejects a non-ICU account and creates nothing", async () => {
    const { url, oauth } = await startLogin();
    mockToken(
      jwt(goodClaims(url.searchParams.get("nonce") ?? "", { hd: undefined, email: "a@gmail.com" })),
    );
    const res = await call(`/auth/callback?code=abc&state=${url.searchParams.get("state")}`, {
      headers: { cookie: oauth },
    });
    expect(res.status).toBe(403);
    expect(cookieOf(res, "__Host-session")).toBe("");
    expect(await count()).toBe(0);
  });

  it("rejects an email that already belongs to another Google account", async () => {
    await db
      .prepare("INSERT INTO users (email, google_sub) VALUES ('ann@icu.ac.jp', 'other-sub')")
      .run();
    const { url, oauth } = await startLogin();
    mockToken(jwt(goodClaims(url.searchParams.get("nonce") ?? "")));
    const res = await call(`/auth/callback?code=abc&state=${url.searchParams.get("state")}`, {
      headers: { cookie: oauth },
    });
    expect(res.status).toBe(403);
    expect(cookieOf(res, "__Host-session")).toBe("");
    expect(await count()).toBe(1);
  });

  it("answers 502 when Google's token endpoint fails, without leaking details", async () => {
    const { url, oauth } = await startLogin();
    mockToken("", 500);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call(`/auth/callback?code=abc&state=${url.searchParams.get("state")}`, {
      headers: { cookie: oauth },
    });
    expect(log.mock.calls).toEqual([["token exchange failed: 500"]]); // the status, nothing else
    log.mockRestore();
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain("client-secret-1");
  });

  it.each([
    ["does not answer in time", "TimeoutError"],
    ["cannot be reached", "TypeError"],
  ])("offers to try again when Google %s", async (_, cause) => {
    const { url, oauth } = await startLogin();
    const late = AbortSignal.abort(new DOMException("too late", "TimeoutError"));
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(late);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      if (cause === "TypeError") throw new TypeError("connection lost to client-secret-1");
      init?.signal?.throwIfAborted();
      throw new Error("asked without a time limit");
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call(`/auth/callback?code=abc&state=${url.searchParams.get("state")}`, {
      headers: { cookie: oauth },
    });
    expect(log.mock.calls).toEqual([[`token exchange failed: ${cause}`]]);
    expect(res.status).toBe(502);
    expect(await res.text()).toContain("Try again");
    expect(cookieOf(res, "__Host-session")).toBe("");
  });
});

describe("where a sign-in ends", () => {
  const landing = async (login: string) => {
    const { url, oauth } = await startLogin(login);
    mockToken(jwt(goodClaims(url.searchParams.get("nonce") ?? "")));
    const res = await call(`/auth/callback?code=abc&state=${url.searchParams.get("state")}`, {
      headers: { cookie: oauth },
    });
    return res.headers.get("location");
  };

  it("returns to the timetable, which sends unsaved plans, from every sign-in link there", async () => {
    const html = String(timetablePage()).replace(/<template.*?<\/template>/gs, ""); // as a guest sees it
    const links = [...html.matchAll(/href="\/auth\/login([^"]*)"/g)].map((m) =>
      (m[1] ?? "").replaceAll("&amp;", "&"),
    );
    expect(links).toHaveLength(3); // the header, the phone menu and the save line
    for (const query of links) expect(await landing(query), query).toBe("/timetable");
  });

  it("goes home from anywhere else, whatever the address says", async () => {
    for (const query of ["", "?from=records", "?from=//evil.example", "?from=/timetable"])
      expect(await landing(query), query).toBe("/");
  });

  it("keeps the way back when the sign-in is refused and tried again", async () => {
    const { url, oauth } = await startLogin("?from=timetable");
    const res = await call(
      `/auth/callback?error=access_denied&state=${url.searchParams.get("state")}`,
      { headers: { cookie: oauth } },
    );
    expect(await res.text()).toContain('href="/auth/login?from=timetable"');
  });
});

describe("home page", () => {
  it("offers sign-in when signed out", async () => {
    const html = await (await call("/")).text();
    expect(html).toContain('href="/auth/login"');
  });
});

// A browser form post from our own pages.
const form = (cookie = "", origin = ORIGIN) => ({
  method: "POST",
  headers: {
    cookie,
    origin,
    "content-type": "application/x-www-form-urlencoded",
  },
  body: "",
});

async function signIn() {
  const { url, oauth } = await startLogin();
  mockToken(jwt(goodClaims(url.searchParams.get("nonce") ?? "")));
  const res = await call(`/auth/callback?code=abc&state=${url.searchParams.get("state")}`, {
    headers: { cookie: oauth },
  });
  vi.restoreAllMocks();
  return cookieOf(res, "__Host-session");
}

describe("signing out and switching account", () => {
  it("POST /auth/logout clears the session cookie and goes home", async () => {
    const session = await signIn();
    const res = await call("/auth/logout", form(session));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/");
    expect(res.headers.getSetCookie().join("\n")).toMatch(/__Host-session=;.*Max-Age=0/);
  });

  it.each(["/auth/logout", "/auth/switch"])(
    "%s ends every session of the account",
    async (path) => {
      const here = await signIn();
      const elsewhere = await signIn();
      expect((await call("/account", { headers: { cookie: elsewhere } })).status).toBe(200);
      const res = await call(path, form(here));
      for (const cookie of [here, elsewhere]) {
        expect((await call("/account", { headers: { cookie } })).status).toBe(302);
        expect((await call("/api/plans", { headers: { cookie } })).status).toBe(401);
      }
      // An open page of this browser sees that nobody is signed in now.
      expect(cookieOf(res, "__Host-user")).toBe("__Host-user=0");

      const fresh = await signIn();
      await call(path, form(here)); // an ended session cannot end the new one
      expect((await call("/account", { headers: { cookie: fresh } })).status).toBe(200);
      expect((await call("/account", { headers: { cookie: here } })).status).toBe(302);
    },
  );

  it("an ended session stays ended after the account is deleted and made again", async () => {
    const old = await signIn();
    await db.prepare("DELETE FROM users").run();
    await signIn();
    expect((await call("/account", { headers: { cookie: old } })).status).toBe(302);
  });

  it("still signs this browser out when the database cannot be written, and says so", async () => {
    const session = await signIn();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = { ...env, DB: undefined } as unknown as Bindings;
    const res = await app.request(`${ORIGIN}/auth/logout`, form(session), broken);
    expect(res.status).toBe(500);
    expect(res.headers.getSetCookie().join("\n")).toMatch(/__Host-session=;.*Max-Age=0/);
    expect(await res.text()).toContain("other devices");
    expect(log).toHaveBeenCalledOnce();
  });

  it("logging out while signed out is harmless", async () => {
    expect((await call("/auth/logout", form())).status).toBe(303);
  });

  it("POST /auth/switch clears the session and sends the user to Google's account chooser", async () => {
    const session = await signIn();
    const res = await call("/auth/switch", form(session));
    expect(res.status).toBe(303);
    expect(res.headers.getSetCookie().join("\n")).toContain("Max-Age=0");
    const next = res.headers.get("location") ?? "";
    expect(next).toBe("/auth/login?prompt=select_account");
    const google = await call(next);
    expect(new URL(google.headers.get("location") ?? "").searchParams.get("prompt")).toBe(
      "select_account",
    );
  });

  it("refuses a sign-out posted from another site", async () => {
    const session = await signIn();
    const res = await call("/auth/logout", form(session, "https://evil.example"));
    expect(res.status).toBe(403);
    expect(res.headers.getSetCookie().join("\n")).not.toContain("Max-Age=0");
  });

  it("shows sign-out and switch forms to a signed-in user", async () => {
    const session = await signIn();
    const html = await (await call("/", { headers: { cookie: session } })).text();
    expect(html).toContain('action="/auth/logout"');
    expect(html).toContain('action="/auth/switch"');
    expect(html).not.toContain('href="/auth/login"');
  });
});

describe("admin bootstrap", () => {
  it("makes the ADMIN_EMAIL account admin when it signs in", async () => {
    env.ADMIN_EMAIL = "Ann@ICU.ac.jp";
    try {
      await signIn();
    } finally {
      env.ADMIN_EMAIL = "";
    }
    const row = await db.prepare("SELECT role FROM users").first<{ role: string }>();
    expect(row?.role).toBe("admin");
  });
});
