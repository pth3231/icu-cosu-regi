import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteRules, listRules, saveRules } from "../src/db/grad-rules";
import { saveTerm } from "../src/db/records";
import type { Bindings } from "../src/env";
import app from "../src/index";
import type { Entry } from "../src/records/rules";
import { noAssets } from "./helpers/assets";
import { createTestDb } from "./helpers/db";

const ORIGIN = "http://localhost:8787";
let db: D1Database;
let dispose: () => Promise<void>;
let env: Bindings;

const call = (path: string, init: RequestInit = {}) => app.request(`${ORIGIN}${path}`, init, env);
const open = (cookie: string, path = "/graduation") => call(path, { headers: { cookie } });

async function signInAs(name: string) {
  const email = `${name}@icu.ac.jp`;
  const res = await call("/dev/login", {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ email, role: "student" }).toString(),
  });
  const cookie =
    (res.headers.getSetCookie().find((c) => c.startsWith("__Host-session=")) ?? "").split(";")[0] ??
    "";
  const id = await db.prepare("SELECT id FROM users WHERE email = ?").bind(email).first("id");
  return { cookie, id: Number(id) };
}

const entry = (over: Partial<Entry>): Entry => ({
  code: "GEX001",
  title: "Sample course",
  credits: 3,
  creditsCounted: true,
  result: "passed",
  ...over,
});

const block = (html: string) =>
  /<script type="application\/json" id="grad-data">(.*?)<\/script>/s.exec(html)?.[1] ?? "";

beforeAll(async () => {
  ({ db, dispose } = await createTestDb());
  env = {
    DB: db,
    ASSETS: noAssets,
    SESSION_SECRET: "test-secret-test-secret-test-secret",
    ENVIRONMENT: "dev",
  } as Bindings;
});
afterAll(() => dispose());
beforeEach(async () => {
  await db.prepare("DELETE FROM users").run();
});

describe("GET /graduation", () => {
  it("sends a signed-out visitor, or a deleted account, to sign in", async () => {
    const { cookie } = await signInAs("ann");
    await db.prepare("DELETE FROM users").run();
    for (const res of [await call("/graduation"), await open(cookie)]) {
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe("/auth/login");
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
  });

  it("holds the passed courses of the signed-in student and nobody else's", async () => {
    const ann = await signInAs("ann");
    const ben = await signInAs("ben");
    await saveTerm(
      db,
      ann.id,
      "2025S",
      [
        entry({ code: "BIO101", title: "Ann passed", credits: 1 / 3, creditsCounted: false }),
        entry({ code: "BIO102", title: "Ann failed", result: "not_passed" as Entry["result"] }),
      ],
      "",
    );
    await saveTerm(db, ben.id, "2025S", [entry({ code: "CHM101", title: "Ben passed" })], "");

    const res = await open(ann.cookie, `/graduation?user=${ben.id}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const html = await res.text();
    expect(html).toContain(`data-user="${ann.id}"`);
    expect(JSON.parse(block(html)).passed).toEqual([
      { code: "BIO101", title: "Ann passed", term: "2025S", credits: 1 / 3, counted: false },
    ]);
    for (const secret of ["Ann failed", "BIO102", "Ben passed", "CHM101"]) {
      expect(html).not.toContain(secret);
    }
  });

  it("keeps a title with a closing script tag as text", async () => {
    const ann = await signInAs("ann");
    const title = "</script><script>alert(1)</script><!--";
    await saveTerm(db, ann.id, "2025S", [entry({ title })], "");
    const html = await (await open(ann.cookie)).text();
    expect(html).not.toContain("<script>alert");
    expect(block(html)).not.toContain("<");
    expect(JSON.parse(block(html)).passed[0].title).toBe(title);
  });

  it("carries every year's rules, and opens without any", async () => {
    const ann = await signInAs("ann");
    const rows = await listRules(db);
    const rules = async () => JSON.parse(block(await (await open(ann.cookie)).text())).rules;
    expect(rows.map((r) => r.entryYear)).toEqual([2025, 2026]);
    expect(await rules()).toEqual(rows);
    for (const r of rows) await deleteRules(db, r.entryYear);
    try {
      expect(await rules()).toEqual([]);
    } finally {
      for (const r of rows) await saveRules(db, r.entryYear, r.body, r.sourceUrl);
    }
  });

  it("says before anything else that it is not official, and links the source", async () => {
    const ann = await signInAs("ann");
    const main = /<main.*<\/main>/s.exec(await (await open(ann.cookie)).text())?.[0] ?? "";
    expect(main).toMatch(
      /<\/h1><p[^>]*>Not an official check\. Confirm with ICU before you rely on it\./,
    );
    expect(main).toContain('href="https://www.icu.ac.jp/en/academics/undergraduate/requirements/"');
    expect(main).toContain("<noscript>");
  });

  it("shows the error page, never cached and without courses, when the rules cannot be read", async () => {
    const ann = await signInAs("ann");
    await saveTerm(db, ann.id, "2025S", [entry({ title: "Private title" })], "");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await db.prepare("ALTER TABLE grad_rules RENAME TO away").run();
    try {
      const res = await open(ann.cookie);
      expect(res.status).toBe(500);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(await res.text()).toContain("Something went wrong");
      expect(log.mock.calls.flat().join("\n")).not.toContain("Private title");
    } finally {
      await db.prepare("ALTER TABLE away RENAME TO grad_rules").run();
      log.mockRestore();
    }
  });

  it("is linked from Home and Records, and no longer marked as coming", async () => {
    const { cookie } = await signInAs("ann");
    const home = await (await open(cookie, "/")).text();
    expect(home).toContain('href="/graduation"');
    expect(home).not.toContain("Credits and requirements by major.");
    expect(await (await open(cookie, "/records")).text()).toContain('href="/graduation"');
    expect(await (await call("/")).text()).not.toContain('href="/graduation"');
  });
});
