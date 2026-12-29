import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
/** Sends the form as that user's own page does: it names the account. */
const ask = (cookie: string, fields: Record<string, string> = {}) => {
  const user = String(/"id":(\d+)/.exec(decodeURIComponent(cookie))?.[1]);
  return call("/professor/request", formInit(cookie, { user, ...fields }));
};
const requests = async () =>
  (
    await db
      .prepare("SELECT status, note, decided_at FROM professor_requests")
      .all<{ status: string; note: string | null; decided_at: string | null }>()
  ).results;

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

describe("professor role request", () => {
  it("sends a signed-out visitor to sign in", async () => {
    const res = await call("/professor");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/auth/login");
  });

  it("refuses a post with no session", async () => {
    expect((await call("/professor/request", formInit(""))).status).toBe(401);
  });

  it("keeps the typed note when the session ended on another device", async () => {
    const cookie = await signInAs("ann@icu.ac.jp", "student");
    await call("/auth/logout", formInit(await signInAs("ann@icu.ac.jp", "student")));
    const res = await ask(cookie, { note: "Faculty <page>" });
    expect(res.status).toBe(401);
    const html = await res.text();
    expect(html).toContain("Faculty &lt;page&gt;</textarea>");
    expect(html).toMatch(/name="user" value="\d+"/);
    expect(html).toMatch(/<a href="\/auth\/login" target="_blank"/);
    expect(await requests()).toEqual([]);
    const long = await call("/professor/request", formInit("", { note: "x".repeat(9000) }));
    expect(long.status).toBe(413);
  });

  it("lets a student ask, with an optional note, and shows the status", async () => {
    const cookie = await signInAs("ann@icu.ac.jp", "student");
    const res = await ask(cookie, { note: "  Faculty page: x  " });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/professor");
    expect(await requests()).toEqual([
      { status: "pending", note: "Faculty page: x", decided_at: null },
    ]);
    const html = await (await call("/professor", { headers: { cookie } })).text();
    expect(html).toContain("pending");
  });

  it("counts a line break as one character, as the form field does", async () => {
    const note = `${"a".repeat(495)}\r\n\r\nend`; // 502 sent, 500 as typed
    await ask(await signInAs("ann@icu.ac.jp", "student"), { note });
    expect((await requests())[0]?.note).toBe(note.replaceAll("\r\n", "\n"));
  });

  it("works without a note and cuts a long note to 500 characters", async () => {
    const cookie = await signInAs("ann@icu.ac.jp", "student");
    await ask(cookie, { note: "x".repeat(900) });
    expect((await requests())[0]?.note).toHaveLength(500);
    await db.prepare("DELETE FROM professor_requests").run();
    await ask(cookie);
    expect((await requests())[0]?.note).toBeNull();
  });

  it("allows only one pending request per user", async () => {
    const cookie = await signInAs("ann@icu.ac.jp", "student");
    await ask(cookie, { note: "first" });
    const again = await ask(cookie, { note: "second" });
    expect(again.status).toBe(409);
    expect(await requests()).toEqual([{ status: "pending", note: "first", decided_at: null }]);
  });

  it("refuses a form that was opened by another account, or that names none", async () => {
    const ann = await signInAs("ann@icu.ac.jp", "student");
    const html = await (await call("/professor", { headers: { cookie: ann } })).text();
    const user = /name="user" value="(\d+)"/.exec(html)?.[1] ?? "";
    const bob = await signInAs("bob@icu.ac.jp", "student");
    const forms: Record<string, string>[] = [{ user, note: "Ann" }, { note: "Ann" }];
    for (const fields of forms)
      expect((await call("/professor/request", formInit(bob, fields))).status).toBe(403);
    expect(await requests()).toEqual([]);
  });

  it("only students may ask", async () => {
    for (const role of ["professor", "admin"]) {
      const cookie = await signInAs(`${role}@icu.ac.jp`, role);
      expect((await ask(cookie)).status).toBe(403);
    }
    expect(await requests()).toEqual([]);
  });

  it("makes a rejected user wait 24 hours, then lets them ask again", async () => {
    const cookie = await signInAs("ann@icu.ac.jp", "student");
    await ask(cookie);
    await db
      .prepare("UPDATE professor_requests SET status = 'rejected', decided_at = datetime('now')")
      .run();
    const page = async () => (await call("/professor", { headers: { cookie } })).text();
    expect(await page()).toContain("You can ask again a day after");
    expect(await page()).not.toContain('action="/professor/request"');
    const early = await ask(cookie); // from a page opened before the decision
    expect(early.status).toBe(429);
    expect(await early.text()).toContain('<a href="/professor"');
    await db
      .prepare("UPDATE professor_requests SET decided_at = datetime('now', '-25 hours')")
      .run();
    expect(await page()).toContain('action="/professor/request"');
    expect((await ask(cookie, { note: "again" })).status).toBe(303);
    expect(await requests()).toEqual([{ status: "pending", note: "again", decided_at: null }]);
  });
});
