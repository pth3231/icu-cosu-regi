import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bindings } from "../src/env";
import app from "../src/index";
import { fixtureAssets } from "./helpers/assets";
import { createTestDb } from "./helpers/db";

let db: D1Database;
let dispose: () => Promise<void>;
let env: Bindings;
type Account = { cookie: string; id: number };
let root: Account;
let ann: Account;
let pat: Account; // a professor

const ORIGIN = "http://localhost:8787";
const FORM = { term: "2026A", id: "30001", kind: "room", detail: "Now held in H-101" };
const NEW = "/reports/new?term=2026A&id=30001";
const QUEUE = "/admin/course-reports";
const nobody = { cookie: "", id: 0 };

const call = (path: string, init: RequestInit = {}) => app.request(`${ORIGIN}${path}`, init, env);
const get = async (path: string, who: Account) => {
  const res = await call(path, { headers: { cookie: who.cookie } });
  return { status: res.status, headers: res.headers, html: await res.text() };
};
const post = (path: string, body: string, who: Account, origin = ORIGIN) =>
  call(path, {
    method: "POST",
    headers: { cookie: who.cookie, origin, "content-type": "application/x-www-form-urlencoded" },
    body,
  });
const report = (fields: Record<string, string> = {}, who = ann, origin = ORIGIN) =>
  post("/reports", new URLSearchParams({ ...FORM, ...fields }).toString(), who, origin);
const decide = (id: number, decision: string, who = root) =>
  post(`${QUEUE}/${id}/${decision}`, "", who);
const rows = async () =>
  (await db.prepare("SELECT * FROM course_reports ORDER BY id").all()).results;
const firstId = async () => Number((await rows())[0]?.id);
const counted = () =>
  db.prepare("SELECT course_reports FROM write_quota WHERE user_id = ?").bind(ann.id).first();

async function signInAs(email: string, role = "student"): Promise<Account> {
  const res = await post("/dev/login", new URLSearchParams({ email, role }).toString(), nobody);
  const session = res.headers.getSetCookie().find((c) => c.startsWith("__Host-session="));
  const id = await db.prepare("SELECT id FROM users WHERE email = ?").bind(email).first("id");
  return { cookie: session?.split(";")[0] ?? "", id: Number(id) };
}

beforeAll(async () => {
  ({ db, dispose } = await createTestDb());
  env = {
    DB: db,
    ASSETS: fixtureAssets("tests/fixtures/catalog"),
    SESSION_SECRET: "test-secret-test-secret-test-secret",
    ENVIRONMENT: "dev",
  } as Bindings;
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-01T03:00:00Z") });
});
afterAll(async () => {
  vi.useRealTimers();
  await dispose();
});
beforeEach(async () => {
  await db.prepare("DELETE FROM users").run();
  root = await signInAs("root@icu.ac.jp", "admin");
  ann = await signInAs("ann@icu.ac.jp");
  pat = await signInAs("pat@icu.ac.jp", "professor");
});

