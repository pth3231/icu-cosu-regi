import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findOrCreateUser } from "../src/db/users";
import type { Bindings } from "../src/env";
import app from "../src/index";
import { fixtureAssets } from "./helpers/assets";
import { createTestDb } from "./helpers/db";

let db: D1Database;
let dispose: () => Promise<void>;
let env: Bindings;
type Account = { cookie: string; id: number };
let ann: Account; // deletes her account
let bob: Account;

const ORIGIN = "http://localhost:8787";
const PAGE = `/ratings/pairing?${new URLSearchParams({ code: "GEX001", name: "SAMPLE, Aiko" })}`;
const nobody = { cookie: "", id: 0 };

const call = (path: string, init: RequestInit = {}) => app.request(`${ORIGIN}${path}`, init, env);
const get = (path: string, who: Account) => call(path, { headers: { cookie: who.cookie } });
const page = async (path: string, who: Account) => (await get(path, who)).text();
const post = (path: string, fields: Record<string, string>, who: Account, origin = ORIGIN) =>
  call(path, {
    method: "POST",
    headers: { cookie: who.cookie, origin, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });
const remove = (who: Account, over: Record<string, string> = {}, origin = ORIGIN) =>
  post("/account/delete", { user: String(who.id), confirm: "yes", ...over }, who, origin);

async function signInAs(email: string, role = "student"): Promise<Account> {
  const res = await post("/dev/login", { email, role }, nobody);
  const session = res.headers.getSetCookie().find((c) => c.startsWith("__Host-session="));
  const id = await db.prepare("SELECT id FROM users WHERE email = ?").bind(email).first("id");
  return { cookie: session?.split(";")[0] ?? "", id: Number(id) };
}

const addPost = (id: number, who: Account, body: string, parent: number | null = null) =>
  db
    .prepare(
      `INSERT INTO posts (id, author_id, course_code, instructor, depth, parent_id, parent_depth, body)
       VALUES (?, ?, 'GEX001', 'SAMPLE, Aiko', ?, ?, ?, ?)`,
    )
    .bind(id, who.id, parent === null ? 0 : 1, parent, parent === null ? null : 0, body);

/** One row in every table that can hold something of an account, but no posts. */
const own = ({ id }: Account) =>
  [
    "INSERT INTO plans (user_id, term, slot, name, updated_at) VALUES (?, '2026A', 1, 'Mine', 'x')",
    "INSERT INTO plan_courses_old (user_id, term, slot, course_id) VALUES (?, '2026A', 1, '30001')",
    "INSERT INTO record_terms (user_id, term, updated_at) VALUES (?, '2025A', 'x')",
    "INSERT INTO records_old VALUES (?, '2025A', 'GEX001', 'Title', 3, 1, 'passed')",
    "INSERT INTO ratings VALUES (?, 'GEX001', 'SAMPLE, Aiko', 9, 9, 9)",
    "INSERT INTO professor_requests (user_id, note) VALUES (?, 'note')",
    "INSERT INTO professor_names (user_id, instructor) VALUES (?1, 'NAME ' || ?1)",
    "INSERT INTO write_quota (user_id, day, ratings) VALUES (?, '2026-10-01', 40)",
    "INSERT INTO post_flags (post_id, user_id, reason) VALUES (2, ?, 'abuse')",
    "INSERT INTO course_reports (user_id, term, course_id, course_code, kind, detail) VALUES (?, '2026A', '30001', 'GEX001', 'room', 'text')",
  ].map((sql) => db.prepare(sql).bind(id));

/** How many rows of each table name the account. Asks the database for its tables, so a new one counts. */
async function rowsOf(id: number) {
  const { results } = await db
    .prepare(
      `SELECT t.name AS tab, c.name AS col FROM sqlite_schema t, pragma_table_info(t.name) c
       WHERE t.type = 'table' AND c.name IN ('user_id', 'author_id')`,
    )
    .all<{ tab: string; col: string }>();
  const counts: Record<string, number> = {};
  for (const { tab, col } of [...results, { tab: "users", col: "id" }])
    counts[tab] = Number(
      await db.prepare(`SELECT count(*) AS n FROM ${tab} WHERE ${col} = ?`).bind(id).first("n"),
    );
  return counts;
}
const allPosts = async () =>
  (
    await db
      .prepare("SELECT id, author_id, body, deleted_at IS NOT NULL AS gone FROM posts ORDER BY id")
      .all()
  ).results;

beforeAll(async () => {
  ({ db, dispose } = await createTestDb());
  env = {
    DB: db,
    ASSETS: fixtureAssets("tests/fixtures/catalog"),
    SESSION_SECRET: "test-secret-test-secret-test-secret",
    ENVIRONMENT: "dev",
  } as Bindings;
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-01T03:00:00Z") }); // in the listed term
});
afterAll(async () => {
  vi.useRealTimers();
  await dispose();
});
beforeEach(async () => {
  await db.batch(
    ["post_flags", "posts WHERE depth = 1", "posts", "users"].map((from) =>
      db.prepare(`DELETE FROM ${from}`),
    ),
  );
  ann = await signInAs("ann@icu.ac.jp");
  bob = await signInAs("bob@icu.ac.jp");
  await db.batch([
    addPost(1, ann, "Words of Ann"),
    addPost(2, bob, "Words of Bob"),
    addPost(3, bob, "Bob answers Ann", 1),
    addPost(4, ann, "Ann answers Bob", 2),
    addPost(5, ann, "Hidden words of Ann"),
    db.prepare("UPDATE posts SET hidden_at = 'x' WHERE id = 5"),
    ...own(ann),
    ...own(bob),
  ]);
});

describe("deleting an account", () => {
  it("deletes everything the account owns, and nothing of another one", async () => {
    const before = await rowsOf(bob.id);
    // Otherwise a table left out of the setup would pass unseen.
    expect(Object.entries(await rowsOf(ann.id)).filter(([, n]) => n === 0)).toEqual([]);
    const res = await remove(ann);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/?deleted=yes");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(Object.entries(await rowsOf(ann.id)).filter(([, n]) => n > 0)).toEqual([]);
    expect(await rowsOf(bob.id)).toEqual(before);
  });

  it("blanks its comments and replies, hidden ones too, and keeps the replies of others", async () => {
    await remove(ann);
    expect(await allPosts()).toEqual([
      { id: 1, author_id: null, body: "", gone: 1 },
      { id: 2, author_id: bob.id, body: "Words of Bob", gone: 0 },
      { id: 3, author_id: bob.id, body: "Bob answers Ann", gone: 0 },
      { id: 4, author_id: null, body: "", gone: 1 },
      { id: 5, author_id: null, body: "", gone: 1 },
    ]);
    const html = await page(PAGE, bob);
    expect(html).toContain("Bob answers Ann");
    expect(html).toContain("Removed by its author");
    expect(html).not.toMatch(/Words of Ann|Ann answers Bob/);
  });

  it("takes the shown name of a professor off the replies", async () => {
    await db.prepare("UPDATE posts SET as_professor = 1, shown_name = 'ANN' WHERE id = 4").run();
    expect((await remove(ann)).status).toBe(303);
    expect(await db.prepare("SELECT 1 FROM posts WHERE shown_name IS NOT NULL").first()).toBeNull();
  });

  it("is refused by the database while a post of the account still has its text", async () => {
    await expect(db.prepare("DELETE FROM users WHERE id = ?").bind(ann.id).run()).rejects.toThrow(
      /posts_orphan/,
    );
    expect((await rowsOf(ann.id)).users).toBe(1);
  });

  it("signs the browser out, and the old session opens and writes nothing", async () => {
    const cookies = (await remove(ann)).headers.getSetCookie();
    const last = (name: string) => cookies.filter((c) => c.startsWith(`${name}=`)).at(-1);
    expect(last("__Host-session")).toMatch(/^__Host-session=;.*Max-Age=0/);
    expect(last("__Host-user")).toMatch(/^__Host-user=0;/); // open timetables drop the account
    expect((await get("/account", ann)).headers.get("location")).toBe("/auth/login");
    expect((await get("/api/plans", ann)).status).toBe(401);
    expect((await remove(ann)).status).toBe(401);
  });

  it("starts a new sign-in empty", async () => {
    await remove(ann);
    const again = await signInAs("ann@icu.ac.jp");
    expect(Object.entries(await rowsOf(again.id)).filter(([, n]) => n > 0)).toEqual([["users", 1]]);
    expect(await page("/ratings", again)).toContain("You have not rated a course yet.");
    expect(await page(PAGE, again)).not.toContain("Delete your comment");
    expect((await get("/account", ann)).status).toBe(302); // the old session is not the new one
  });

  it("never gives the id of a deleted account to a new one", async () => {
    // Browsers keep unsaved plans under the id: the next account must not find and save them.
    await remove(bob); // the last account made
    const next = await findOrCreateUser(db, { email: "new@icu.ac.jp", googleSub: "new" });
    expect("user" in next && next.user.id).not.toBe(bob.id);
    expect((await signInAs("bob@icu.ac.jp")).id).not.toBe(bob.id);
  });

  it("needs the confirmation, the right account, a session and this site", async () => {
    const before = await rowsOf(ann.id);
    const unconfirmed = [
      await remove(ann, { confirm: "" }),
      await remove(ann, { confirm: "on" }),
      await remove(ann, { extra: "1" }),
      await post("/account/delete", { user: String(ann.id) }, ann),
    ];
    expect(unconfirmed.map((r) => r.status)).toEqual([400, 400, 400, 400]);
    // The page of Bob, still open after Ann signed in.
    expect((await remove(ann, { user: String(bob.id) })).status).toBe(403);
    expect((await post("/account/delete", { confirm: "yes" }, ann)).status).toBe(403);
    expect((await remove(nobody)).status).toBe(401);
    expect((await remove(ann, {}, "https://evil.example")).status).toBe(403);
    expect((await get("/account/delete", ann)).status).toBe(404);
    expect(await rowsOf(ann.id)).toEqual(before);
    expect((await rowsOf(bob.id)).users).toBe(1);
  });

  it("refuses the admin and says why, on the account page too", async () => {
    const root = await signInAs("root@icu.ac.jp", "admin");
    const res = await remove(root);
    expect(res.status).toBe(403);
    expect(await res.text()).toContain("The admin account cannot be deleted here");
    expect((await rowsOf(root.id)).users).toBe(1);
    const html = await page("/account", root);
    expect(html).toContain("The admin account cannot be deleted here");
    expect(html).not.toContain('action="/account/delete"');
  });
});

describe("the pages around it", () => {
  it("keeps the form closed, with a required confirmation and what will happen", async () => {
    const html = await page("/account", ann);
    const form = /<details>(?:(?!<\/details>).)*<\/details>/s.exec(html)?.[0] ?? "";
    expect(form).toContain('action="/account/delete"');
    expect(form).toContain(`name="user" value="${ann.id}"`);
    expect(form).toMatch(/<input type="checkbox" name="confirm" value="yes" required=""/);
    expect(form).toContain("This cannot be undone.");
  });

  it("says after it that the account is gone and what stays on the device", async () => {
    const html = await (await call("/?deleted=yes")).text();
    expect(html).toContain("Your account is deleted.");
    expect(html).toContain("clear the site data");
    expect(await (await call("/")).text()).not.toContain("Your account is deleted.");
    expect(await page("/?deleted=yes", ann)).not.toContain("Your account is deleted.");
  });
});
