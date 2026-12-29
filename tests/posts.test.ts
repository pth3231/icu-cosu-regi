import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addComment, listComments } from "../src/db/posts";
import type { Bindings } from "../src/env";
import app from "../src/index";
import { fixtureAssets } from "./helpers/assets";
import { createTestDb } from "./helpers/db";
import { devSignIn } from "./helpers/sign-in";

let db: D1Database;
let dispose: () => Promise<void>;
let env: Bindings;
let ann = { cookie: "", id: 0 };
let bob = { cookie: "", id: 0 };
let pat = { cookie: "", id: 0 };

const ORIGIN = "http://localhost:8787";
const TERM = "2026A";
const LISTED = { code: "GEX001", name: "SAMPLE, Aiko" };
const OLD = { code: "OLD101", name: "GONE, Taro" };
const TEXT = "The weekly essays take time.";
const MARKUP = `</p></textarea><script>alert(1)</script><img src=x onerror="alert(2)"> & 'more'`;

const call = (path: string, init: RequestInit = {}) => app.request(`${ORIGIN}${path}`, init, env);
const get = (path: string, cookie = ann.cookie) => call(path, { headers: { cookie } });
const post = (
  path: string,
  fields: Record<string, string> | string = {},
  cookie = ann.cookie,
  origin = ORIGIN,
) =>
  call(path, {
    method: "POST",
    headers: { cookie, origin, "content-type": "application/x-www-form-urlencoded" },
    body: typeof fields === "string" ? fields : new URLSearchParams(fields).toString(),
  });
const pageOf = (fields: Record<string, string>) =>
  `/ratings/pairing?${new URLSearchParams(fields)}`;
const view = async (cookie = ann.cookie, fields: Record<string, string> = LISTED) => {
  const res = await get(pageOf({ ...fields, term: TERM }), cookie);
  expect(res.status).toBe(200);
  return res.text();
};
/** The hidden field of a form that this browser opened. A signed-out browser sends a form of Ann. */
const accounts = new Map<string, number>();
const by = (cookie: string) => ({ user: String(accounts.get(cookie) ?? ann.id) });
const comment = (over: Record<string, string> = {}, cookie = ann.cookie) =>
  post("/ratings/comments", { ...by(cookie), ...LISTED, term: TERM, body: TEXT, ...over }, cookie);
const reply = (id: number, body = "I agree.", cookie = bob.cookie) =>
  post(`/ratings/posts/${id}/reply`, { ...by(cookie), body }, cookie);
const remove = (id: number, cookie = ann.cookie) =>
  post(`/ratings/posts/${id}/delete`, by(cookie), cookie);

async function signInAs(email: string, role?: string) {
  const account = await devSignIn(env, email, role);
  accounts.set(account.cookie, account.id);
  return account;
}

type Row = Record<string, string | number | null>;
const stored = async () =>
  (await db.prepare("SELECT * FROM posts ORDER BY rowid").all<Row>()).results;
const only = async () => {
  const rows = await stored();
  expect(rows).toHaveLength(1);
  return Number(rows[0]?.id);
};
const quota = () =>
  db.prepare("SELECT posts FROM write_quota WHERE user_id = ?").bind(ann.id).first("posts");
const insert = (row: Row) => {
  const all: Row = {
    author_id: ann.id,
    course_code: LISTED.code,
    instructor: LISTED.name,
    depth: 0,
    body: TEXT,
    ...row,
  };
  const keys = Object.keys(all);
  return db
    .prepare(`INSERT INTO posts (${keys}) VALUES (${keys.map(() => "?")})`)
    .bind(...Object.values(all));
};
const under = (id: number) => ({ depth: 1, parent_id: id, parent_depth: 0 });
const change = (id: number, set: string) =>
  db.prepare(`UPDATE posts SET ${set} WHERE id = ?`).bind(id).run();