describe("sending a report", () => {
  it("needs a signed-in student", async () => {
    expect((await get(NEW, nobody)).status).toBe(302);
    expect((await report({}, nobody)).status).toBe(401);
    expect((await get(NEW, pat)).status).toBe(403);
    expect((await report({}, pat)).status).toBe(403);
    expect((await report({}, ann, "https://evil.example")).status).toBe(403);
    expect(await rows()).toEqual([]);
  });

  it("shows a form for the course, not cached", async () => {
    const page = await get(NEW, ann);
    expect(page.status).toBe(200);
    expect(page.headers.get("cache-control")).toBe("private, no-store");
    expect(page.html).toContain("GEX001");
    expect(page.html).toContain("2026A");
    expect(page.html).toContain('<input type="hidden" name="id" value="30001"/>');
  });

  it("stores the course, the term and what changed, then says it waits", async () => {
    const res = await report();
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(NEW);
    expect(await rows()).toMatchObject([
      {
        user_id: ann.id,
        term: "2026A",
        course_id: "30001",
        course_code: "GEX001",
        kind: "room",
        detail: "Now held in H-101",
        status: "open",
      },
    ]);
    const page = await get(NEW, ann);
    expect(page.html).toContain("waiting for the admin");
    expect(page.html).not.toContain('action="/reports"');
  });

  it("refuses a course or a term that is not listed", async () => {
    for (const fields of [{ id: "99999" }, { term: "2020A" }] as Record<string, string>[]) {
      expect((await report(fields)).status).toBe(404);
      expect(
        (await get(`/reports/new?${new URLSearchParams({ ...FORM, ...fields })}`, ann)).status,
      ).toBe(404);
    }
    expect(await rows()).toEqual([]);
  });

  it("refuses fields that are missing, extra or not valid", async () => {
    const bad: Record<string, string>[] = [
      { term: "2026" },
      { id: "" },
      { id: "1".repeat(33) },
      { kind: "" },
      { kind: "gossip" },
      { extra: "x" },
    ];
    for (const fields of bad) expect((await report(fields)).status).toBe(400);
    expect((await post("/reports", "term=2026A&id=30001&kind=room", ann)).status).toBe(400);
    expect((await get("/reports/new?term=2026A", ann)).status).toBe(400);
    expect(await rows()).toEqual([]);
  });

  it("gives the text back when it is empty, too long or holds control characters", async () => {
    for (const detail of ["  ", "x".repeat(501), "bad\u0007bell", "turned \u202E around"]) {
      const res = await report({ detail });
      expect(res.status).toBe(400);
      expect(await res.text()).toContain("<textarea");
    }
    expect(await rows()).toEqual([]);
  });

  it("gives the text back after a sign-out", async () => {
    const res = await report({ detail: "Kept text" }, nobody);
    expect(res.status).toBe(401);
    expect(await res.text()).toContain("Kept text</textarea>");
  });

  it("gives the text back when the course is not listed or the list cannot be read", async () => {
    const gone = await report({ id: "99999", detail: "Kept text" });
    expect(gone.status).toBe(404);
    expect(await gone.text()).toContain("Kept text</textarea>");

    const { ASSETS } = env;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    env.ASSETS = { fetch: async () => new Response("broken") } as unknown as Fetcher;
    const broken = await report({ detail: "Kept text" });
    env.ASSETS = ASSETS;
    expect(broken.status).toBe(503);
    expect(await broken.text()).toContain("Kept text</textarea>");
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
    expect(await rows()).toEqual([]);
  });

  it("escapes what was typed", async () => {
    await report({ detail: "<script>alert(1)</script>" });
    const { html } = await get(QUEUE, root);
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;alert(1)");
  });

  it("takes one open report per course, also when two arrive at once", async () => {
    const both = await Promise.all([report(), report()]);
    expect(both.map((res) => res.status).sort()).toEqual([303, 409]);
    expect(await rows()).toHaveLength(1);
    expect(await counted()).toEqual({ course_reports: 1 });
    expect(await (await report({ detail: "Kept text" })).text()).toContain("Kept text</textarea>");
    // Someone else's report does not count, and the admin can send one too.
    expect((await get(NEW, root)).html).toContain('action="/reports"');
    expect((await report({}, root)).status).toBe(303);
    // Once decided, the same course can be reported again.
    await decide(await firstId(), "reject");
    expect((await get(NEW, ann)).html).toContain('action="/reports"');
    expect((await report()).status).toBe(303);
  });

  it("takes five reports a day, and the next day more", async () => {
    for (let i = 1; i <= 5; i++) expect((await report({ id: `3000${i}` })).status).toBe(303);
    const sixth = await report({ id: "30006" });
    expect(sixth.status).toBe(429);
    expect(await sixth.text()).toContain("daily limit");
    expect(await rows()).toHaveLength(5);
    vi.setSystemTime(new Date("2026-10-01T03:00:00Z").getTime() + 86_400_000);
    await db.prepare("UPDATE write_quota SET day = date('now', '-1 day')").run();
    expect((await report({ id: "30006" })).status).toBe(303);
    vi.setSystemTime(new Date("2026-10-01T03:00:00Z"));
  });

  it("goes with the account", async () => {
    await report();
    const res = await post("/account/delete", `user=${ann.id}&confirm=yes`, ann);
    expect(res.status).toBe(303);
    expect(await rows()).toEqual([]);
  });
});

describe("reviewing reports", () => {
  it("is for the admin only", async () => {
    await report();
    const id = await firstId();
    for (const who of [ann, pat]) {
      expect((await get(QUEUE, who)).status).toBe(403);
      expect((await decide(id, "accept", who)).status).toBe(403);
    }
    expect((await get(QUEUE, nobody)).status).toBe(302);
    expect((await decide(id, "accept", nobody)).status).toBe(401);
    expect(await rows()).toMatchObject([{ status: "open" }]);
  });

  it("lists open reports, oldest first, without saying who sent them", async () => {
    expect((await get(QUEUE, root)).html).toContain("Nothing to review");
    await report({ detail: "first one" });
    await report({ id: "30002", detail: "second one" });
    const page = await get(QUEUE, root);
    expect(page.headers.get("cache-control")).toBe("private, no-store");
    for (const text of ["GEX001", "GEX002", "2026A", "Room", "first one", "second one"])
      expect(page.html).toContain(text);
    expect(page.html.indexOf("first one")).toBeLessThan(page.html.indexOf("second one"));
    expect(page.html).not.toContain("ann@icu.ac.jp");
    expect(page.html).not.toContain(String(ann.id));
  });

  it("accepts or rejects each one, once", async () => {
    await report();
    await report({ id: "30002" });
    const [first, second] = (await rows()).map((r) => Number(r.id));
    const accepted = await decide(first as number, "accept");
    expect(accepted.status).toBe(303);
    expect(accepted.headers.get("location")).toBe(`${QUEUE}?done=accepted`);
    expect((await decide(second as number, "reject")).status).toBe(303);
    expect(await rows()).toMatchObject([{ status: "accepted" }, { status: "rejected" }]);
    expect((await rows()).every((r) => r.decided_at)).toBe(true);
    expect((await decide(first as number, "reject")).status).toBe(404);
    expect((await decide(1234567, "accept")).status).toBe(404);
    expect((await get(QUEUE, root)).html).toContain("Nothing to review");
  });

  it("tells the admin to run the catalog update job after accepting", async () => {
    expect((await get(`${QUEUE}?done=accepted`, root)).html).toContain("catalog update job");
    expect((await get(`${QUEUE}?done=nonsense`, root)).html).not.toContain('role="status"');
  });

  it("is linked from the admin's requests page", async () => {
    expect((await get("/admin/requests", root)).html).toContain(`href="${QUEUE}"`);
  });
});
