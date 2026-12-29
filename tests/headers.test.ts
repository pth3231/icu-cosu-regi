import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Bindings } from "../src/env";
import app from "../src/index";
import { noAssets } from "./helpers/assets";
import { createTestDb, noLimit } from "./helpers/db";

const ORIGIN = "http://localhost:8787";
let env: Bindings;
let dispose: () => Promise<void>;
let admin: string;

const post = (path: string, cookie: string, origin = ORIGIN, fields = {}) =>
  app.request(
    `${ORIGIN}${path}`,
    {
      method: "POST",
      headers: { origin, cookie, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
    },
    env,
  );
const get = (path: string, cookie = "", bindings = env) =>
  app.request(`${ORIGIN}${path}`, { headers: { cookie } }, bindings);

beforeAll(async () => {
  const t = await createTestDb();
  dispose = t.dispose;
  env = {
    SESSION_SECRET: "test-secret-test-secret-test-secret",
    WRITES: noLimit,
    DB: t.db,
    ASSETS: noAssets,
    ENVIRONMENT: "dev",
  } as Bindings;
  const res = await post("/dev/login", "", ORIGIN, { email: "admin@icu.ac.jp", role: "admin" });
  admin = res.headers.getSetCookie()[0]?.split(";")[0] ?? "";
});
afterAll(() => dispose());

/** The headers public/_headers gives to the static files of one pattern. */
const staticHeaders = (wanted: string) => {
  const blocks = readFileSync("public/_headers", "utf8")
    .trimEnd()
    .split(/\n(?=\/)/);
  const [, ...lines] = blocks.map((b) => b.split("\n")).find(([p]) => p === wanted) ?? [];
  return lines
    .filter((line) => !line.startsWith("#"))
    .map((line) => {
      const [, name = "", value = ""] = /^ {2}([\w-]+): (.+)$/.exec(line) ?? [];
      return [name.toLowerCase(), value] as const;
    });
};

describe("security headers", () => {
  it("allows only this site's own scripts, styles and data", async () => {
    const res = await get("/");
    expect(res.headers.get("content-security-policy")?.split("; ")).toEqual([
      "default-src 'none'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data:",
      "connect-src 'self'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
      "form-action 'self' https://accounts.google.com",
      "require-trusted-types-for 'script'",
    ]);
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("strict-transport-security")).toMatch(/^max-age=\d{8}/);
    expect(res.headers.get("permissions-policy")).toContain("camera=()");
  });

  // "no-referrer" would also blank the Origin header on our own forms, which the server checks.
  it("tells other sites nothing about the page a student came from", async () => {
    expect((await get("/")).headers.get("referrer-policy")).toBe("same-origin");
  });

  // Its address holds sign-in values, and its links would pass that address on.
  it("keeps the address of the sign-in answer page to itself, also on errors", async () => {
    const broken = { ...env, SESSION_SECRET: undefined } as unknown as Bindings;
    const path = "/auth/callback?code=abc&state=x";
    const responses = [await get(path), await get(path, admin), await get(path, admin, broken)];
    expect(responses.map((r) => r.status)).toEqual([400, 400, 500]);
    for (const res of responses)
      expect(res.headers.get("referrer-policy"), String(res.status)).toBe("no-referrer");
  });

  it("sends the same headers from the Worker, on pages, refusals and errors, and with static files", async () => {
    const broken = { ...env, DB: undefined } as unknown as Bindings;
    const responses = [
      await get("/"),
      await get("/api/me"),
      await get("/account"),
      await get("/account", admin),
      await get("/api/plans"),
      await get("/auth/login"),
      await get("/health"),
      await get("/nope"),
      await get("/account", admin, broken),
      await post("/auth/logout", admin, "https://other.example"),
    ];
    expect(responses.map((r) => r.status)).toEqual([
      200, 200, 302, 200, 401, 302, 200, 404, 500, 403,
    ]);
    const expected = staticHeaders("/*");
    expect(expected.length).toBeGreaterThan(8);
    for (const res of responses)
      for (const [name, value] of expected)
        expect(res.headers.get(name), `${res.status} ${name}`).toBe(value);
  });
});

describe("caching of personal data", () => {
  it("never lets a personal page or an API answer be stored", async () => {
    const broken = { ...env, DB: undefined } as unknown as Bindings;
    const responses = [
      await get("/account"),
      await get("/account", admin),
      await get("/account", admin, broken),
      await get("/admin/requests", admin),
      await get("/admin/times", admin),
      await get("/admin/professors", admin),
      await get("/admin/moderation", admin),
      await get("/professor", admin),
      await get("/records", admin),
      await get("/api/me"),
      await get("/api/me", admin),
      await get("/api/me", admin, broken),
      await get("/api/plans"),
      await get("/api/plans", admin),
      await get("/api/nope", admin),
    ];
    for (const res of responses)
      expect(res.headers.get("cache-control"), String(res.status)).toBe("private, no-store");
  });

  it("leaves public pages alone", async () => {
    for (const path of ["/", "/privacy"])
      expect((await get(path)).headers.get("cache-control"), path).toBeNull();
  });

  it("never lets a page drawn for a signed-in visitor be stored", async () => {
    for (const path of ["/", "/privacy", "/nope"])
      expect((await get(path, admin)).headers.get("cache-control"), path).toBe("private, no-store");
  });

  // Emptying the whole cache makes signing out slow; the no-store above keeps pages out of it.
  it("does not empty the browser cache when a session ends", async () => {
    for (const path of ["/auth/logout", "/auth/switch"])
      expect((await post(path, admin)).headers.get("clear-site-data"), path).toBeNull();
  });
});

describe("caching of static files", () => {
  it("keeps built files for good, because their name changes with their content", () => {
    expect(staticHeaders("/assets/*")).toEqual([
      ["cache-control", "public, max-age=31536000, immutable"],
    ]);
  });

  // The list of terms (index.json) is left out: a new term must show at once.
  it("shows a course list from the browser's copy for a day while a newer one is fetched", () => {
    expect(staticHeaders("/catalog/2*")).toEqual([
      ["cache-control", "public, max-age=0, stale-while-revalidate=86400"],
    ]);
  });
});

describe("logs", () => {
  // The host's entry for each request holds its headers, and with them the IP address.
  it("leave out query strings and request entries, in production and in previews", () => {
    const config = readFileSync("wrangler.jsonc", "utf8");
    const blocks = config.match(/"observability"/g);
    expect(blocks).toHaveLength(2);
    expect(config.match(/"redact_query_string": true/g)).toHaveLength(2);
    expect(config.match(/"invocation_logs": false/g)).toHaveLength(2);
  });
});