const HIDE = "hidden_at = datetime('now')";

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
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-01T03:00:00Z") }); // in TERM
  await db.batch(["posts", "users"].map((table) => db.prepare(`DELETE FROM ${table}`)));
  // Ids that are easy to spot in a page.
  await db.prepare("INSERT INTO users (id, email, google_sub) VALUES (7654300, 'x', 'x')").run();
  ann = await signInAs("ann@icu.ac.jp");
  bob = await signInAs("bob@icu.ac.jp");
  pat = await signInAs("pat@icu.ac.jp", "professor");
});
afterEach(() => vi.useRealTimers());

describe("the table", () => {
  beforeEach(() => insert({ id: 1 }).run());

  it("refuses a reply to a reply", async () => {
    await insert({ id: 2, ...under(1) }).run();
    for (const parent_depth of [0, 1, null]) {
      await expect(insert({ id: 3, ...under(2), parent_depth }).run()).rejects.toThrow(
        /FOREIGN KEY|posts_shape/,
      );
    }
    await expect(insert({ id: 3, ...under(2), depth: 2 }).run()).rejects.toThrow(/CHECK/);
  });

  it("refuses a reply under another pairing, or under nothing", async () => {
    const others: Row[] = [{ course_code: "MAT101" }, { instructor: "SAMPLE, Ben" }];
    for (const wrong of others) {
      await expect(insert({ id: 2, ...under(1), ...wrong }).run()).rejects.toThrow(/FOREIGN KEY/);
    }
    await expect(insert({ id: 2, ...under(99) }).run()).rejects.toThrow(/FOREIGN KEY/);
    await expect(insert({ id: 2, depth: 1 }).run()).rejects.toThrow(/posts_shape/);
  });

  it("refuses a comment by a professor", async () => {
    const refused = insert({ id: 2, as_professor: 1 }).run();
    await expect(refused).rejects.toThrow(/posts_professor_replies/);
    await insert({ id: 2, as_professor: 1, ...under(1) }).run();
  });

  it("refuses a name on a student's post, a blank post and a post by nobody", async () => {
    await expect(change(1, "shown_name = 'Ann'")).rejects.toThrow(/posts_name/);
    await expect(change(1, "body = ''")).rejects.toThrow(/posts_wiped/);
    await expect(change(1, "deleted_at = 'x'")).rejects.toThrow(/posts_wiped/);
    await expect(change(1, "author_id = NULL")).rejects.toThrow(/posts_orphan/);
    await expect(insert({ id: 2, body: "a".repeat(1001) }).run()).rejects.toThrow(/CHECK/);
  });

  it("refuses to delete a user whose posts are not blank", async () => {
    const erase = () => db.prepare("DELETE FROM users WHERE id = ?").bind(ann.id).run();
    await expect(erase()).rejects.toThrow(/posts_orphan/);
    await change(1, "body = '', deleted_at = datetime('now')");
    await erase();
    expect(await stored()).toMatchObject([{ id: 1, author_id: null }]);
  });
});

