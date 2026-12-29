import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Bindings } from "../src/env";
import app from "../src/index";
import { noAssets } from "./helpers/assets";
import { createTestDb } from "./helpers/db";
import { devSignIn } from "./helpers/sign-in";

const env = { SESSION_SECRET: "test-secret-test-secret-test-secret" } as Bindings;
const ORIGIN = "http://localhost:8787";
let signedIn: Bindings;
let dispose: () => Promise<void>;

beforeAll(async () => {
  const t = await createTestDb();
  dispose = t.dispose;
  signedIn = { ...env, DB: t.db, ASSETS: noAssets, ENVIRONMENT: "dev" };
});
afterAll(() => dispose());

const cookieFor = async (role: string) =>
  (await devSignIn(signedIn, `${role}@icu.ac.jp`, role)).cookie;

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
    for (const path of ["/", "/privacy"]) {
      expect(await recordsLinks(path), path).toEqual([[], []]);
    }
  });

  it.each(["student", "professor", "admin"])(
    "is in the header and tab bar for the role %s",
    async (role) => {
      const cookie = await cookieFor(role);
      const link = { label: "Records", current: false };
      for (const path of ["/", "/account"]) {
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

describe("no footer", () => {
  const page = async (path: string, cookie = "") =>
    (await app.request(`${ORIGIN}${path}`, { headers: { cookie } }, signedIn)).text();

  it("is on no page, signed in or not", async () => {
    for (const path of ["/", "/privacy", "/nope"]) {
      expect(await page(path), path).not.toContain("<footer");
    }
    const cookie = await cookieFor("student");
    for (const path of ["/", "/account", "/records", "/professor", "/privacy"]) {
      expect(await page(path, cookie), path).not.toContain("<footer");
    }
  });

  it("leaves the app name and the privacy link on the profile page", async () => {
    const html = await page("/account", await cookieFor("student"));
    const main = /<main[^>]*>(.*?)<\/main>/s.exec(html)?.[1];
    expect(main).toContain("ICU Course Registration");
    expect(main).toContain('href="/privacy"');
  });

  it.each([
    ["student", "/professor"],
    ["admin", "/admin/requests"],
  ])("marks the role link of the %s as the current page", async (role, path) => {
    const html = await page(path, await cookieFor(role));
    const link = new RegExp(`<a href="${path}"[^>]*aria-current="page"`, "g");
    expect(html.match(link)).toHaveLength(2);
  });

  it("marks the profile as the current page in the header and tab bar", async () => {
    const html = await page("/account", await cookieFor("student"));
    expect(html.match(/<a href="\/account"[^>]*aria-current="page"/g)).toHaveLength(2);
  });
});
