import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addReply } from "../src/db/posts";
import type { Bindings } from "../src/env";
import app from "../src/index";
import { fixtureAssets } from "./helpers/assets";
import { createTestDb } from "./helpers/db";

let db: D1Database;
let dispose: () => Promise<void>;
let env: Bindings;
type Account = { cookie: string; id: number };
let root: Account;
let ann: Account;
let pat: Account;
let kim: Account;

const ORIGIN = "http://localhost:8787";
const TERM = "2026A";
const NAME = "SAMPLE, Aiko";
const OTHER = "SAMPLE, Ben";
const TEXT = "Thank you, I will look at it.";
const PAGE = `/ratings/pairing?${new URLSearchParams({ code: "GEX001", name: "SAMPLE, Emi" })}`;

const call = (path: string, init: RequestInit = {}) => app.request(`${ORIGIN}${path}`, init, env);
const get = (path: string, { cookie }: Account) => call(path, { headers: { cookie } });
const post = (
  path: string,
  fields: Record<string, string> | string,
  cookie: string,
  origin = ORIGIN,
) =>
  call(path, {
    method: "POST",
    headers: { cookie, origin, "content-type": "application/x-www-form-urlencoded" },
    body: typeof fields === "string" ? fields : new URLSearchParams(fields).toString(),
  });
const link = (who: Account, name: string, by = root, term = TERM) =>
  post(`/admin/professors/${who.id}/name`, { name, term }, by.cookie);
const reply = (who: Account, over: Record<string, string> = {}, cookie = who.cookie) =>
  post("/ratings/posts/1/reply", { user: String(who.id), body: TEXT, ...over }, cookie);
const page = async (who = ann) => {
  const res = await get(PAGE, who);
  expect(res.status).toBe(200);
  return res.text();
};
const admins = async () => (await get("/admin/professors", root)).text();

async function signInAs(email: string, role = "student"): Promise<Account> {
  const res = await post("/dev/login", { email, role }, "");
  const cookie =
    (res.headers.getSetCookie().find((c) => c.startsWith("__Host-session=")) ?? "").split(";")[0] ??
    "";
  const id = Number(
    await db.prepare("SELECT id FROM users WHERE email = ?").bind(email).first("id"),
  );
  return { cookie, id };
}

const links = async () =>
  (await db.prepare("SELECT * FROM professor_names ORDER BY user_id").all()).results;
/** The name on each reply, by text: ids are random. */
const shown = async () => {
  const { results } = await db
    .prepare("SELECT body, shown_name FROM posts WHERE depth = 1")
    .all<{ body: string; shown_name: string | null }>();
  return Object.fromEntries(results.map((r) => [r.body, r.shown_name]));
};

beforeAll(async () => {
  ({ db, dispose } = await createTestDb());
  env = {
    DB: db,
    ASSETS: fixtureAssets("tests/fixtures/catalog"),
    SESSION_SECRET: "test-secret-test-secret-test-secret",
    ENVIRONMENT: "dev",
  } as Bindings;
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-01T03:00:00Z") }); // in TERM
});
afterAll(async () => {
  vi.useRealTimers();
  await dispose();
});
beforeEach(async () => {
  await db.batch(["posts", "users"].map((table) => db.prepare(`DELETE FROM ${table}`)));
  root = await signInAs("root@icu.ac.jp", "admin");
  ann = await signInAs("ann@icu.ac.jp");
  pat = await signInAs("pat@icu.ac.jp", "professor");
  kim = await signInAs("kim@icu.ac.jp", "professor");
  await db
    .prepare(
      `INSERT INTO posts (id, author_id, course_code, instructor, depth, body)
       VALUES (1, ?, 'GEX001', 'SAMPLE, Emi', 0, 'A comment')`,
    )
    .bind(ann.id)
    .run();
});

describe("the admin page", () => {
  it("lists the professors with their emails and names, and nobody else", async () => {
    await link(pat, NAME);
    const res = await get("/admin/professors", root);
    expect(res.status).toBe(200);
    const main = /<main.*<\/main>/s.exec(await res.text())?.[0] ?? "";
    expect(main).toContain("pat@icu.ac.jp");
    expect(main).toContain("kim@icu.ac.jp");
    expect(main).not.toContain("ann@icu.ac.jp");
    expect(main).not.toContain("root@icu.ac.jp");
    // Each name of the term once as a suggestion, and no placeholder for an unnamed instructor.
    expect(main.split(`<option value="${OTHER}">`)).toHaveLength(2);
    expect(main).not.toMatch(/<option value="(STAFF|TBA)">/);
  });

  it("is linked from the requests page", async () => {
    expect(await (await get("/admin/requests", root)).text()).toContain('href="/admin/professors"');
  });

  it("still opens when the course list of the term is missing", async () => {
    vi.setSystemTime(new Date("2031-10-01T03:00:00Z"));
    root = await signInAs("root@icu.ac.jp", "admin");
    const res = await get("/admin/professors", root);
    vi.setSystemTime(new Date("2026-10-01T03:00:00Z"));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("pat@icu.ac.jp");
  });
});

