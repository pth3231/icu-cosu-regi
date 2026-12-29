import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bindings } from "../src/env";
import app from "../src/index";
import { fixtureAssets } from "./helpers/assets";
import { createTestDb } from "./helpers/db";

let db: D1Database;
let dispose: () => Promise<void>;
let env: Bindings;
let ann = { cookie: "", id: 0 };

const ORIGIN = "http://localhost:8787";
const FORM = "application/x-www-form-urlencoded";
const TERM = "2026A";
const LISTED = { code: "GEX001", name: "SAMPLE, Aiko" };
const OLD = { code: "OLD101", name: "GONE, Taro" };
const STAFF = { code: "GEX001", name: "STAFF" };
const SCORES = { teaching: "9", attitude: "7", difficulty: "3" };

type Pairing = typeof LISTED;
const call = (path: string, init: RequestInit = {}) => app.request(`${ORIGIN}${path}`, init, env);
const post = (
  path: string,
  fields: Record<string, string> | string,
  cookie = ann.cookie,
  headers: Record<string, string> = {},
) =>
  call(path, {
    method: "POST",
    headers: { cookie, origin: ORIGIN, "content-type": FORM, ...headers },
    body: typeof fields === "string" ? fields : new URLSearchParams(fields).toString(),
  });
const pageOf = (p: Record<string, string>) => `/ratings/pairing?${new URLSearchParams(p)}`;
const view = (p: Pairing, cookie = ann.cookie, term = TERM) =>
  call(pageOf({ ...p, term }), { headers: { cookie } });
/** The fields of Ann's rating form. */
const form = () => ({ user: String(ann.id), ...LISTED, term: TERM, ...SCORES });
const rate = (over: Record<string, string> = {}, cookie = ann.cookie) =>
  post("/ratings/pairing", { ...form(), ...over }, cookie);
const remove = (p: Record<string, string> = LISTED, cookie = ann.cookie) =>
  post("/ratings/pairing/delete", { user: String(ann.id), ...p }, cookie);

async function signInAs(email: string, role = "student") {
  const res = await post("/dev/login", { email, role }, "");
  const cookie =
    (res.headers.getSetCookie().find((c) => c.startsWith("__Host-session=")) ?? "").split(";")[0] ??
    "";
  const id = await db.prepare("SELECT id FROM users WHERE email = ?").bind(email).first("id");
  return { cookie, id: Number(id) };
}

const insert = (userId: number, p: Pairing, scores: (number | null)[]) =>
  db
    .prepare("INSERT INTO ratings VALUES (?, ?, ?, ?, ?, ?)")
    .bind(userId, p.code, p.name, ...scores);
/** Ratings of one pairing by users with ids and emails that are easy to spot in a page. */
async function seed(p: Pairing, count: number, scores: (number | null)[] = [8, 6, 4]) {
  const ids = Array.from({ length: count }, (_, i) => 7654300 + i);
  await db.batch(
    ids.flatMap((id) => [
      db
        .prepare("INSERT OR IGNORE INTO users (id, email, google_sub) VALUES (?, ?, ?)")
        .bind(id, `rater${id}@icu.ac.jp`, `sub-${id}`),
      insert(id, p, scores),
    ]),
  );
}
const stored = async () =>
  (await db.prepare("SELECT * FROM ratings ORDER BY user_id, course_code").all()).results;
const quota = () => db.prepare("SELECT * FROM write_quota WHERE user_id = ?").bind(ann.id).first();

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
afterEach(() => vi.useRealTimers());

