import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Bindings } from "../src/env";
import app from "../src/index";
import { noAssets } from "./helpers/assets";
import { createTestDb, noLimit } from "./helpers/db";

let db: D1Database;
let dispose: () => Promise<void>;
let base: Bindings;

const ORIGIN = "http://localhost:8787";
const post = (path: string, fields: Record<string, string>, env: Bindings) =>
  app.request(
    `${ORIGIN}${path}`,
    {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
    },
    env,
  );
const dev = (): Bindings => ({ ...base, ENVIRONMENT: "dev" });
const users = async () =>
  (await db.prepare("SELECT email, role FROM users").all<{ email: string; role: string }>())
    .results;

beforeAll(async () => {
  ({ db, dispose } = await createTestDb());
  base = {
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

describe("dev-only fake login", () => {
  it.each([undefined, "", "production", "preview", "DEV", "dev "])(
    "does not exist when ENVIRONMENT is %j",
    async (value) => {
      const env = { ...base, ENVIRONMENT: value };
      expect((await app.request(`${ORIGIN}/dev/login`, {}, env)).status).toBe(404);
      const res = await post("/dev/login", { email: "ann@icu.ac.jp", role: "admin" }, env);
      expect(res.status).toBe(404);
      expect(res.headers.getSetCookie()).toEqual([]);
      expect(await users()).toEqual([]);
    },
  );

  it("is never switched on in wrangler.jsonc", () => {
    expect(readFileSync("wrangler.jsonc", "utf8")).not.toContain("ENVIRONMENT");
  });

  it("shows a form in dev", async () => {
    const html = await (await app.request(`${ORIGIN}/dev/login`, {}, dev())).text();
    expect(html).toContain('action="/dev/login"');
  });

  it("signs in as the chosen user and role", async () => {
    const res = await post("/dev/login", { email: "Ann@icu.ac.jp", role: "professor" }, dev());
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/");
    expect(res.headers.getSetCookie().join("\n")).toMatch(/^__Host-session=/);
    expect(await users()).toEqual([{ email: "ann@icu.ac.jp", role: "professor" }]);
  });

  it("reuses the same user and can change its role", async () => {
    await post("/dev/login", { email: "ann@icu.ac.jp", role: "student" }, dev());
    await post("/dev/login", { email: "ann@icu.ac.jp", role: "admin" }, dev());
    expect(await users()).toEqual([{ email: "ann@icu.ac.jp", role: "admin" }]);
  });

  it("rejects a bad email or role", async () => {
    expect((await post("/dev/login", { email: "nope", role: "student" }, dev())).status).toBe(400);
    expect((await post("/dev/login", { email: "ann@icu.ac.jp", role: "root" }, dev())).status).toBe(
      400,
    );
    expect(await users()).toEqual([]);
  });
});