describe("linking a professor to a name", () => {
  it("is for the admin only", async () => {
    for (const who of [ann, pat]) {
      expect((await get("/admin/professors", who)).status).toBe(403);
      expect((await link(pat, NAME, who)).status).toBe(403);
    }
    const nobody = { cookie: "", id: 0 };
    expect((await get("/admin/professors", nobody)).status).toBe(302);
    expect((await link(pat, NAME, nobody)).status).toBe(401);
    const path = `/admin/professors/${pat.id}/name`;
    const evil = await post(path, { name: NAME, term: TERM }, root.cookie, "https://evil.example");
    expect(evil.status).toBe(403);
    expect(await links()).toEqual([]);
    await link(pat, NAME);
    expect((await link(pat, "", pat)).status).toBe(403);
    expect(await links()).toEqual([{ user_id: pat.id, instructor: NAME }]);
  });

  it("links, changes and unlinks", async () => {
    const res = await link(pat, NAME);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/admin/professors");
    expect(await links()).toEqual([{ user_id: pat.id, instructor: NAME }]);
    expect((await link(pat, OTHER)).status).toBe(303);
    expect(await links()).toEqual([{ user_id: pat.id, instructor: OTHER }]);
    for (let i = 0; i < 2; i++) expect((await link(pat, "")).status).toBe(303);
    expect(await links()).toEqual([]);
  });

  it("answers 409 to a second link to one name, also at the same moment", async () => {
    const both = await Promise.all([link(pat, NAME), link(kim, NAME)]);
    expect(both.map((r) => r.status).sort()).toEqual([303, 409]);
    expect(await links()).toHaveLength(1);
  });

  it("changes nothing when the new name is taken", async () => {
    await link(pat, NAME);
    await link(kim, OTHER);
    await reply(pat, { showName: "yes" });
    expect((await link(pat, OTHER)).status).toBe(409);
    expect(await links()).toHaveLength(2);
    expect(await shown()).toEqual({ [TEXT]: NAME });
  });

  it("refuses a name that the term does not list, and a form that is not ours", async () => {
    const path = `/admin/professors/${pat.id}/name`;
    for (const name of ["SAMPLE, Nobody", "sample, aiko", `${NAME} `, " ", "STAFF", "TBA"]) {
      expect((await link(pat, name)).status, name).toBe(400);
    }
    for (const term of ["", "2026X", "../2026A", "2031A"]) {
      expect((await link(pat, NAME, root, term)).status, term).toBe(400);
    }
    for (const body of [
      `name=${NAME}`,
      `term=${TERM}`,
      `name=&name=&term=${TERM}`,
      `name=${NAME}&term=${TERM}&x=1`,
    ]) {
      expect((await post(path, body, root.cookie)).status, body).toBe(400);
    }
    expect(await links()).toEqual([]);
  });

  it("refuses STAFF even when a term lists it", async () => {
    const assets = env.ASSETS;
    const file = await assets.fetch(new URL(`${ORIGIN}/catalog/${TERM}.json`));
    const catalog = (await file.json()) as { courses: { instructors: string[] }[] };
    for (const course of catalog.courses) course.instructors = ["STAFF"];
    env.ASSETS = { fetch: async () => Response.json(catalog) } as unknown as Fetcher;
    const res = await link(pat, "STAFF");
    const html = await admins();
    env.ASSETS = assets;
    expect(res.status).toBe(400);
    expect(html).not.toContain('value="STAFF"');
  });

  it("answers 503 when the course list cannot be read", async () => {
    const assets = env.ASSETS;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    env.ASSETS = { fetch: async () => Response.json({}) } as unknown as Fetcher;
    const res = await link(pat, NAME);
    env.ASSETS = assets;
    log.mockRestore();
    expect(res.status).toBe(503);
    expect(await links()).toEqual([]);
  });

  it("answers 404 for someone who is not a professor", async () => {
    for (const id of [ann.id, root.id, 999999]) {
      expect((await link({ cookie: "", id }, NAME)).status).toBe(404);
      expect(await links()).toEqual([]);
      expect((await link({ cookie: "", id }, "")).status).toBe(404);
    }
    expect(
      (await post("/admin/professors/x/name", { name: "", term: TERM }, root.cookie)).status,
    ).toBe(404);
    expect(await links()).toEqual([]);
  });
});