describe("the tables", () => {
  it("refuse a second row for one student and pairing", async () => {
    await insert(ann.id, LISTED, [1, 1, 1]).run();
    await expect(insert(ann.id, LISTED, [2, 2, 2]).run()).rejects.toThrow(/UNIQUE/);
  });

  it.each([0, 1.5, 11, -1])("refuse the score %d", async (bad) => {
    for (const scores of [
      [bad, 5, 5],
      [5, bad, 5],
      [5, 5, bad],
    ]) {
      await expect(insert(ann.id, LISTED, scores).run()).rejects.toThrow(/CHECK/);
    }
  });

  it("take teaching and attitude for a person only", async () => {
    for (const name of ["STAFF", "TBA"]) {
      const pairing = { ...STAFF, name };
      await expect(insert(ann.id, pairing, [5, null, 5]).run()).rejects.toThrow(/ratings_person/);
      await expect(insert(ann.id, pairing, [null, 5, 5]).run()).rejects.toThrow(/ratings_person/);
      await insert(ann.id, pairing, [null, null, 5]).run();
    }
    await expect(insert(ann.id, LISTED, [null, 5, 5]).run()).rejects.toThrow(/ratings_person/);
    await expect(insert(ann.id, LISTED, [5, null, 5]).run()).rejects.toThrow(/ratings_person/);
  });

  it("refuse a rating by nobody, and lose a user's rows with the user", async () => {
    await expect(insert(999, LISTED, [5, 5, 5]).run()).rejects.toThrow(/FOREIGN KEY/);
    await rate();
    await db.prepare("DELETE FROM users WHERE id = ?").bind(ann.id).run();
    expect(await stored()).toEqual([]);
    expect(await quota()).toBeNull();
  });
});

describe("who may rate", () => {
  it("sends a signed-out visitor to sign in and refuses a signed-out write", async () => {
    const page = await view(LISTED, "");
    expect(page.status).toBe(302);
    expect(page.headers.get("location")).toBe("/auth/login");
    expect((await rate({}, "")).status).toBe(401);
    expect((await remove(LISTED, "")).status).toBe(401);
    expect(await stored()).toEqual([]);
  });

  it("refuses a professor, also one approved after signing in", async () => {
    const pat = await signInAs("pat@icu.ac.jp", "professor");
    expect((await rate({ user: String(pat.id) }, pat.cookie)).status).toBe(403);
    await db.prepare("UPDATE users SET role = 'professor' WHERE id = ?").bind(ann.id).run();
    expect((await rate()).status).toBe(403);
    expect(await stored()).toEqual([]);
  });

  it("shows a professor no form, but lets them delete a rating from before the approval", async () => {
    await rate();
    await db.prepare("UPDATE users SET role = 'professor' WHERE id = ?").bind(ann.id).run();
    const html = await (await view(LISTED)).text();
    expect(html).not.toContain("<select");
    expect(html).toContain('action="/ratings/pairing/delete"');
    expect((await remove()).status).toBe(303);
    expect(await stored()).toEqual([]);
    expect(await (await view(LISTED)).text()).not.toContain('<form method="post" action="/ratings');
  });

  it("refuses a form that was opened by another account", async () => {
    const bob = await signInAs("bob@icu.ac.jp");
    await insert(bob.id, LISTED, [5, 5, 5]).run();
    for (const send of [rate, remove]) {
      const res = await send({ ...LISTED }, bob.cookie);
      expect(res.status).toBe(403);
      expect(await res.text()).toContain("another account");
    }
    expect(await stored()).toMatchObject([{ user_id: bob.id, teaching: 5 }]);
  });

  it("lets the admin rate", async () => {
    const root = await signInAs("root@icu.ac.jp", "admin");
    expect((await rate({ user: String(root.id) }, root.cookie)).status).toBe(303);
  });

  it("refuses a post from another site or without an origin", async () => {
    const fields = form();
    for (const path of ["/ratings/pairing", "/ratings/pairing/delete"]) {
      const evil = await post(path, fields, ann.cookie, { origin: "https://evil.example" });
      expect(evil.status).toBe(403);
      const res = await call(path, {
        method: "POST",
        headers: { cookie: ann.cookie, "content-type": FORM },
        body: new URLSearchParams(fields).toString(),
      });
      expect(res.status).toBe(403);
    }
    expect(await stored()).toEqual([]);
  });
});

