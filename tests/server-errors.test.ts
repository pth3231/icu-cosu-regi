import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Bindings } from "../src/env";
import app from "../src/index";
import { fixtureAssets } from "./helpers/assets";
import { createTestDb, noLimit } from "./helpers/db";

const ORIGIN = "http://localhost:8787";
let env: Bindings;
let dispose: () => Promise<void>;
let cookie = "";

beforeAll(async () => {
  const t = await createTestDb();
  dispose = t.dispose;
  env = {
    DB: t.db,
    ASSETS: fixtureAssets("tests/fixtures/catalog"),
    SESSION_SECRET: "test-secret-test-secret-test-secret",
    WRITES: noLimit,
    ENVIRONMENT: "dev",
  } as Bindings;
  const res = await app.request(
    `${ORIGIN}/dev/login`,
    {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ email: "err@icu.ac.jp", role: "student" }).toString(),
    },
    env,
  );
  cookie =
    (res.headers.getSetCookie().find((c) => c.startsWith("__Host-session=")) ?? "").split(";")[0] ??
    "";
});
afterAll(() => dispose());

const call = (path: string, init: RequestInit = {}) =>
  app.request(
    `${ORIGIN}${path}`,
    { ...init, headers: { cookie, origin: ORIGIN, ...init.headers } },
    env,
  );

describe("a missing ASSETS binding", () => {
  it("is named in the log and answers server_error", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await app.request(
      `${ORIGIN}/api/plans/2026A/1`,
      {
        method: "PUT",
        headers: { cookie, origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ name: "", courseIds: [] }),
      },
      { ...env, ASSETS: undefined } as unknown as Bindings,
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "server_error" });
    expect(log.mock.calls.map((c) => c.join(" ")).join("\n")).toContain(
      "ASSETS binding is missing",
    );
  });
});

describe("a database failure behind an API call", () => {
  // The database is now behind on migrations: the plans table is gone.
  beforeAll(async () => {
    await env.DB.prepare("DROP TABLE plans").run();
  });

  it("answers JSON server_error with 500, not a bare text body", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call("/api/plans");
    expect(res.status).toBe(500);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ error: "server_error" });
  });

  it("logs one clear line with the cause and the route", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await call("/api/plans");
    const line = log.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(line).toContain("GET /api/plans");
    expect(line).toContain("no such table: plans");
  });

  it("does the same for a save", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call("/api/plans/2026A/1", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "", courseIds: [] }),
    });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "server_error" });
  });

  it("still shows pages as a page, not JSON", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await env.DB.batch([env.DB.prepare("DROP TABLE professor_requests")]);
    const res = await call("/professor");
    expect(res.status).toBe(500);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain("Something went wrong");
  });
});
