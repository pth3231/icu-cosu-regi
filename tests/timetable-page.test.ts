import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Bindings } from "../src/env";
import app from "../src/index";
import { noAssets } from "./helpers/assets";
import { createTestDb } from "./helpers/db";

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
    (res.headers.getSetCookie().find((c) => c.startsWith("session=")) ?? "").split(";")[0] ?? ""
  );
}

describe("GET /timetable", () => {
  it("works without signing in and says plans stay on this device", async () => {
    const res = await call("/timetable");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain('id="timetable"');
    expect(html).toContain('data-signed-in="false"');
    expect(html).toContain("/timetable.js");
    expect(html).toMatch(/Sign in to keep this plan on all your devices/);
  });

  it("is the same page for a student, a professor and an admin", async () => {
    for (const role of ["student", "professor", "admin"]) {
      const res = await call("/timetable", { headers: { cookie: await cookieFor(role) } });
      expect(res.status, role).toBe(200);
      const html = await res.text();
      expect(html, role).toContain('data-signed-in="true"');
      expect(html, role).not.toMatch(/Sign in to keep this plan/);
    }
  });

  it("is in the main navigation for everyone, signed in or not", async () => {
    const guest = await (await call("/")).text();
    expect(guest).toContain('href="/timetable"');
    for (const role of ["student", "professor", "admin"]) {
      const html = await (await call("/", { headers: { cookie: await cookieFor(role) } })).text();
      expect(html, role).toContain('href="/timetable"');
    }
  });

  it("marks its own link as the current page", async () => {
    expect(await (await call("/timetable")).text()).toContain('aria-current="page"');
  });
});