describe("rating a pairing", () => {
  it("stores a rating, goes back to the page and fills the form with it", async () => {
    expect(await (await view(LISTED)).text()).not.toContain("selected");
    const res = await rate();
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(pageOf({ ...LISTED, term: TERM }));
    expect(await stored()).toEqual([
      {
        user_id: ann.id,
        course_code: "GEX001",
        instructor: "SAMPLE, Aiko",
        teaching: 9,
        attitude: 7,
        difficulty: 3,
      },
    ]);
    const html = await (await view(LISTED)).text();
    expect(html.match(/<option value="\d+" selected/g)).toEqual([
      '<option value="9" selected',
      '<option value="7" selected',
      '<option value="3" selected',
    ]);
  });

  it("changes the one row when rated again", async () => {
    await rate();
    expect((await rate({ teaching: "2" })).status).toBe(303);
    expect((await stored()).map((r) => r.teaching)).toEqual([2]);
  });

  it("deletes only the viewer's own rating, also when there is none", async () => {
    await seed(LISTED, 1);
    await rate();
    for (let i = 0; i < 2; i++) {
      const res = await remove();
      expect(res.status).toBe(303);
      expect((await stored()).map((r) => r.user_id)).toEqual([7654300]);
    }
  });

  it("goes back to the page of the same term after a delete", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-05-01T00:00:00Z") });
    ann = await signInAs("ann@icu.ac.jp");
    await rate();
    const page = await (await view(LISTED)).text();
    const form = page.split('action="/ratings/pairing/delete"')[1]?.split("</form>")[0] ?? "";
    const fields = [...form.matchAll(/name="(\w+)" value="([^"]*)"/g)].map(([, k, v]) => [k, v]);
    expect(Object.fromEntries(fields)).toEqual({ user: String(ann.id), ...LISTED, term: TERM });
    const res = await post("/ratings/pairing/delete", Object.fromEntries(fields));
    expect(res.headers.get("location")).toBe(pageOf({ ...LISTED, term: TERM }));
    expect((await remove({ ...LISTED, term: "2026" })).status).toBe(400);
  });

  it("does not lead to a missing page after a delete", async () => {
    await insert(ann.id, OLD, [5, 5, 5]).run();
    const res = await remove(OLD);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/ratings");
    const next = await call(res.headers.get("location") ?? "", { headers: { cookie: ann.cookie } });
    expect(next.status).toBe(200);
  });

  it("takes difficulty only for STAFF", async () => {
    await seed(STAFF, 5, [null, null, 4]);
    const html = await (await view(STAFF)).text();
    expect(html).not.toContain("Teaching");
    expect(html).toContain("Difficulty");
    expect((await rate(STAFF)).status).toBe(400);
    const only = { user: String(ann.id), ...STAFF, term: TERM, difficulty: "10" };
    expect((await post("/ratings/pairing", only)).status).toBe(303);
    expect((await stored()).find((r) => r.user_id === ann.id)).toMatchObject({
      teaching: null,
      attitude: null,
      difficulty: 10,
    });
  });

  it.each([
    ["no code", { code: "" }],
    ["a lower-case code", { code: "gex001" }],
    ["a long code", { code: "ABCDEFGHIJK" }],
    ["no name", { name: "" }],
    ["a long name", { name: "a".repeat(101) }],
    ["a bad term", { term: "2026X" }],
    ["an empty term", { term: "" }],
    ["a score of 0", { teaching: "0" }],
    ["a score of 11", { attitude: "11" }],
    ["a score of 1.5", { difficulty: "1.5" }],
    ["an empty score", { difficulty: "" }],
    ["an extra field", { user_id: "1" }],
  ])("refuses %s", async (_, over) => {
    expect((await rate(over as Record<string, string>)).status).toBe(400);
    expect(await stored()).toEqual([]);
    expect(await quota()).toBeNull();
  });

  it("refuses a missing or repeated field and a body that is not a form", async () => {
    const all = new URLSearchParams(form()).toString();
    expect((await post("/ratings/pairing", all.replace("teaching=9&", ""))).status).toBe(400);
    expect((await post("/ratings/pairing", `${all}&teaching=9`)).status).toBe(400);
    const json = { "content-type": "application/json" };
    expect((await post("/ratings/pairing", all, ann.cookie, json)).status).toBe(400);
    expect((await post("/ratings/pairing/delete", `${all}&x=1`)).status).toBe(400);
    expect(await stored()).toEqual([]);
  });

  it("refuses a body over 16 KB", async () => {
    expect((await rate({ name: "a".repeat(16 * 1024) })).status).toBe(413);
  });
});

