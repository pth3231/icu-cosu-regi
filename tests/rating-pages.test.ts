import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bindings } from "../src/env";
import app from "../src/index";
import { fixtureAssets } from "./helpers/assets";
import { createTestDb } from "./helpers/db";

let db: D1Database;
let dispose: () => Promise<void>;
let env: Bindings;
let ann = { cookie: "", id: 0 };

const ORIGIN = "http://localhost:8787";
const TERM = "2026A";
const NOT_ENOUGH = "Not enough ratings yet (5 needed)";
// The catalog of the term lists MAT101 with DAIKI and EMI. Nobody teaches OLD101 in it.
const DAIKI = "SAMPLE, Daiki";
const EMI = "SAMPLE, Emi";
const GONE = "GONE, Taro";

const get = (path: string, cookie = ann.cookie) =>
  app.request(`${ORIGIN}${path}`, { headers: { cookie } }, env);
const post = (path: string, fields: Record<string, string>, cookie = "") =>
  app.request(
    `${ORIGIN}${path}`,
    {
      method: "POST",
      headers: { cookie, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
    },
    env,
  );
const course = (code: string, cookie = ann.cookie, term = TERM) =>
  get(`/ratings/course/${code}?term=${term}`, cookie);
const professor = (name: string, cookie = ann.cookie, term = TERM) =>
  get(`/ratings/professor?${new URLSearchParams({ name, term })}`, cookie);
const link = (code: string, name: string, term?: string) =>
  `href="/ratings/pairing?${new URLSearchParams({ code, name, ...(term && { term }) })}"`.replaceAll(
    "&",
    "&amp;",
  );

async function signInAs(email: string, role = "student") {
  const res = await post("/dev/login", { email, role });
  const cookie =
    (res.headers.getSetCookie().find((c) => c.startsWith("__Host-session=")) ?? "").split(";")[0] ??
    "";
  const id = await db.prepare("SELECT id FROM users WHERE email = ?").bind(email).first("id");
  return { cookie, id: Number(id) };
}

const insert = (id: number, code: string, name: string, scores: (number | null)[]) =>
  db.prepare("INSERT INTO ratings VALUES (?, ?, ?, ?, ?, ?)").bind(id, code, name, ...scores);
/** `count` ratings of one pairing. The same `from` gives the same students. */
const seed = (
  code: string,
  name: string,
  count: number,
  scores: (number | null)[] = [8, 6, 4],
  from = 7654300,
) =>
  db.batch(
    Array.from({ length: count }, (_, i) => from + i).flatMap((id) => [
      db
        .prepare("INSERT OR IGNORE INTO users (id, email, google_sub) VALUES (?, ?, ?)")
        .bind(id, `rater${id}@icu.ac.jp`, `sub-${id}`),
      insert(id, code, name, scores),
    ]),
  );
/** The scores panel at the top of a page, without the list of pairings. */
const combined = async (res: Response | Promise<Response>) =>
  (await (await res).text()).split("<h2")[1] ?? "";

beforeAll(async () => {
  ({ db, dispose } = await createTestDb());
  env = {
    DB: db,
    ASSETS: fixtureAssets("tests/fixtures/catalog"),
    SESSION_SECRET: "test-secret-test-secret-test-secret",
    ENVIRONMENT: "dev",
  } as Bindings;
});
afterAll(() => dispose());
beforeEach(async () => {
  await db.prepare("DELETE FROM users").run();
  ann = await signInAs("ann@icu.ac.jp");
});

describe("every page", () => {
  const paths = [
    "/ratings",
    `/ratings/course/MAT101?term=${TERM}`,
    `/ratings/professor?${new URLSearchParams({ name: DAIKI, term: TERM })}`,
  ];

  it.each(paths)("%s sends a signed-out visitor to sign in", async (path) => {
    const res = await get(path, "");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/auth/login");
  });

  it.each(paths)("%s is private and names no other user and no exact count", async (path) => {
    await seed("MAT101", DAIKI, 17);
    await seed("CHM102", DAIKI, 13, [2, 2, 2], 7654380);
    await insert(ann.id, "MAT101", DAIKI, [9, 7, 3]).run();
    const res = await get(path);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    const html = await res.text();
    expect(html).not.toMatch(/76543\d\d|rater|@icu\.ac\.jp/);
    expect(html).not.toMatch(/\b(13|17|18|30|31)\b/);
    expect(html).not.toMatch(/ style=|<style/);
  });

  it("is open to a professor", async () => {
    const pat = await signInAs("pat@icu.ac.jp", "professor");
    for (const path of paths) expect((await get(path, pat.cookie)).status, path).toBe(200);
  });
});

describe("a course", () => {
  it("lists each instructor of the term once, with a link that keeps the term", async () => {
    const html = await (await course("MAT101")).text();
    expect(html.split("/ratings/pairing?")).toHaveLength(3);
    expect(html).toContain(link("MAT101", DAIKI, TERM));
    expect(html).toContain(link("MAT101", EMI, TERM));
    expect(html).toContain(NOT_ENOUGH);
  });

  it("refuses a bad address and answers 404 to a course nobody lists", async () => {
    for (const path of ["mat101", "ABCDEFGHIJK", "MAT-101", "MAT101?term=2026"]) {
      expect((await get(`/ratings/course/${path}`)).status, path).toBe(400);
    }
    expect((await course("OLD101")).status).toBe(404);
    expect((await course("MAT101", ann.cookie, "2020S")).status).toBe(404);
  });

  it("shows difficulty only as its own score", async () => {
    await seed("MAT101", DAIKI, 5, [8, 6, 4]);
    const scores = await combined(course("MAT101"));
    expect(scores).toContain("4 of 10, Normal");
    expect(scores).toContain("Rated by 5+ students");
    expect(scores).not.toMatch(/Teaching|Attitude/);
  });

  it("is the same page with 4 ratings of a class as with none", async () => {
    await seed("MAT101", DAIKI, 5, [8, 6, 4]);
    const before = await (await course("MAT101")).text();
    await seed("MAT101", EMI, 4, [1, 1, 10], 7654350);
    expect(await (await course("MAT101")).text()).toBe(before);
    await seed("MAT101", EMI, 1, [1, 1, 10], 7654360);
    expect(await combined(course("MAT101"))).toContain("7 of 10, Very Hard");
  });

  it("does not add up two classes that have too few ratings each", async () => {
    await seed("MAT101", DAIKI, 4);
    await seed("MAT101", EMI, 4, [8, 6, 4], 7654350);
    const html = await (await course("MAT101")).text();
    expect(html).not.toContain("of 10");
    expect(html).not.toContain("Rated by");
  });

  it("counts a student in two classes once", async () => {
    // The same five students twice at 10, and five others once at 1: 5.5 by student, 7 by rating.
    await seed("MAT101", DAIKI, 5, [5, 5, 10]);
    await seed("MAT101", EMI, 5, [5, 5, 10]);
    expect(await combined(course("MAT101"))).toContain("Rated by 5+ students");
    await seed("MAT101", GONE, 5, [5, 5, 1], 7654350);
    const scores = await combined(course("MAT101"));
    expect(scores).toContain("6 of 10, Hard");
    expect(scores).toContain("Rated by 10+ students");
  });

  it("counts a class without a named instructor", async () => {
    await seed("OLD101", "STAFF", 5, [null, null, 9]);
    const html = await (await course("OLD101")).text();
    expect(html).toContain("Instructor not named (STAFF)");
    expect(html).toContain("9 of 10, Extremely Difficult");
    expect(html).not.toMatch(/Teaching|Attitude/);
  });

  it("shows a rater the same scores whatever they rated, also of a class only they complete", async () => {
    await seed("MAT101", DAIKI, 5, [8, 6, 4]);
    await seed("MAT101", EMI, 4, [2, 2, 10], 7654350);
    const pages = () =>
      Promise.all(
        [course("MAT101"), professor(DAIKI), professor(EMI)].map(async (res) => (await res).text()),
      );
    const before = await pages();
    for (const n of [1, 5, 10]) {
      await db.prepare("DELETE FROM ratings WHERE user_id = ?").bind(ann.id).run();
      await insert(ann.id, "MAT101", DAIKI, [n, n, n]).run();
      await insert(ann.id, "MAT101", EMI, [n, n, n]).run();
      expect(await pages(), String(n)).toEqual(before);
    }
  });

  it("asks to try again when the catalog of the term cannot be read", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const assets = env.ASSETS;
    env.ASSETS = { fetch: async () => Response.json({}) } as unknown as Fetcher;
    try {
      const refused = [await course("MAT101"), await professor(DAIKI)];
      expect(refused.map((res) => res.status)).toEqual([503, 503]);
      await seed("MAT101", DAIKI, 5);
      const known = [await course("MAT101"), await professor(DAIKI)];
      expect(known.map((res) => res.status)).toEqual([200, 200]);
      expect(log).toHaveBeenCalled();
    } finally {
      env.ASSETS = assets;
      log.mockRestore();
    }
  });

  it("lists an old class only from 5 ratings, or to a student who rated it", async () => {
    await seed("OLD101", GONE, 3);
    await insert(ann.id, "OLD101", GONE, [9, 7, 3]).run();
    const bob = await signInAs("bob@icu.ac.jp");
    const own = await course("OLD101");
    expect(own.status).toBe(200);
    expect(await own.text()).toContain(NOT_ENOUGH);
    const four = await course("OLD101", bob.cookie);
    expect(four.status).toBe(404);
    expect(await four.text()).toBe(await (await course("OLD999", bob.cookie)).text());
    await seed("MAT101", GONE, 4, [8, 6, 4], 7654350);
    expect(await (await course("MAT101", bob.cookie)).text()).not.toContain("GONE");
    await insert(bob.id, "OLD101", GONE, [9, 7, 3]).run();
    expect((await course("OLD101", bob.cookie, "2020S")).status).toBe(200);
  });
});

