import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { resetTimes, saveTimes } from "../src/db/period-times";
import { savePlan } from "../src/db/plans";
import type { Bindings } from "../src/env";
import app from "../src/index";
import { OFFICIAL, type Times, timesFrom } from "../src/timetable/schedule";
import { jstDate } from "../src/timetable/terms";
import { timetablePage } from "../src/views/timetable";
import { noAssets } from "./helpers/assets";
import { createTestDb, noLimit } from "./helpers/db";

const ORIGIN = "http://localhost:8787";
let env: Bindings;
let dispose: () => Promise<void>;

beforeAll(async () => {
  const t = await createTestDb();
  dispose = t.dispose;
  env = {
    DB: t.db,
    ASSETS: noAssets,
    SESSION_SECRET: "test-secret-test-secret-test-secret",
    WRITES: noLimit,
    ENVIRONMENT: "dev",
  } as Bindings;
});
afterAll(() => dispose());

const call = (path: string, init: RequestInit = {}) => app.request(`${ORIGIN}${path}`, init, env);
async function cookieFor(role: string) {
  const res = await call("/dev/login", {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ email: `${role}@icu.ac.jp`, role }).toString(),
  });
  return (
    (res.headers.getSetCookie().find((c) => c.startsWith("__Host-session=")) ?? "").split(";")[0] ??
    ""
  );
}

describe("the timetable page", () => {
  const html = String(timetablePage());

  it("is a static file: the Worker does not serve it", async () => {
    expect((await call("/timetable")).status).toBe(404);
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain('id="timetable"');
    expect(html).toMatch(/<script type="module" src="\/assets\/timetable-[A-Z0-9]{8}\.js">/);
  });

  it("names the script of the major filter, which it loads only when there are majors (#127)", () => {
    expect(html).toMatch(/ data-majors="\/assets\/majors-[A-Z0-9]{8}\.js"/);
  });

  // A region that appears together with its text is often not read out.
  it("holds the server warning in a region that is never hidden (#263)", () => {
    expect(html).toMatch(
      /<div class="tt-away" role="status"><p id="tt-away" class="tt-notice" hidden/,
    );
  });

  it("asks for the list of terms before its script has loaded", () => {
    expect(html).toContain(
      '<link rel="preload" href="/catalog/index.json" as="fetch" crossorigin="anonymous"',
    );
  });

  // Its script points it at the course that is open (e2e/ratings.e2e.ts).
  it("has a ratings link in the course details (#209)", () => {
    const dialog = /<dialog id="tt-detail".*?<\/dialog>/s.exec(html)?.[0] ?? "";
    expect(dialog).toMatch(
      /<a id="tt-detail-ratings" href="\/ratings"[^>]*>Ratings of this course</,
    );
  });

  it("has a link to report a change in the course details (#171)", () => {
    const dialog = /<dialog id="tt-detail".*?<\/dialog>/s.exec(html)?.[0] ?? "";
    expect(dialog).toMatch(/<a id="tt-detail-report" href="\/reports\/new"[^>]*>Report a change</);
  });

  it("says nothing about its visitor", () => {
    expect(html).not.toMatch(/data-(user|signed-in|today|times)/);
  });

  it("marks its own link as the current page", () => {
    expect(html).toContain('aria-current="page"');
  });

  const linksFor = (visitor: string) => {
    const own = new RegExp(`<template id="nav-${visitor}">(.*?)</template>`, "s").exec(html)?.[1];
    return (own?.match(/<nav [^>]*aria-label="Main".*?<\/nav>/gs) ?? []).map((nav) =>
      [...nav.matchAll(/(?:href|action)="([^"]*)"/g)].map((m) => m[1]),
    );
  };

  it.each([
    ["guest", ["/timetable", "/auth/login?from=timetable"], ["/", "/timetable"]],
    [
      "student",
      ["/", "/timetable", "/records", "/professor", "/account"],
      ["/", "/timetable", "/records"],
    ],
    ["professor", ["/", "/timetable", "/records", "/account"], ["/", "/timetable", "/records"]],
    [
      "admin",
      ["/", "/timetable", "/records", "/admin/requests", "/account"],
      ["/", "/timetable", "/records"],
    ],
  ])("holds the header and tab bar of a %s", (visitor, header, tabs) => {
    const [top, bottom] = linksFor(visitor);
    const leave = visitor === "guest" ? [] : ["/auth/switch", "/auth/logout"];
    expect(top).toEqual([...header, ...leave]);
    expect(bottom?.slice(0, tabs.length)).toEqual(tabs);
    expect(bottom?.at(-1)).toBe(visitor === "guest" ? "/auth/login?from=timetable" : "/account");
  });

  it("is in the main navigation for everyone, signed in or not", async () => {
    const guest = await (await call("/")).text();
    expect(guest).toContain('href="/timetable"');
    for (const role of ["student", "professor", "admin"]) {
      const html = await (await call("/", { headers: { cookie: await cookieFor(role) } })).text();
      expect(html, role).toContain('href="/timetable"');
    }
  });
});

describe("GET /api/me", () => {
  const ask = async (cookie = "") => {
    const res = await call("/api/me", { headers: { cookie } });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    return res.json() as Promise<{
      user: { id: number; role: string } | null;
      plans: { name: string }[];
      times: Parameters<typeof timesFrom>[0];
    }>;
  };

  it("tells a guest that nobody is signed in", async () => {
    expect(await ask()).toEqual({
      user: null,
      plans: [],
      times: [],
      today: jstDate(Date.now()),
    });
  });

  it("gives each account its own id, role and plans, and no more", async () => {
    for (const role of ["student", "professor", "admin"]) {
      const cookie = await cookieFor(role);
      const { user } = await ask(cookie);
      expect(user, role).toEqual({ id: expect.any(Number), role });
      await savePlan(env.DB, user?.id ?? 0, "2026A", 1, `Plan of ${role}`, [], null);
      expect((await ask(cookie)).plans.map((p) => p.name)).toEqual([`Plan of ${role}`]);
    }
    expect((await ask()).plans).toEqual([]);
  });

  it("answers as for a guest once the session was ended on another device", async () => {
    const cookie = await cookieFor("student");
    await call("/auth/logout", { method: "POST", headers: { origin: ORIGIN, cookie } });
    expect(await ask(cookie)).toMatchObject({ user: null, plans: [] });
  });

  it("carries the official times, then the ones an admin saved", async () => {
    const times = async () => timesFrom((await ask()).times);
    expect(await times()).toEqual(OFFICIAL);
    const late: Times = { ...OFFICIAL, normal: { ...OFFICIAL.normal, 8: [1190, 1265] } };
    await saveTimes(env.DB, late);
    expect(await times()).toEqual(late);
    await resetTimes(env.DB);
  });

  // The page then uses this browser's copy. Guessed times would look like the real ones.
  it("is an error when the times cannot be read, with the cause in the log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await env.DB.prepare("ALTER TABLE period_times RENAME TO away").run();
    try {
      expect((await call("/api/me")).status).toBe(500);
      expect(log.mock.calls.flat().join("\n")).toContain("no such table: period_times");
    } finally {
      await env.DB.prepare("ALTER TABLE away RENAME TO period_times").run();
      log.mockRestore();
    }
  });
});