describe("the daily limit", () => {
  const setQuota = (day: string) =>
    db
      .prepare(`INSERT INTO write_quota VALUES (?, date('now', '+9 hours', ?), 39, 7, 6, 5)`)
      .bind(ann.id, day)
      .run();

  it("counts each write", async () => {
    await rate();
    await rate();
    expect(await quota()).toMatchObject({ ratings: 2, posts: 0, flags: 0, course_reports: 0 });
  });

  it("answers 429 to the 41st write of a day and changes nothing", async () => {
    await setQuota("+0 days");
    expect((await rate()).status).toBe(303);
    const res = await rate({ teaching: "1" });
    expect(res.status).toBe(429);
    expect(await res.text()).toContain("daily limit");
    expect((await stored()).map((r) => r.teaching)).toEqual([9]);
    expect(await quota()).toMatchObject({ ratings: 40, posts: 7, flags: 6, course_reports: 5 });
    expect((await remove()).status).toBe(303);
  });

  it("holds when many writes arrive at once, and they leave one row", async () => {
    await setQuota("+0 days");
    const sent = await Promise.all(Array.from({ length: 5 }, () => rate()));
    expect(sent.map((r) => r.status).sort()).toEqual([303, 429, 429, 429, 429]);
    expect(await stored()).toHaveLength(1);
    expect(await quota()).toMatchObject({ ratings: 40 });
  });

  it("starts again on the next day, for every kind of write", async () => {
    await setQuota("-1 days");
    expect((await rate()).status).toBe(303);
    expect(await quota()).toMatchObject({ ratings: 1, posts: 0, flags: 0, course_reports: 0 });
  });
});

describe("which pairings exist", () => {
  it("answers 400 to a bad address", async () => {
    for (const bad of [{ code: "x" }, { name: "" }, { term: "2026" }]) {
      const res = await view({ ...LISTED, ...bad }, ann.cookie, bad.term ?? TERM);
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
    const noName = await call("/ratings/pairing?code=GEX001", { headers: { cookie: ann.cookie } });
    expect(noName.status).toBe(400);
  });

  it("knows what the chosen term lists, and takes the current term when none is given", async () => {
    const bare = () => call(pageOf(LISTED), { headers: { cookie: ann.cookie } });
    expect((await view(LISTED)).status).toBe(200);
    expect((await view(LISTED, ann.cookie, "2020S")).status).toBe(404);
    expect((await view({ ...LISTED, name: "SAMPLE, Ben" })).status).toBe(404);
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-01T00:00:00Z") });
    expect((await bare()).status).toBe(200);
    vi.setSystemTime(new Date("2026-05-01T00:00:00Z"));
    expect((await bare()).status).toBe(404);
  });

  it("asks to try again when the catalog of the term cannot be read, but still deletes", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const assets = env.ASSETS;
    env.ASSETS = { fetch: async () => Response.json({}) } as unknown as Fetcher;
    try {
      for (const res of [await view(LISTED), await rate()]) {
        expect(res.status).toBe(503);
        expect(await res.text()).toContain("Try again later");
      }
      expect(await stored()).toEqual([]);
      expect(await quota()).toBeNull();
      await insert(ann.id, LISTED, [5, 5, 5]).run();
      expect((await view(LISTED)).status).toBe(200);
      const res = await remove();
      expect([res.status, res.headers.get("location")]).toEqual([303, "/ratings"]);
      expect(await stored()).toEqual([]);
      expect(log).toHaveBeenCalled();
    } finally {
      env.ASSETS = assets;
      log.mockRestore();
    }
  });

  it("hides an old pairing with 4 ratings from all but its own raters", async () => {
    await seed(OLD, 4);
    const none = await view({ ...OLD, code: "OLD999" });
    const four = await view(OLD);
    expect([four.status, none.status]).toEqual([404, 404]);
    expect(await four.text()).toBe(await none.text());
    expect((await rate(OLD)).status).toBe(404);
    expect(await quota()).toBeNull();

    const bob = await signInAs("bob@icu.ac.jp");
    await db.prepare("UPDATE ratings SET user_id = ? WHERE user_id = 7654300").bind(bob.id).run();
    expect((await view(OLD, bob.cookie)).status).toBe(200);
    expect((await rate({ ...OLD, user: String(bob.id) }, bob.cookie)).status).toBe(303);
  });

  it("shows an old pairing with 5 ratings to everyone", async () => {
    await seed(OLD, 5);
    expect((await view(OLD)).status).toBe(200);
    expect((await rate(OLD)).status).toBe(303);
  });
});