describe("who may write", () => {
  it("takes comments from students and the admin", async () => {
    const root = await signInAs("root@icu.ac.jp", "admin");
    for (const { cookie } of [ann, root]) expect((await comment({}, cookie)).status).toBe(303);
    expect((await stored()).map((r) => r.as_professor)).toEqual([0, 0]);
  });

  it("refuses a comment by a professor, also one approved after signing in", async () => {
    expect((await comment({}, pat.cookie)).status).toBe(403);
    await db.prepare("UPDATE users SET role = 'professor' WHERE id = ?").bind(ann.id).run();
    expect((await comment()).status).toBe(403);
    expect(await stored()).toEqual([]);
    expect(await view(pat.cookie)).not.toContain('action="/ratings/comments"');
    // An approval between the check and the write: the role in the table decides.
    await expect(addComment(db, pat.id, LISTED, TEXT)).rejects.toThrow(/posts_professor_replies/);
  });

  it("puts the account into every form", async () => {
    await comment();
    await reply(await only(), "Mine too", ann.cookie);
    const forms = (await view()).split("<form ").filter((f) => /^[^>]*"\/ratings\//.test(f));
    expect(forms).toHaveLength(5); // rate, comment, reply, and delete for each post
    for (const form of forms) {
      expect(form).toContain(`<input type="hidden" name="user" value="${ann.id}"`);
    }
  });

  it("refuses a comment and a reply from a form of another account, and gives the text back", async () => {
    await insert({ id: 1 }).run();
    const other = { user: String(ann.id), body: MARKUP };
    for (const { cookie } of [bob, pat]) {
      for (const res of [
        await comment(other, cookie),
        await post("/ratings/posts/1/reply", other, cookie),
      ]) {
        expect(res.status).toBe(403);
        const html = await res.text();
        expect(html).toContain("This page belongs to another account");
        expect(html).toContain("&lt;script&gt;alert(1)");
        // Still the form of Ann, so sending it again as Bob is refused again.
        expect(html).toContain(`name="user" value="${ann.id}"`);
        expect(html).not.toContain(`name="user" value="${accounts.get(cookie)}"`);
      }
    }
    expect(await stored()).toHaveLength(1);
    expect(await db.prepare("SELECT * FROM write_quota").all()).toMatchObject({ results: [] });
  });

  it("refuses to delete a post from a form of another account", async () => {
    await insert({ id: 1, author_id: bob.id }).run();
    const res = await post("/ratings/posts/1/delete", { user: String(ann.id) }, bob.cookie);
    expect(res.status).toBe(403);
    expect((await post("/ratings/posts/1/delete", {}, bob.cookie)).status).toBe(403);
    expect(await stored()).toMatchObject([{ body: TEXT, deleted_at: null }]);
  });

  it("takes replies from students and professors, and badges the professor only", async () => {
    await comment();
    const id = await only();
    expect((await reply(id, "From a student")).status).toBe(303);
    expect((await reply(id, "From a professor", pat.cookie)).status).toBe(303);
    const replies = (await stored()).filter((r) => r.depth === 1);
    expect(Object.fromEntries(replies.map((r) => [r.body, r.as_professor]))).toEqual({
      "From a student": 0,
      "From a professor": 1,
    });
    expect(
      replies.every((r) => r.course_code === LISTED.code && r.instructor === LISTED.name),
    ).toBe(true);
    const html = await view();
    expect(html.match(/>Professor<\/span>/g)).toHaveLength(1);
    expect(html.indexOf("From a professor")).toBeGreaterThan(html.indexOf(TEXT));
  });

  it("does not add a badge to old posts after an approval", async () => {
    await comment();
    await reply(await only(), "Before the approval", ann.cookie);
    await db.prepare("UPDATE users SET role = 'professor' WHERE id = ?").bind(ann.id).run();
    expect(await view()).toContain("Before the approval");
    expect(await view()).not.toContain(">Professor</span>");
  });

  it("refuses a signed-out visitor, and gives the typed text back", async () => {
    await comment();
    const id = await only();
    for (const res of [
      await comment({ body: MARKUP }, ""),
      await reply(id, MARKUP, ""),
      await comment({ body: MARKUP }, "__Host-session=forged"),
    ]) {
      expect(res.status).toBe(401);
      const html = await res.text();
      expect(html).toContain("You were signed out");
      expect(html).toContain("&lt;script&gt;alert(1)");
      expect(html).not.toContain("<script>alert");
      expect(html).toContain(`name="user" value="${ann.id}"`);
    }
    expect((await remove(id, "")).status).toBe(401);
    expect(await stored()).toMatchObject([{ body: TEXT, deleted_at: null }]);
  });

  it("refuses a form from another site", async () => {
    await comment();
    const id = await only();
    const evil = "https://evil.example";
    const user = by(ann.cookie);
    const text = { ...user, body: TEXT };
    for (const [path, fields] of [
      ["comments", { ...text, ...LISTED }],
      [`posts/${id}/reply`, text],
      [`posts/${id}/delete`, user],
    ] as const) {
      expect((await post(`/ratings/${path}`, fields, ann.cookie, evil)).status, path).toBe(403);
    }
    expect(await stored()).toMatchObject([{ body: TEXT, deleted_at: null }]);
  });
});

describe("what a post may hold", () => {
  it.each([
    ["no text", { body: " \r\n " }],
    ["a long text", { body: "a".repeat(1001) }],
    ["a control character", { body: "a\u0000b" }],
    ["a direction override", { body: "a\u202eb" }],
    ["an extra field", { as_professor: "1" }],
    ["a bad course code", { code: "gex001" }],
    ["a bad term", { term: "2026X" }],
  ])("refuses %s", async (_, over) => {
    expect((await comment(over as Record<string, string>)).status).toBe(400);
    expect(await stored()).toEqual([]);
    expect(await quota()).toBeNull();
  });

  it("refuses the same in a reply, a missing or repeated field, and a bad id", async () => {
    await comment();
    const id = await only();
    const user = `user=${ann.id}`;
    for (const body of [
      `${user}&body=${"a".repeat(1001)}`,
      user,
      "body=a",
      `${user}&${user}&body=a`,
      `${user}&body=a&body=b`,
      `${user}&body=a&showName=on`,
      `${user}&body=a&author_id=1`,
    ]) {
      expect((await post(`/ratings/posts/${id}/reply`, body)).status, body).toBe(400);
    }
    for (const bad of ["x", "1e3", "-1", "12345678901234567"]) {
      const at = `/ratings/posts/${bad}`;
      expect((await post(`${at}/reply`, `${user}&body=a`)).status, bad).toBe(400);
      expect((await post(`${at}/delete`, user)).status, bad).toBe(400);
    }
    expect((await post(`/ratings/posts/${id}/delete`, `${user}&x=1`)).status).toBe(400);
    expect(await stored()).toHaveLength(1);
    expect(await quota()).toBe(1);
  });

  it("keeps a text that was refused, so it can be corrected", async () => {
    const html = await (await comment({ body: `${"a".repeat(1001)}<b>` })).text();
    expect(html).toContain(`${"a".repeat(1001)}&lt;b&gt;</textarea>`);
    expect(html).toContain("Your instructor can read this.");
    expect(html).toContain('action="/ratings/comments"');
  });

  it("takes 1000 characters outside the basic plane, and keeps line breaks", async () => {
    expect((await comment({ body: "𠮷".repeat(1000) })).status).toBe(303);
    expect((await comment({ body: "one\r\n\r\ntwo" })).status).toBe(303);
    expect((await stored()).map((r) => r.body)).toContain("one\n\ntwo");
  });

  it("refuses a body over 16 KB and a pairing nobody lists", async () => {
    expect((await comment({ body: "a".repeat(16 * 1024) })).status).toBe(413);
    expect((await comment({ name: "SAMPLE, Nobody" })).status).toBe(404);
    expect(await stored()).toEqual([]);
  });

  it("gives the text back when the course list cannot be read or has no such pairing", async () => {
    const assets = env.ASSETS;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    env.ASSETS = { fetch: async () => Response.json({}) } as unknown as Fetcher;
    const unread = await comment();
    env.ASSETS = assets;
    log.mockRestore();
    for (const [res, status] of [
      [unread, 503],
      [await comment({ name: "SAMPLE, Nobody" }), 404],
    ] as const) {
      expect(res.status).toBe(status);
      expect(await res.text()).toContain(`${TEXT}</textarea>`);
    }
    expect(await quota()).toBeNull();
  });

  it("shows markup as plain text, in a comment and in a reply", async () => {
    await comment({ body: MARKUP });
    await reply(await only(), MARKUP);
    const html = await view();
    expect(html.match(/&lt;script&gt;alert\(1\)&lt;\/script&gt;&lt;img src=x/g)).toHaveLength(2);
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<img");
  });
});

describe("anonymity", () => {
  it("shows no writer and no date finer than the month", async () => {
    const seen = "2026-04-30 15:30:12"; // already May in Japan
    const id = 8007199254740991;
    await insert({ id, author_id: 7654300, created_at: seen }).run();
    await insert({ id: 5, author_id: 7654300, created_at: seen, ...under(id) }).run();
    for (const { cookie } of [ann, bob, pat]) {
      const html = await view(cookie);
      expect(html.split(TEXT)).toHaveLength(3);
      expect(html).toContain("May 2026");
      for (const secret of ["7654300", "@icu.ac.jp", "April"]) expect(html).not.toContain(secret);
      expect(html).not.toMatch(/\d{4}-\d\d|\d\d:\d\d/);
    }
  });

  it("offers delete to the writer only", async () => {
    await comment();
    const id = await only();
    const action = `action="/ratings/posts/${id}/delete"`;
    expect(await view()).toContain(action);
    expect(await view(bob.cookie)).not.toContain(action);
    expect(await view(pat.cookie)).not.toContain(action);
  });

  it("gives two posts made in a row ids that are far apart", async () => {
    await comment();
    await comment();
    const [a = 0, b = 0] = (await stored()).map((r) => Number(r.id));
    expect(Math.abs(a - b)).toBeGreaterThan(1000);
    expect(Number.isSafeInteger(a) && Number.isSafeInteger(b)).toBe(true);
  });

  it("lists comments by month, newest first, then by id and not by time", async () => {
    await insert({ id: 30, body: "march", created_at: "2026-03-05 00:00:00" }).run();
    await insert({ id: 20, body: "late", created_at: "2026-05-20 00:00:00" }).run();
    await insert({ id: 10, body: "early", created_at: "2026-05-02 00:00:00" }).run();
    const html = await view();
    const order = ["early", "late", "march"].map((text) => html.indexOf(`>${text}<`));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("never logs the text", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await db
      .prepare("CREATE TRIGGER broken BEFORE INSERT ON posts BEGIN SELECT RAISE(ABORT, 'no'); END")
      .run();
    const res = await comment();
    await db.prepare("DROP TRIGGER broken").run();
    expect(res.status).toBe(500);
    expect(log).toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls)).not.toContain(TEXT);
    log.mockRestore();
  });
});

