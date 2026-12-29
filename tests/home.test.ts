// What the home page shows a guest and a signed-in student (#180).
import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { type SessionEnv, startSession } from "../src/auth/session";
import type { Bindings } from "../src/env";
import app from "../src/index";

const env = { SESSION_SECRET: "test-secret-test-secret-test-secret" } as Bindings;

/** A signed-in cookie. The home page reads the cookie only, so no database is needed. */
const mint = new Hono<SessionEnv>().get("/", async (c) => {
  await startSession(c, { id: 1, sessionKey: "key-1", role: "student" });
  return c.text("ok");
});
const studentCookie = async () => {
  const set = (await mint.request("/", {}, env)).headers.getSetCookie();
  return (set.find((c) => c.startsWith("__Host-session=")) ?? "").split(";")[0] ?? "";
};

const home = async (cookie = "") => (await app.request("/", { headers: { cookie } }, env)).text();
const main = (html: string) => /<main[\s\S]*<\/main>/.exec(html)?.[0] ?? "";
const primary = (html: string) =>
  [...main(html).matchAll(/<a ([^>]*btn-primary[^>]*)>([^<]*)<\/a>/g)].map(
    ([, attrs, label]) => `${/href="([^"]*)"/.exec(attrs ?? "")?.[1]} ${label}`,
  );

describe("home page", () => {
  it("shows a guest the timetable and lets them try it without signing in", async () => {
    const html = await home();
    expect(html).toContain("<title>An example week in the timetable</title>");
    expect(primary(html)).toEqual(["/timetable Try the timetable"]);
    expect(main(html)).toContain('href="/auth/login"');
  });

  it("gives a signed-in student one main action, to the timetable", async () => {
    const html = await home(await studentCookie());
    expect(html).toContain("Your timetable");
    expect(primary(html)).toEqual(["/timetable Open the timetable"]);
  });

  it("opens the ratings from a signed-in student's home page, not a guest's (#209)", async () => {
    expect(main(await home(await studentCookie()))).toContain('href="/ratings"');
    expect(await home()).not.toContain('href="/ratings');
  });

  it("says when the course list was last updated, from the published list", async () => {
    const index = JSON.parse(readFileSync("public/catalog/index.json", "utf8")) as {
      terms: { updated: string }[];
    };
    const latest =
      index.terms
        .map((t) => t.updated)
        .sort()
        .at(-1) ?? "";
    const day = new Date(latest).toLocaleDateString("en-GB", {
      dateStyle: "long",
      timeZone: "UTC",
    });
    for (const cookie of ["", await studentCookie()]) {
      const html = await home(cookie);
      expect(html).toContain(`<time datetime="${latest}">${day}</time>`);
    }
  });

  it("promises only what is live", async () => {
    expect(await home()).not.toMatch(/rating/i);
    for (const cookie of ["", await studentCookie()]) {
      expect(await home(cookie)).not.toMatch(/soon|on the way|graduation|check your credits/i);
    }
  });

  it("loads nothing but its stylesheet", async () => {
    for (const cookie of ["", await studentCookie()]) {
      expect(await home(cookie)).not.toMatch(/<script|<img|<iframe| src=/);
    }
  });
});
