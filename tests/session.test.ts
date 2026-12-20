import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
      googleSub: c.req.query("sub") ?? "sub-1",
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
  it("is HttpOnly, Secure, SameSite=Lax, site-wide and lasts about 30 days", async () => {
    const header =
      (await call("/login/1/student", { method: "POST" })).headers.get("set-cookie") ?? "";
    expect(header).toMatch(/^session=/);
    for (const part of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", "Max-Age=2592000"]) {
      expect(header).toContain(part);
    }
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

describe("requireUser (write routes)", () => {
  it("refuses a request with no session", async () => {
    expect((await call("/write", { method: "POST" })).status).toBe(401);
  });

  it("uses the role in the database, not the one in the cookie", async () => {
    const user = await newUser();
    const cookie = cookieOf(await call(`/login/${user.id}/admin`, { method: "POST" }));
    const res = await call("/write", withCookie(cookie));
    expect(await res.json()).toEqual({ id: user.id, role: "student" });
  });

  it("rejects an old cookie after its user was deleted and the id was reused", async () => {
    const user = await newUser();
    const cookie = cookieOf(await call(`/login/${user.id}/student`, { method: "POST" }));
    await db.prepare("DELETE FROM users WHERE id = ?").bind(user.id).run();
    await db
      .prepare("INSERT INTO users (id, email, google_sub) VALUES (?, 'bob@icu.ac.jp', 'sub-2')")
      .bind(user.id)
      .run();
    const res = await call("/write", withCookie(cookie));
    expect(res.status).toBe(401);
  });

  it("blocks a deleted user at once and clears the cookie", async () => {
    const user = await newUser();
    const cookie = cookieOf(await call(`/login/${user.id}/student`, { method: "POST" }));
    await db.prepare("DELETE FROM users WHERE id = ?").bind(user.id).run();
    const res = await call("/write", withCookie(cookie));
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toMatch(/session=;|Max-Age=0/);
  });
});