describe("deleting a post", () => {
  it("answers 404 to another user, and changes nothing", async () => {
    await comment();
    const id = await only();
    for (const { cookie } of [bob, pat]) expect((await remove(id, cookie)).status).toBe(404);
    expect((await remove(99)).status).toBe(404);
    expect(await stored()).toMatchObject([{ body: TEXT, deleted_at: null }]);
  });

  it("wipes the text, also when it is sent twice", async () => {
    await comment();
    const id = await only();
    for (let i = 0; i < 2; i++) {
      const res = await remove(id);
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toContain(pageOf(LISTED));
    }
    expect((await stored())[0]).toMatchObject({ body: "", author_id: ann.id });
    const html = await view();
    expect(html).toContain("No comments yet");
    expect(html).not.toContain("Removed by its author");
  });

  it("keeps the replies of others", async () => {
    await comment();
    const id = await only();
    await reply(id, "Still here");
    await remove(id);
    const html = await view();
    expect(html).toContain("Removed by its author");
    expect(html).toContain("Still here");
    expect(html).not.toContain(TEXT);
    expect(html).not.toContain(`action="/ratings/posts/${id}/`);
    expect((await reply(id)).status).toBe(404);
    // With the last reply gone nothing is left to hold.
    await db.prepare("UPDATE posts SET body = '', deleted_at = 'x' WHERE depth = 1").run();
    expect(await view()).toContain("No comments yet");
  });

  it("lets a professor delete a comment from before the approval", async () => {
    await comment();
    await db.prepare("UPDATE users SET role = 'professor' WHERE id = ?").bind(ann.id).run();
    expect((await remove(await only())).status).toBe(303);
    expect((await stored())[0]).toMatchObject({ body: "" });
  });

  it("does not lead to a missing page", async () => {
    await insert({ id: 1, course_code: OLD.code, instructor: OLD.name }).run();
    expect((await remove(1)).headers.get("location")).toBe("/ratings");
  });
});

