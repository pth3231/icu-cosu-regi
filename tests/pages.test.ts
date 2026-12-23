import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Bindings } from "../src/env";
import app from "../src/index";
import { noAssets } from "./helpers/assets";
import { createTestDb } from "./helpers/db";

const env = { SESSION_SECRET: "test-secret-test-secret-test-secret" } as Bindings;

describe("page basics", () => {
  it("starts every page with a doctype so browsers avoid quirks mode", async () => {
    for (const path of ["/", "/privacy", "/nope"]) {
      expect((await app.request(path, {}, env)).status).toBeGreaterThan(0);
      const html = await (await app.request(path, {}, env)).text();
      expect(html.startsWith("<!DOCTYPE html>"), path).toBe(true);
      expect(html).toContain('name="description"');
    }
  });

  it("answers an unknown page with a styled 404", async () => {
    const res = await app.request("/nope", {}, env);
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("Page not found");
  });
});

describe("Records in the main navigation", () => {
  const ORIGIN = "http://localhost:8787";
  let signedIn: Bindings;
  let dispose: () => Promise<void>;

  beforeAll(async () => {
    const t = await createTestDb();
    dispose = t.dispose;
    signedIn = { ...env, DB: t.db, ASSETS: noAssets, ENVIRONMENT: "dev" };
  });
  afterAll(() => dispose());

  async function cookieFor(role: string) {
    const res = await app.request(
      `${ORIGIN}/dev/login`,
      {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ email: `${role}@icu.ac.jp`, role }).toString(),
      },
      signedIn,
    );
    return (
      (res.headers.getSetCookie().find((c) => c.startsWith("__Host-session=")) ?? "").split(
        ";",
      )[0] ?? ""
    );
  }

  /** The Records links of the header, then of the tab bar: the label, and whether it is current. */
  async function recordsLinks(path: string, cookie = "") {
    const res = await app.request(`${ORIGIN}${path}`, { headers: { cookie } }, signedIn);
    expect(res.status, path).toBe(200);
    const navs = (await res.text()).match(/<nav [^>]*aria-label="Main".*?<\/nav>/gs) ?? [];
    return navs.map((nav) =>
      [...nav.matchAll(/<a ([^>]*href="\/records"[^>]*)>(.*?)<\/a>/gs)].map(([, attrs, inner]) => ({
        label: inner?.replace(/<svg.*?<\/svg>|<[^>]*>/gs, "").trim(),
        current: attrs?.includes('aria-current="page"'),
      })),
    );
  }

  it("is not there for a guest", async () => {
    for (const path of ["/", "/timetable", "/privacy"]) {
      expect(await recordsLinks(path), path).toEqual([[], []]);
    }
  });

  it.each(["student", "professor", "admin"])(
    "is in the header and tab bar for the role %s",
    async (role) => {
      const cookie = await cookieFor(role);
      const link = { label: "Records", current: false };
      for (const path of ["/", "/timetable", "/account"]) {
        expect(await recordsLinks(path, cookie), path).toEqual([[link], [link]]);
      }
    },
  );

  it("is marked as the current page on the records pages", async () => {
    const cookie = await cookieFor("student");
    const link = { label: "Records", current: true };
    for (const path of ["/records", "/records/2020S"]) {
      expect(await recordsLinks(path, cookie), path).toEqual([[link], [link]]);
    }
  });
});