describe("a professor", () => {
  it("lists each course of the term once", async () => {
    const html = await (await professor(DAIKI)).text();
    for (const code of ["CHM102", "ELA010", "GEX004", "GEX009", "GEX028", "MAT101"]) {
      expect(html.split(link(code, DAIKI, TERM)), code).toHaveLength(2);
    }
    expect(html.split("/ratings/pairing?")).toHaveLength(7);
  });

  it("refuses a bad address and has no page for STAFF, TBA or a name nobody lists", async () => {
    await seed("GEX001", "STAFF", 5, [null, null, 5]);
    await seed("GEX001", "TBA", 5, [null, null, 5]);
    expect((await get("/ratings/professor")).status).toBe(400);
    expect((await professor("")).status).toBe(400);
    expect((await professor("x".repeat(101))).status).toBe(400);
    expect((await professor(DAIKI, ann.cookie, "2026")).status).toBe(400);
    for (const name of ["STAFF", "TBA", "NOBODY, Known", "SAMPLE"]) {
      expect((await professor(name)).status, name).toBe(404);
    }
  });

  it("scores teaching and attitude, by student, from classes with 5 ratings or more", async () => {
    await seed("MAT101", DAIKI, 5, [10, 2, 9]);
    await seed("CHM102", DAIKI, 5, [10, 2, 9]);
    await seed("OLD101", DAIKI, 5, [1, 9, 9], 7654350);
    const before = await (await professor(DAIKI)).text();
    await seed("GEX004", DAIKI, 4, [1, 1, 1], 7654360);
    expect(await (await professor(DAIKI)).text()).toBe(before);
    const scores = await combined(professor(DAIKI));
    expect(scores).toContain("6 of 10, Good");
    expect(scores).toMatch(/Attitude.*6 of 10, Good/s);
    expect(scores).not.toContain("Difficulty");
  });

  it("does not show a stranger that an old class has fewer than 5 ratings", async () => {
    const before = await (await professor(DAIKI)).text();
    await seed("OLD101", DAIKI, 4);
    await seed("OLD101", GONE, 4);
    expect(await (await professor(DAIKI)).text()).toBe(before);
    expect((await professor(GONE)).status).toBe(404);
  });

  it("escapes a name", async () => {
    const name = '"><script>alert(1)</script>&term=x';
    await insert(ann.id, "MAT101", name, [5, 5, 5]).run();
    for (const res of [await professor(name), await course("MAT101"), await get("/ratings")]) {
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain("&lt;script&gt;");
      expect(html).not.toContain("<script>alert");
    }
  });
});