describe("replies", () => {
  it("are refused under a hidden comment and under a reply", async () => {
    await insert({ id: 1 }).run();
    await insert({ id: 2, ...under(1) }).run();
    expect((await reply(2)).status).toBe(404);
    expect((await reply(99)).status).toBe(404);
    await change(1, HIDE);
    expect((await reply(1)).status).toBe(404);
    expect(await stored()).toHaveLength(2);
    expect(await db.prepare("SELECT * FROM write_quota").all()).toMatchObject({ results: [] });
  });

  it("stop at 50 for one comment, so a page stays small", async () => {
    await insert({ id: 1 }).run();
    await db.batch(Array.from({ length: 49 }, (_, i) => insert({ id: 100 + i, ...under(1) })));
    expect((await reply(1)).status).toBe(303);
    expect((await reply(1)).status).toBe(404);
    expect(await view()).not.toContain('action="/ratings/posts/1/reply"');
  });

  it("stay visible under a hidden comment, whose text is in no page", async () => {
    await insert({ id: 1, body: "Bad words" }).run();
    await insert({ id: 2, body: "A calm reply", ...under(1) }).run();
    await insert({ id: 3, body: "Bad reply", hidden_at: "x", ...under(1) }).run();
    await change(1, HIDE);
    for (const { cookie } of [ann, bob, pat]) {
      const html = await view(cookie);
      expect(html.match(/Hidden by the admin/g)).toHaveLength(2);
      expect(html).toContain("A calm reply");
      expect(html).not.toMatch(/Bad words|Bad reply/);
    }
    expect(JSON.stringify(await listComments(db, ann.id, LISTED, 1))).not.toContain("Bad");
  });
});