describe("anonymity", () => {
  it("shows no score below 5 ratings, and does not say how many there are", async () => {
    const empty = await (await view(LISTED)).text();
    expect(empty).toContain("Not enough ratings yet (5 needed)");
    await seed(LISTED, 4);
    expect(await (await view(LISTED)).text()).toBe(empty);
  });

  it("shows the average and its band from 5 ratings", async () => {
    await seed(LISTED, 5);
    const html = await (await view(LISTED)).text();
    expect(html).toContain("8 of 10, Excellent");
    expect(html).toContain("6 of 10, Good");
    expect(html).toContain("4 of 10, Normal");
    expect(html).toContain("Rated by 5+ students");
    expect(html).not.toContain("Not enough ratings");
  });

  // Otherwise a rater could try all ten scores and work out what the others gave.
  it("shows a rater the same scores whatever they rated", async () => {
    const scores = async () => (await (await view(LISTED)).text()).split("<section")[1];
    await seed(LISTED, 4);
    const four = await scores();
    await rate();
    expect(await scores()).toBe(four);
    expect(four).toContain("Not enough ratings yet");
    await insert((await signInAs("bob@icu.ac.jp")).id, LISTED, [1, 1, 10]).run();
    const five = await scores();
    expect(five).toContain("7 of 10, Good"); // (4 x 8 + 1) / 5
    expect(five).toContain("Rated by 5+ students");
    for (let n = 1; n <= 10; n++) {
      const score = String(n);
      await rate({ teaching: score, attitude: score, difficulty: score });
      expect(await scores(), score).toBe(five);
    }
  });

  it("holds no other user's id or email and no exact count", async () => {
    await seed(LISTED, 17);
    await rate();
    const html = await (await view(LISTED)).text();
    expect(html).toContain("Rated by 10+ students");
    expect(html).not.toMatch(/76543\d\d/);
    expect(html).not.toContain("rater");
    expect(html).not.toContain("@icu.ac.jp");
    expect(html).not.toMatch(/\b1[78]\b/);
  });

  it("escapes what the address holds", async () => {
    const odd = { code: "GEX001", name: '"><script>alert(1)</script>' };
    await insert(ann.id, odd, [5, 5, 5]).run();
    const res = await view(odd);
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("<script>alert");
  });
});

describe("headers", () => {
  it("are private and strict on every answer, refusals included", async () => {
    const answers = [
      await view(LISTED),
      await view(LISTED, ""),
      await view(OLD),
      await rate(),
      await rate({}, ""),
      await rate({ teaching: "0" }),
      await post("/ratings/pairing", LISTED, ann.cookie, { origin: "https://evil.example" }),
    ];
    for (const res of answers) {
      expect(res.headers.get("cache-control"), String(res.status)).toBe("private, no-store");
      expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    }
  });

  it("are not broken by styles or scripts in the page", async () => {
    expect(await (await view(LISTED)).text()).not.toMatch(/ style=|<style|<script/);
  });
});