describe("the viewer's own ratings", () => {
  it("says how to find a course, and that there are none yet", async () => {
    await seed("MAT101", DAIKI, 5);
    const html = await (await get("/ratings")).text();
    expect(html).toContain('href="/timetable"');
    expect(html).toContain("You have not rated a course yet");
    expect(html).not.toContain("MAT101");
  });

  it("lists only what the viewer rated, with links that work", async () => {
    const bob = await signInAs("bob@icu.ac.jp");
    await insert(ann.id, "OLD101", GONE, [9, 7, 3]).run();
    await insert(ann.id, "GEX001", "STAFF", [null, null, 2]).run();
    await insert(bob.id, "MAT101", EMI, [1, 1, 1]).run();
    await insert(bob.id, "OLD101", GONE, [2, 2, 2]).run();
    const html = await (await get("/ratings")).text();
    expect(html).toContain("Teaching 9, Attitude 7, Difficulty 3");
    expect(html).not.toMatch(/MAT101|Teaching 2|null/);
    expect(html).toContain(link("OLD101", GONE));
    expect((await get(`/ratings/pairing?code=OLD101&name=${GONE}`)).status).toBe(200);
  });
});

it("a pairing leads to its course and its professor, and STAFF to the course only", async () => {
  const page = async (code: string, name: string) =>
    (await get(`/ratings/pairing?${new URLSearchParams({ code, name, term: TERM })}`)).text();
  const html = await page("MAT101", DAIKI);
  expect(html).toContain(`href="/ratings/course/MAT101?term=${TERM}"`);
  expect(html).toContain(`href="/ratings/professor?name=SAMPLE%2C+Daiki&amp;term=${TERM}"`);
  await insert(ann.id, "MAT101", "STAFF", [null, null, 2]).run();
  const staff = await page("MAT101", "STAFF");
  expect(staff).toContain("/ratings/course/MAT101");
  expect(staff).not.toContain("/ratings/professor");
});
