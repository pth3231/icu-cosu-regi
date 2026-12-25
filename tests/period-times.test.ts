import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readTimeRows, resetTimes, saveTimes } from "../src/db/period-times";
import type { Bindings } from "../src/env";
import app from "../src/index";
import { OFFICIAL, type Times, timeRows, timesFrom } from "../src/timetable/schedule";
import { noAssets } from "./helpers/assets";
import { createTestDb, noLimit } from "./helpers/db";

let db: D1Database;
let dispose: () => Promise<void>;
let env: Bindings;

const ORIGIN = "http://localhost:8787";
const FORM = "application/x-www-form-urlencoded";
const call = (path: string, init: RequestInit = {}) => app.request(`${ORIGIN}${path}`, init, env);
const post = (path: string, cookie: string, body: string, headers: Record<string, string> = {}) =>
  call(path, {
    method: "POST",
    headers: { cookie, origin: ORIGIN, "content-type": FORM, ...headers },
    body,
  });

async function signInAs(role: string) {
  const body = new URLSearchParams({ email: `${role}@icu.ac.jp`, role }).toString();
  const res = await post("/dev/login", "", body);
  return (
    (res.headers.getSetCookie().find((c) => c.startsWith("__Host-session=")) ?? "").split(";")[0] ??
    ""
  );
}

const hhmm = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
/** The 22 fields of the form, official times unless changed. */
const fields = (over: Record<string, string> = {}) => ({
  ...Object.fromEntries(
    timeRows(OFFICIAL).flatMap((r) => {
      const key = `${r.super ? "s" : "n"}${r.period}`;
      return [
        [`${key}_start`, hhmm(r.start)],
        [`${key}_end`, hhmm(r.end)],
      ];
    }),
  ),
  ...over,
});
const encode = (over: Record<string, string> = {}) => new URLSearchParams(fields(over)).toString();

const moved: Times = { ...OFFICIAL, normal: { ...OFFICIAL.normal, 3: [700, 775] } };
const movedForm = () => encode({ n3_start: "11:40", n3_end: "12:55" });
const stored = async () => timesFrom(await readTimeRows(db));
const count = async () => (await readTimeRows(db)).length;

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
  await db.batch([db.prepare("DELETE FROM period_times"), db.prepare("DELETE FROM users")]);
});

describe("period_times table", () => {
  const insert = (...row: number[]) =>
    db
      .prepare(
        "INSERT INTO period_times (is_super, period, start_min, end_min) VALUES (?, ?, ?, ?)",
      )
      .bind(...row)
      .run();

  it.each([
    ["an end before the start", [0, 1, 600, 500]],
    ["an end equal to the start", [0, 1, 600, 600]],
    ["super 6", [1, 6, 600, 700]],
    ["period 9", [0, 9, 600, 700]],
    ["a time past midnight", [0, 8, 1400, 1440]],
    ["a time before midnight", [0, 1, -1, 60]],
  ])("rejects %s", async (_, row) => {
    await expect(insert(...row)).rejects.toThrow(/CHECK constraint failed/);
    expect(await count()).toBe(0);
  });

  it("rejects the same period twice", async () => {
    await insert(0, 1, 500, 600);
    await expect(insert(0, 1, 510, 610)).rejects.toThrow(/UNIQUE constraint failed/);
  });
});

describe("saveTimes and resetTimes", () => {
  it("stores 11 rows, replaces them on the next save, and reset removes them all", async () => {
    expect(await readTimeRows(db)).toEqual([]);
    await saveTimes(db, moved);
    expect(await count()).toBe(11);
    expect(await stored()).toEqual(moved);
    await saveTimes(db, OFFICIAL);
    expect(await count()).toBe(11);
    expect(await stored()).toEqual(OFFICIAL);
    await resetTimes(db);
    expect(await count()).toBe(0);
  });

  it("keeps the old rows when one new row is refused", async () => {
    await saveTimes(db, moved);
    const bad: Times = { ...OFFICIAL, super: { ...OFFICIAL.super, 7: [1200, 1100] } };
    await expect(saveTimes(db, bad)).rejects.toThrow(/CHECK constraint failed/);
    expect(await stored()).toEqual(moved);
  });
});

