import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { promoteIfAdmin } from "../src/db/users";
import type { Bindings } from "../src/env";
import app from "../src/index";
import { noAssets } from "./helpers/assets";
import { createTestDb, noLimit } from "./helpers/db";
import { devSignIn } from "./helpers/sign-in";

let db: D1Database;
let dispose: () => Promise<void>;
let env: Bindings;

const ORIGIN = "http://localhost:8787";
const formInit = (cookie: string, fields: Record<string, string> = {}) => ({
  method: "POST",
  headers: { cookie, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(fields).toString(),
});
const call = (path: string, init: RequestInit = {}) => app.request(`${ORIGIN}${path}`, init, env);

const signInAs = async (email: string, role: string) => (await devSignIn(env, email, role)).cookie;
const idOf = async (email: string) =>
  (await db.prepare("SELECT id FROM users WHERE email = ?").bind(email).first<{ id: number }>())
    ?.id;
const roleOf = async (email: string) =>
  (await db.prepare("SELECT role FROM users WHERE email = ?").bind(email).first<{ role: string }>())
    ?.role;
const requestRow = async (email: string) =>
  db
    .prepare(
      "SELECT r.status, r.decided_at FROM professor_requests r JOIN users u ON u.id = r.user_id WHERE u.email = ?",
    )
    .bind(email)
    .first<{ status: string; decided_at: string | null }>();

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
    ENVIRONMENT: "dev",
  };
});
afterAll(() => dispose());
beforeEach(async () => {
  await db.batch([db.prepare("DELETE FROM professor_requests"), db.prepare("DELETE FROM users")]);
});

async function pendingRequest(email = "prof@icu.ac.jp", note = "my page") {
  const cookie = await signInAs(email, "student");
  await call("/professor/request", formInit(cookie, { user: String(await idOf(email)), note }));
  return idOf(email);
}

describe("promoteIfAdmin", () => {
  const make = async () => {
    await db.prepare("INSERT INTO users (email, google_sub) VALUES ('ann@icu.ac.jp', 's1')").run();
    return {
      id: (await idOf("ann@icu.ac.jp")) ?? 0,
      email: "ann@icu.ac.jp",
      googleSub: "s1",
      sessionKey: "",
      role: "student" as const,
    };
  };

  it("makes the ADMIN_EMAIL account admin, ignoring case", async () => {
    const user = await promoteIfAdmin(db, await make(), " ANN@icu.ac.jp ");
    expect(user.role).toBe("admin");
    expect(await roleOf("ann@icu.ac.jp")).toBe("admin");
  });

  it("does nothing for other emails or an empty ADMIN_EMAIL", async () => {
    const user = await make();
    expect((await promoteIfAdmin(db, user, "bob@icu.ac.jp")).role).toBe("student");
    expect((await promoteIfAdmin(db, user, "")).role).toBe("student");
    expect(await roleOf("ann@icu.ac.jp")).toBe("student");
  });
});

describe("admin pages", () => {
  it("sends a signed-out visitor to sign in and refuses a signed-out post", async () => {
    expect((await call("/admin/requests")).status).toBe(302);
    expect((await call("/admin/requests/1/approve", formInit(""))).status).toBe(401);
  });

  it("refuses students and professors", async () => {
    const id = await pendingRequest();
    for (const role of ["student", "professor"]) {
      const cookie = await signInAs(`${role}-x@icu.ac.jp`, role);
      expect((await call("/admin/requests", { headers: { cookie } })).status).toBe(403);
      expect((await call(`/admin/requests/${id}/approve`, formInit(cookie))).status).toBe(403);
    }
    expect((await requestRow("prof@icu.ac.jp"))?.status).toBe("pending");
  });

  it("gives a refused student or professor a page with a way back (#263)", async () => {
    for (const role of ["student", "professor"]) {
      const cookie = await signInAs(`${role}-y@icu.ac.jp`, role);
      for (const path of ["/admin/requests", "/admin/times"]) {
        const res = await call(path, { headers: { cookie } });
        expect(res.status).toBe(403);
        expect(res.headers.get("content-type")).toContain("text/html");
        expect(await res.text()).toMatch(
          /<h1[^>]*>Admins only<\/h1>.*<a href="\/timetable"[^>]*>Back to the timetable<\/a>/s,
        );
      }
    }
  });

  it("names the account on each Approve and Reject button (#263)", async () => {
    await pendingRequest("prof@icu.ac.jp");
    const admin = await signInAs("admin@icu.ac.jp", "admin");
    const html = await (await call("/admin/requests", { headers: { cookie: admin } })).text();
    expect(html).toContain('aria-label="Approve prof@icu.ac.jp"');
    expect(html).toContain('aria-label="Reject prof@icu.ac.jp"');
  });

  it("lists pending requests with the email and note", async () => {
    await pendingRequest("prof@icu.ac.jp", "my page");
    const admin = await signInAs("admin@icu.ac.jp", "admin");
    const html = await (await call("/admin/requests", { headers: { cookie: admin } })).text();
    expect(html).toContain("prof@icu.ac.jp");
    expect(html).toContain("my page");
    expect(html).toContain("/approve");
    expect(html).toContain("/reject");
  });

  it("approving makes the user a professor and records when", async () => {
    const id = await pendingRequest();
    const admin = await signInAs("admin@icu.ac.jp", "admin");
    const res = await call(`/admin/requests/${id}/approve`, formInit(admin));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/admin/requests");
    expect(await roleOf("prof@icu.ac.jp")).toBe("professor");
    const row = await requestRow("prof@icu.ac.jp");
    expect(row?.status).toBe("approved");
    expect(row?.decided_at).toBeTruthy();
  });

  it("applies on the next write: the approved user can no longer ask", async () => {
    const id = await pendingRequest();
    const oldCookie = await signInAs("prof@icu.ac.jp", "student");
    const admin = await signInAs("admin@icu.ac.jp", "admin");
    await call(`/admin/requests/${id}/approve`, formInit(admin));
    // The old cookie still says student, but the write route reads the database.
    expect(
      (await call("/professor/request", formInit(oldCookie, { user: String(id) }))).status,
    ).toBe(403);
  });

  it("rejecting keeps the role and records the decision", async () => {
    const id = await pendingRequest();
    const admin = await signInAs("admin@icu.ac.jp", "admin");
    expect((await call(`/admin/requests/${id}/reject`, formInit(admin))).status).toBe(303);
    expect(await roleOf("prof@icu.ac.jp")).toBe("student");
    const row = await requestRow("prof@icu.ac.jp");
    expect(row?.status).toBe("rejected");
    expect(row?.decided_at).toBeTruthy();
  });

  it("cannot decide the same request twice, or one that does not exist", async () => {
    const id = await pendingRequest();
    const admin = await signInAs("admin@icu.ac.jp", "admin");
    await call(`/admin/requests/${id}/reject`, formInit(admin));
    expect((await call(`/admin/requests/${id}/approve`, formInit(admin))).status).toBe(404);
    expect(await roleOf("prof@icu.ac.jp")).toBe("student");
    const gone = await call("/admin/requests/9999/approve", formInit(admin));
    expect(gone.status).toBe(404);
    expect(await gone.text()).toMatch(/<main.*<a href="\/admin\/requests"/s);
  });

  it("approving an old request of the admin leaves them admin", async () => {
    const id = await pendingRequest("admin@icu.ac.jp");
    const admin = await signInAs("admin@icu.ac.jp", "admin");
    await call(`/admin/requests/${id}/approve`, formInit(admin));
    expect(await roleOf("admin@icu.ac.jp")).toBe("admin");
  });
});
