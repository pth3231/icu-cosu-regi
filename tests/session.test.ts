import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { requireUser, type SessionEnv, sessionMiddleware, startSession } from "../src/auth/session";
import { findOrCreateUser } from "../src/db/users";
import { createTestDb } from "./helpers/db";

let db: D1Database;
let dispose: () => Promise<void>;
let env: SessionEnv["Bindings"];

const app = new Hono<SessionEnv>();
app.use(sessionMiddleware);
app.post("/login/:id/:role", async (c) => {
  const now = c.req.query("now") ? Number(c.req.query("now")) : undefined;
  await startSession(
    c,
    {
      id: Number(c.req.param("id")),
      sessionKey: c.req.query("key") ?? "key-1",
      role: c.req.param("role") as "student",
    },
    now,
  );
  return c.text("ok");
});
app.get("/whoami", (c) => c.json(c.get("session")));
app.post("/write", requireUser, (c) => c.json({ id: c.get("user").id, role: c.get("user").role }));

const call = (path: string, init: RequestInit = {}) => app.request(path, init, env);
const cookieOf = (res: Response) => (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
const withCookie = (cookie: string) => ({ method: "POST", headers: { cookie } });

beforeAll(async () => {
  ({ db, dispose } = await createTestDb());
  env = { DB: db, SESSION_SECRET: "test-secret-test-secret-test-secret" } as SessionEnv["Bindings"];
});
afterAll(() => dispose());
beforeEach(async () => {
  await db.batch([db.prepare("DELETE FROM professor_requests"), db.prepare("DELETE FROM users")]);
});

const newUser = async () => {
  const res = await findOrCreateUser(db, { email: "ann@icu.ac.jp", googleSub: "sub-1" });
  if (!("user" in res)) throw new Error("setup failed");
  return res.user;
};

describe("session cookie", () => {
  it("is HttpOnly, Secure, SameSite=Lax, bound to this host and lasts 7 days", async () => {
    const res = await call("/login/1/student", { method: "POST" });
    const header = res.headers.getSetCookie()[0] ?? "";
    expect(header).toMatch(/^__Host-session=/);
    for (const part of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", "Max-Age=604800"]) {
      expect(header).toContain(part);
    }
  });

  it("comes with a note for the page that holds the user id and nothing else", async () => {
    const res = await call("/login/7/student", { method: "POST" });
    const header = res.headers.getSetCookie()[1] ?? "";
    expect(header).toMatch(/^__Host-user=7;/);
    expect(header).toContain("Secure");
    expect(header).not.toContain("HttpOnly");
  });

  it("is read back on the next request", async () => {
    const cookie = cookieOf(await call("/login/7/professor", { method: "POST" }));
    const session = await (await call("/whoami", { headers: { cookie } })).json();
    expect(session).toMatchObject({ id: 7, role: "professor" });
  });

  it("is absent without a cookie", async () => {
    expect(await (await call("/whoami")).json()).toBeNull();
  });

  it("is rejected when tampered with", async () => {
    const cookie = cookieOf(await call("/login/7/student", { method: "POST" }));
    const forged = cookie.replace(/student/, "admin00");
    for (const bad of [forged, `${cookie}x`, cookie.slice(0, -4)]) {
      expect(await (await call("/whoami", { headers: { cookie: bad } })).json()).toBeNull();
    }
  });

  it("is rejected when signed with another secret", async () => {
    const cookie = cookieOf(
      await app.request(
        "/login/7/student",
        { method: "POST" },
        { ...env, SESSION_SECRET: "other-other-other-other-other-1" },
      ),
    );
    expect(await (await call("/whoami", { headers: { cookie } })).json()).toBeNull();
  });

  it("is rejected once expired", async () => {
    const cookie = cookieOf(await call("/login/7/student?now=1000", { method: "POST" }));
    expect(await (await call("/whoami", { headers: { cookie } })).json()).toBeNull();
  });
});

describe("renewal", () => {
  const DAY = 24 * 60 * 60;
  const now = () => Math.floor(Date.now() / 1000);
  const renewed = async (daysAgo: number) => {
    const user = await newUser();
    const login = `/login/${user.id}/student?key=${user.sessionKey}&now=${now() - daysAgo * DAY}`;
    return call("/write", withCookie(cookieOf(await call(login, { method: "POST" }))));
  };

  it("leaves a cookie from today alone", async () => {
    const res = await renewed(0);
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("extends an older one to 7 days from now", async () => {
    const res = await renewed(3);
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie()).toHaveLength(1);
    expect(res.headers.getSetCookie()[0]).toContain("Max-Age=604800");
    const again = await call("/whoami", { headers: { cookie: cookieOf(res) } });
    expect(((await again.json()) as { exp: number }).exp).toBeGreaterThan(now() + 6 * DAY);
  });

  it("never goes past 30 days after the sign-in", async () => {
    const user = await newUser();
    const start = now() - 26 * DAY;
    vi.useFakeTimers({ toFake: ["Date"], now: start * 1000 });
    try {
      const login = `/login/${user.id}/student?key=${user.sessionKey}`;
      let cookie = cookieOf(await call(login, { method: "POST" }));
      for (const day of [6, 12, 18, 24, 29]) {
        vi.setSystemTime((start + day * DAY) * 1000);
        const res = await call("/write", withCookie(cookie));
        expect(res.status, `day ${day}`).toBe(200);
        cookie = cookieOf(res) || cookie;
      }
      vi.setSystemTime((start + 30 * DAY + 1) * 1000);
      expect((await call("/write", withCookie(cookie))).status).toBe(401);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("requireUser (write routes)", () => {
  it("refuses a request with no session", async () => {
    expect((await call("/write", { method: "POST" })).status).toBe(401);
  });

  it("uses the role in the database, not the one in the cookie", async () => {
    const user = await newUser();
    const cookie = cookieOf(
      await call(`/login/${user.id}/admin?key=${user.sessionKey}`, { method: "POST" }),
    );
    const res = await call("/write", withCookie(cookie));
    expect(await res.json()).toEqual({ id: user.id, role: "student" });
  });

  it("puts a changed role in the cookie at the next signed-in request", async () => {
    const user = await newUser();
    const old = await call(`/login/${user.id}/student?key=${user.sessionKey}`, { method: "POST" });
    await db.prepare("UPDATE users SET role = 'professor' WHERE id = ?").bind(user.id).run();
    const res = await call("/write", withCookie(cookieOf(old)));
    const session = await call("/whoami", { headers: { cookie: cookieOf(res) } });
    expect(await session.json()).toMatchObject({ id: user.id, role: "professor" });
  });

  it("rejects an old cookie after its user was deleted and the id was reused", async () => {
    const user = await newUser();
    const cookie = cookieOf(
      await call(`/login/${user.id}/student?key=${user.sessionKey}`, { method: "POST" }),
    );
    await db.prepare("DELETE FROM users WHERE id = ?").bind(user.id).run();
    await db
      .prepare("INSERT INTO users (id, email, google_sub) VALUES (?, 'bob@icu.ac.jp', 'sub-2')")
      .bind(user.id)
      .run();
    const res = await call("/write", withCookie(cookie));
    expect(res.status).toBe(401);
  });

  it("refuses a session key that is not the account's, and an empty one", async () => {
    const user = await newUser();
    const other = await call(`/login/${user.id}/student?key=other`, { method: "POST" });
    expect((await call("/write", withCookie(cookieOf(other)))).status).toBe(401);
    // A row from before the column holds an empty key until the next sign-in.
    await db.prepare("UPDATE users SET session_key = '' WHERE id = ?").bind(user.id).run();
    const empty = await call(`/login/${user.id}/student?key=`, { method: "POST" });
    expect((await call("/write", withCookie(cookieOf(empty)))).status).toBe(401);
  });

  it("keeps the note about whose browser it is when a session has ended", async () => {
    const cookie = cookieOf(await call("/login/1/student", { method: "POST" }));
    const res = await call("/write", withCookie(cookie));
    expect(res.status).toBe(401);
    expect(res.headers.getSetCookie().join("\n")).not.toContain("__Host-user");
  });

  it("blocks a deleted user at once and clears the cookie", async () => {
    const user = await newUser();
    const cookie = cookieOf(
      await call(`/login/${user.id}/student?key=${user.sessionKey}`, { method: "POST" }),
    );
    await db.prepare("DELETE FROM users WHERE id = ?").bind(user.id).run();
    const res = await call("/write", withCookie(cookie));
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toMatch(/__Host-session=;.*Max-Age=0/);
  });
});