describe("who may use /admin/times", () => {
  it("sends a signed-out visitor to sign in and refuses signed-out posts", async () => {
    await saveTimes(db, moved);
    const page = await call("/admin/times");
    expect(page.status).toBe(302);
    expect(page.headers.get("location")).toBe("/auth/login");
    expect((await post("/admin/times", "", encode())).status).toBe(401);
    expect((await post("/admin/times/reset", "", "confirm=yes")).status).toBe(401);
    expect(await stored()).toEqual(moved);
  });

  it("keeps the typed times when the session ended on another device", async () => {
    const cookie = await signInAs("admin");
    await post("/auth/logout", await signInAs("admin"), "");
    const res = await post("/admin/times", cookie, movedForm());
    expect(res.status).toBe(401);
    const html = await res.text();
    expect(html).toContain('name="n3_start" value="11:40"');
    expect(html).toMatch(/<a href="\/auth\/login" target="_blank"/);
    expect(html).not.toContain("times are in use"); // nothing about the site is told to a visitor
    expect(await count()).toBe(0);
    expect((await post("/admin/times", "", "junk=1")).status).toBe(401);
    expect((await post("/admin/times", "", "x".repeat(2049))).status).toBe(413);
  });

  it.each(["student", "professor"])("refuses a %s", async (role) => {
    await saveTimes(db, moved);
    const cookie = await signInAs(role);
    expect((await call("/admin/times", { headers: { cookie } })).status).toBe(403);
    expect((await post("/admin/times", cookie, encode())).status).toBe(403);
    expect((await post("/admin/times/reset", cookie, "confirm=yes")).status).toBe(403);
    expect(await stored()).toEqual(moved);
  });

  it("refuses an admin who was demoted after signing in", async () => {
    const cookie = await signInAs("admin");
    await db.prepare("UPDATE users SET role = 'student'").run();
    expect((await call("/admin/times", { headers: { cookie } })).status).toBe(403);
    expect((await post("/admin/times", cookie, movedForm())).status).toBe(403);
    expect(await count()).toBe(0);
  });

  it("refuses a post from another site, even with an admin's cookie", async () => {
    await saveTimes(db, moved);
    const cookie = await signInAs("admin");
    const foreign = { origin: "https://evil.example" };
    expect((await post("/admin/times", cookie, encode(), foreign)).status).toBe(403);
    expect((await post("/admin/times/reset", cookie, "confirm=yes", foreign)).status).toBe(403);
    // A type the cross-site check does not cover is not a form, so it is refused too.
    const json = { ...foreign, "content-type": "application/json" };
    expect((await post("/admin/times", cookie, encode(), json)).status).toBe(400);
    expect((await post("/admin/times/reset", cookie, "confirm=yes", json)).status).toBe(400);
    expect(await stored()).toEqual(moved);
  });
});

describe("GET /admin/times", () => {
  const open = async (query = "") => {
    const res = await call(`/admin/times${query}`, {
      headers: { cookie: await signInAs("admin") },
    });
    expect(res.status).toBe(200);
    return res.text();
  };

  it("shows the official times in 22 fields when nothing is saved", async () => {
    const html = await open();
    expect(html).toContain("The official times are in use.");
    expect(html.match(/type="time"/g)).toHaveLength(22);
    expect(html).toMatch(/name="n1_start"[^>]*value="08:45"/);
    expect(html).toMatch(/name="s7_end"[^>]*value="20:10"/);
    expect(html).toContain('href="/admin/requests"');
    expect(html).not.toContain('role="status"');
  });

  it("shows saved times, with the official time as a hint", async () => {
    await saveTimes(db, moved);
    const html = await open();
    expect(html).toContain("Edited times are in use.");
    expect(html).toMatch(/name="n3_start"[^>]*value="11:40"/);
    expect(html).toContain("Official: 11:35 to 12:50");
  });

  it("confirms a save or a reset and ignores any other value", async () => {
    expect(await open("?done=saved")).toMatch(/role="status"[^>]*>Times saved\./);
    expect(await open("?done=reset")).toMatch(/role="status"[^>]*>The official times are back\./);
    const other = await open("?done=%3Cb%3Ehello");
    expect(other).not.toContain('role="status"');
    expect(other).not.toContain("hello");
  });

  it("is linked from the requests page", async () => {
    const res = await call("/admin/requests", { headers: { cookie: await signInAs("admin") } });
    expect(await res.text()).toContain('href="/admin/times"');
  });
});