describe("a reply under a name", () => {
  it("is anonymous unless the professor chooses the name for that reply", async () => {
    await link(pat, NAME);
    const form = (await page(pat)).split("<form ").find((f) => f.includes("/reply"));
    expect(form).toMatch(/<input[^>]*name="showName"/);
    expect(form).not.toMatch(/<input[^>]*name="showName"[^>]*checked/);
    expect(form).toContain(NAME);
    expect((await reply(pat, { body: "first" })).status).toBe(303);
    expect(await shown()).toEqual({ first: null });
    expect(await page()).not.toContain(NAME);
    expect((await reply(pat, { body: "second", showName: "yes" })).status).toBe(303);
    expect((await reply(pat, { body: "third" })).status).toBe(303);
    expect(await shown()).toEqual({ first: null, second: NAME, third: null });
    for (const who of [ann, kim]) {
      const html = await page(who);
      expect(html.split(NAME)).toHaveLength(2);
      expect(html).not.toContain('name="showName"');
      expect(html).not.toContain("pat@icu.ac.jp");
    }
  });

  it("is refused for a student and for a professor without a name, and the text comes back", async () => {
    for (const who of [ann, kim]) {
      const res = await reply(who, { showName: "yes" });
      expect(res.status).toBe(400);
      const html = await res.text();
      expect(html).toContain(`${TEXT}</textarea>`);
      expect(html).not.toContain('name="showName"');
    }
    expect(await shown()).toEqual({});
    expect(await db.prepare("SELECT * FROM write_quota").all()).toMatchObject({ results: [] });
  });

  it("never shows a name that was typed into the form", async () => {
    await link(pat, NAME);
    const forged: Record<string, string>[] = [
      { shownName: "Mallory" },
      { shown_name: "Mallory" },
      { name: "Mallory" },
      { showName: "Mallory" },
      { showName: OTHER },
      { showName: "" },
    ];
    for (const over of forged) {
      expect((await reply(pat, over)).status, JSON.stringify(over)).toBe(400);
    }
    const twice = `user=${pat.id}&body=a&showName=yes&showName=yes`;
    expect((await post("/ratings/posts/1/reply", twice, pat.cookie)).status).toBe(400);
    expect(await shown()).toEqual({});
  });

  it("keeps the choice in a form that was refused", async () => {
    await link(pat, NAME);
    const signedOut = await reply(pat, { showName: "yes" }, "");
    const long = await reply(pat, { showName: "yes", body: "a".repeat(1001) });
    const otherAccount = await reply(pat, { showName: "yes" }, kim.cookie);
    expect([signedOut, long, otherAccount].map((r) => r.status)).toEqual([401, 400, 403]);
    for (const res of [signedOut, long, otherAccount]) {
      expect(await res.text()).toMatch(/<input[^>]*name="showName"[^>]*checked/);
    }
    const anonymous = await reply(pat, { body: "" });
    expect(await anonymous.text()).not.toMatch(/<input[^>]*name="showName"[^>]*checked/);
  });

  it("does not name the writer of a hidden reply", async () => {
    await link(pat, NAME);
    await reply(pat, { showName: "yes" });
    await db.prepare("UPDATE posts SET hidden_at = 'x' WHERE depth = 1").run();
    const html = await page();
    expect(html).toContain("Hidden by the admin");
    expect(html).not.toContain(NAME);
  });

  it("loses the name when the admin unlinks or changes it, and only then", async () => {
    await link(pat, NAME);
    await link(kim, OTHER);
    await reply(pat, { body: "from Pat", showName: "yes" });
    await reply(kim, { body: "from Kim", showName: "yes" });
    await link(pat, NAME); // the same name again
    expect(await shown()).toEqual({ "from Pat": NAME, "from Kim": OTHER });
    await link(pat, "");
    expect(await shown()).toEqual({ "from Pat": null, "from Kim": OTHER });
    const html = await page();
    expect(html).not.toContain(NAME);
    for (const text of ["from Pat", "from Kim"]) expect(html).toContain(text);
    await link(kim, NAME);
    expect(await shown()).toEqual({ "from Pat": null, "from Kim": null });
  });

  it("can be deleted, and leaves no trace on the page", async () => {
    await link(pat, NAME);
    await reply(pat, { showName: "yes" });
    const { id } = (await db.prepare("SELECT id FROM posts WHERE depth = 1").first()) as {
      id: number;
    };
    expect(
      (await post(`/ratings/posts/${id}/delete`, { user: String(pat.id) }, pat.cookie)).status,
    ).toBe(303);
    const html = await page();
    for (const gone of [NAME, TEXT, "Removed by its author", 'aria-label="Replies"'])
      expect(html).not.toContain(gone);
  });

  it("is anonymous when the name goes between the check and the write", async () => {
    for (const who of [pat, ann]) await addReply(db, who.id, 1, `by ${who.id}`, true);
    expect(await shown()).toEqual({ [`by ${pat.id}`]: null, [`by ${ann.id}`]: null });
  });
});