describe("the daily limit", () => {
  const setQuota = (day: string) =>
    db
      .prepare("INSERT INTO write_quota VALUES (?, date('now', '+9 hours', ?), 8, 9, 6, 5)")
      .bind(ann.id, day)
      .run();

  it("answers 429 to the 11th post of a day, keeps the text and writes nothing", async () => {
    await insert({ id: 1 }).run();
    await setQuota("+0 days");
    expect((await reply(1, "The tenth", ann.cookie)).status).toBe(303);
    for (const res of [
      await comment({ body: "Too many" }),
      await reply(1, "Too many", ann.cookie),
    ]) {
      expect(res.status).toBe(429);
      const html = await res.text();
      expect(html).toContain("daily limit");
      expect(html).toContain("Too many</textarea>");
    }
    expect(await stored()).toHaveLength(2);
    expect(await db.prepare("SELECT * FROM write_quota").first()).toMatchObject({
      ratings: 8,
      posts: 10,
      flags: 6,
      course_reports: 5,
    });
  });

  it("holds when many posts arrive at once", async () => {
    await setQuota("+0 days");
    const sent = await Promise.all(Array.from({ length: 5 }, () => comment()));
    expect(sent.map((r) => r.status).sort()).toEqual([303, 429, 429, 429, 429]);
    expect(await stored()).toHaveLength(1);
  });

  it("starts again on the next day, for every kind of write", async () => {
    await setQuota("-1 days");
    expect((await comment()).status).toBe(303);
    expect(await db.prepare("SELECT * FROM write_quota").first()).toMatchObject({
      ratings: 0,
      posts: 1,
      flags: 0,
      course_reports: 0,
    });
  });
});