describe("POST /admin/times", () => {
  it("saves and goes back to the page", async () => {
    const res = await post("/admin/times", await signInAs("admin"), movedForm());
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/admin/times?done=saved");
    expect(await stored()).toEqual(moved);
    expect(await count()).toBe(11);
  });

  it("refuses a missing, unknown or repeated field", async () => {
    const cookie = await signInAs("admin");
    const { n8_end: _, ...missing } = fields() as Record<string, string>;
    const bodies = [
      "",
      new URLSearchParams(missing).toString(),
      `${encode()}&s6_start=16:50`,
      `${encode()}&n1_start=08:45`,
      `${new URLSearchParams(missing)}&n1_start=08:45`,
    ];
    for (const body of bodies) {
      expect((await post("/admin/times", cookie, body)).status, body).toBe(400);
    }
    expect(await count()).toBe(0);
  });

  it("takes 2048 characters and refuses more", async () => {
    const cookie = await signInAs("admin");
    const pad = (n: number) => `${encode()}&x=`.padEnd(n, "1");
    expect((await post("/admin/times", cookie, pad(2048))).status).toBe(400); // the unknown field
    expect((await post("/admin/times", cookie, pad(2049))).status).toBe(413);
    expect(await count()).toBe(0);
  });

  it("shows the form again with the typed values and tied errors, and stores nothing", async () => {
    await saveTimes(db, moved);
    const res = await post(
      "/admin/times",
      await signInAs("admin"),
      encode({ n2_start: '9:5"><b>', n4_start: "13:10", s5_end: "15:30" }),
    );
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('role="alert"');
    for (const id of ["n2", "n4", "s5"]) {
      expect(html).toContain(`href="#${id}"`);
      expect(html).toMatch(new RegExp(`<fieldset id="${id}"`));
      expect(html).toContain(`id="${id}_error"`);
      expect(html).toMatch(
        new RegExp(`name="${id}_start"[^>]*aria-describedby="${id}_hint ${id}_error"`),
      );
    }
    expect(html).not.toContain('href="#n1"');
    expect(html).toContain('value="9:5&quot;&gt;&lt;b&gt;"');
    expect(html).toMatch(/name="n4_start"[^>]*value="13:10"/);
    expect(html).toContain("Edited times are in use.");
    expect(await stored()).toEqual(moved);
  });
});

describe("POST /admin/times/reset", () => {
  it("removes every row and goes back to the page", async () => {
    const cookie = await signInAs("admin");
    await post("/admin/times", cookie, movedForm());
    expect(await count()).toBe(11);
    const res = await post("/admin/times/reset", cookie, "confirm=yes");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/admin/times?done=reset");
    expect(await count()).toBe(0);
  });

  it("needs confirm=yes and nothing else", async () => {
    await saveTimes(db, moved);
    const cookie = await signInAs("admin");
    for (const body of ["", "confirm=no", "confirm=yes&confirm=yes", "confirm=yes&x=1"]) {
      expect((await post("/admin/times/reset", cookie, body)).status, body).toBe(400);
    }
    const long = "confirm=yes&x=".padEnd(65, "1");
    expect((await post("/admin/times/reset", cookie, long)).status).toBe(413);
    expect(await stored()).toEqual(moved);
  });
});

// Last: it drops the table.
describe("a database that cannot be read or written", () => {
  it("answers 500 on every route, with no fallback and no email in the log", async () => {
    const cookie = await signInAs("admin");
    await db.prepare("DROP TABLE period_times").run();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const page = await call("/admin/times", { headers: { cookie } });
    expect(page.status).toBe(500);
    expect(await page.text()).toContain("Something went wrong");
    expect((await post("/admin/times", cookie, encode())).status).toBe(500);
    expect((await post("/admin/times/reset", cookie, "confirm=yes")).status).toBe(500);
    const lines = log.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(lines).toContain("GET /admin/times failed");
    expect(lines).not.toContain("@");
    log.mockRestore();
  });
});