describe("pages of comments", () => {
  beforeEach(() =>
    db.batch(
      Array.from({ length: 45 }, (_, i) =>
        insert({ id: 101 + i, body: `text ${101 + i}.`, created_at: "2026-05-01 00:00:00" }),
      ),
    ),
  );
  const shown = (html: string) => [...html.matchAll(/text (\d+)\./g)].map((m) => Number(m[1]));
  const page = (n: string) => get(pageOf({ ...LISTED, term: TERM, page: n }));

  it("show 20 each, with links between them", async () => {
    expect(shown(await view())).toEqual(Array.from({ length: 20 }, (_, i) => 101 + i));
    expect(await view()).toContain("page=2#comments");
    expect(await view()).not.toContain("Newer comments");
    const last = await (await page("3")).text();
    expect(shown(last)).toEqual([141, 142, 143, 144, 145]);
    expect(last).toContain("page=2#comments");
    expect(last).not.toContain("Older comments");
    const past = await (await page("4")).text();
    expect(shown(past)).toEqual([]);
    expect(past).not.toContain("No comments yet");
  });

  it("answer 400 to a bad page number", async () => {
    for (const bad of ["0", "01", "1001", "x", "-1", "1.5", ""]) {
      expect((await page(bad)).status, bad).toBe(400);
    }
    expect((await page("1000")).status).toBe(200);
  });

  it("are found again after a reply, a delete and a new comment", async () => {
    const at = (res: Response) => res.headers.get("location");
    const second = pageOf({ ...LISTED, page: "2" });
    expect(at(await reply(121))).toBe(`${second}#p121`);
    expect(at(await reply(120))).toBe(`${pageOf(LISTED)}#p120`);
    expect(at(await remove(130))).toBe(`${second}#p130`);
    const made = await comment(); // the newest month
    const id = Math.max(
      ...(await stored()).filter((r) => r.body === TEXT).map((r) => Number(r.id)),
    );
    expect(at(made)).toBe(`${pageOf({ ...LISTED, term: TERM })}#p${id}`);
    expect(await view()).toContain(`id="p${id}"`);
  });
});

describe("which pairings exist", () => {
  const paths = [
    pageOf(OLD),
    `/ratings/course/${OLD.code}`,
    `/ratings/professor?${new URLSearchParams({ name: OLD.name })}`,
  ];
  const statuses = async (cookie = bob.cookie) =>
    Promise.all(paths.map(async (path) => (await get(path, cookie)).status));

  it("counts one with a visible post, on every page", async () => {
    expect(await statuses()).toEqual([404, 404, 404]);
    await insert({ id: 1, course_code: OLD.code, instructor: OLD.name }).run();
    expect(await statuses()).toEqual([200, 200, 200]);
    await change(1, HIDE);
    expect(await statuses()).toEqual([404, 404, 404]);
    // Replies of others stay when a comment goes, so their page stays too.
    const pairing = { course_code: OLD.code, instructor: OLD.name };
    await insert({ id: 2, ...pairing, ...under(1) }).run();
    expect(await statuses()).toEqual([200, 200, 200]);
    await change(2, "body = '', deleted_at = 'x'");
    expect(await statuses()).toEqual([404, 404, 404]);
  });

  it("lists each once, with those of the catalog", async () => {
    for (const [id, code, name] of [
      [1, LISTED.code, LISTED.name],
      [2, LISTED.code, "GONE, Jiro"],
      [3, LISTED.code, "GONE, Jiro"],
      [4, LISTED.code, "ZED, Zoe"],
      [5, OLD.code, LISTED.name],
    ] as const) {
      await insert({ id, course_code: code, instructor: name }).run();
    }
    const [hidden, removed] = ["HIDDEN, Ann", "REMOVED, Ann"];
    await insert({ id: 6, instructor: hidden, hidden_at: "x" }).run();
    await insert({ id: 7, instructor: removed, body: "", deleted_at: "x" }).run();
    const count = (html: string, text: string) => html.split(`>${text}</a>`).length - 1;
    const course = await (await get(`/ratings/course/${LISTED.code}?term=${TERM}`)).text();
    for (const name of [LISTED.name, "GONE, Jiro", "ZED, Zoe"]) expect(count(course, name)).toBe(1);
    for (const name of [hidden, removed]) expect(course).not.toContain(name);
    const query = new URLSearchParams({ name: LISTED.name, term: TERM });
    const professor = await (await get(`/ratings/professor?${query}`)).text();
    for (const code of [LISTED.code, OLD.code]) expect(count(professor, code)).toBe(1);
  });
});
