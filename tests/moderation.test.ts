import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { flagPost } from "../src/db/posts";
import type { Bindings } from "../src/env";
import app from "../src/index";
import { fixtureAssets } from "./helpers/assets";
import { createTestDb } from "./helpers/db";

let db: D1Database;
let dispose: () => Promise<void>;
let env: Bindings;
type Account = { cookie: string; id: number };
let root: Account;
let ann: Account; // wrote the comment
let bob: Account;
let pat: Account; // a professor, wrote the reply

const ORIGIN = "http://localhost:8787";
const PAIRING = { code: "GEX001", name: "SAMPLE, Aiko" };
const PAGE = `/ratings/pairing?${new URLSearchParams(PAIRING)}`;
const COMMENT = 1;
const REPLY = 2;
const BAD = "Bad words about someone";
const BAD_REPLY = "A bad answer to that";
const nobody = { cookie: "", id: 0 };

const call = (path: string, init: RequestInit = {}) => app.request(`${ORIGIN}${path}`, init, env);
const get = async (path: string, who: Account) => {
  const res = await call(path, { headers: { cookie: who.cookie } });
  return { status: res.status, html: await res.text() };
};
const post = (path: string, body: string, who: Account, origin = ORIGIN) =>
  call(path, {
    method: "POST",
    headers: { cookie: who.cookie, origin, "content-type": "application/x-www-form-urlencoded" },
    body,
  });
const flag = (id: number, who = bob, reason = "abuse") =>
  post(`/ratings/posts/${id}/flag`, `reason=${reason}`, who);
const act = (action: string, id = COMMENT, who = root) =>
  post(`/admin/posts/${id}/${action}`, "", who);
const queue = async () => (await get("/admin/moderation", root)).html;
/** The card of a post on the admin page. */
const card = async (text: string) =>
  (await queue()).split("<li ").find((item) => item.includes(text)) ?? "";

async function signInAs(email: string, role = "student"): Promise<Account> {
  const res = await post("/dev/login", new URLSearchParams({ email, role }).toString(), nobody);
  const session = res.headers.getSetCookie().find((c) => c.startsWith("__Host-session="));
  const id = await db.prepare("SELECT id FROM users WHERE email = ?").bind(email).first("id");
  return { cookie: session?.split(";")[0] ?? "", id: Number(id) };
}

const insert = (id: number, who: Account, body: string, parent: number | null = null) =>
  db
    .prepare(
      `INSERT INTO posts (id, author_id, course_code, instructor, depth, parent_id, parent_depth, body)
       VALUES (?, ?, 'GEX001', 'SAMPLE, Aiko', ?, ?, ?, ?)`,
    )
    .bind(id, who.id, parent === null ? 0 : 1, parent, parent === null ? null : 0, body);
const wipe = (id: number) =>
  db.prepare("UPDATE posts SET body = '', deleted_at = 'x' WHERE id = ?").bind(id).run();
const flags = async () =>
  (await db.prepare("SELECT * FROM post_flags ORDER BY post_id, user_id").all()).results;
const open = async () =>
  (await db.prepare("SELECT post_id FROM post_flags WHERE resolved_at IS NULL").all()).results
    .length;
const quota = (who = bob) =>
  db.prepare("SELECT flags FROM write_quota WHERE user_id = ?").bind(who.id).first("flags");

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
  await db.batch(["posts", "users"].map((table) => db.prepare(`DELETE FROM ${table}`)));
  root = await signInAs("root@icu.ac.jp", "admin");
  ann = await signInAs("ann@icu.ac.jp");
  bob = await signInAs("bob@icu.ac.jp");
  pat = await signInAs("pat@icu.ac.jp", "professor");
  await db.batch([insert(COMMENT, ann, BAD), insert(REPLY, pat, BAD_REPLY, COMMENT)]);
});

describe("reporting a post", () => {
  it("takes a report of a comment and of a reply, from every role", async () => {
    for (const [id, who] of [
      [COMMENT, bob],
      [REPLY, bob],
      [COMMENT, pat],
      [COMMENT, root],
    ] as const) {
      const res = await flag(id, who, "personal_info");
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(`${PAGE}#p${COMMENT}`);
    }
    expect(await flags()).toHaveLength(4);
    expect(await flags()).toContainEqual({
      post_id: REPLY,
      user_id: bob.id,
      reason: "personal_info",
      resolved_at: null,
    });
  });

  it("is offered on the posts of others, and says when it is done", async () => {
    const forms = async (who: Account) =>
      [...(await get(PAGE, who)).html.matchAll(/action="\/ratings\/posts\/(\d+)\/flag"/g)].map(
        (m) => Number(m[1]),
      );
    expect(await forms(bob)).toEqual([COMMENT, REPLY]);
    expect(await forms(ann)).toEqual([REPLY]);
    expect(await forms(pat)).toEqual([COMMENT]);
    expect((await get(PAGE, bob)).html).not.toContain("You reported this");
    await flag(COMMENT);
    expect(await forms(bob)).toEqual([REPLY]);
    expect((await get(PAGE, bob)).html).toContain("You reported this comment");
    // Nobody else learns of the report, the writer included.
    for (const who of [ann, pat]) expect((await get(PAGE, who)).html).not.toMatch(/reported this/);
  });

  it("counts a second report of one user as the first, also over the daily limit", async () => {
    for (const reason of ["abuse", "other"]) {
      expect((await flag(COMMENT, bob, reason)).status).toBe(303);
    }
    expect(await flags()).toMatchObject([{ reason: "abuse" }]);
    expect(await quota()).toBe(1);
    await db.prepare("UPDATE write_quota SET flags = 10").run();
    expect((await flag(COMMENT)).status).toBe(303);
    const both = await Promise.all([flag(REPLY, pat), flag(REPLY, pat)]);
    expect(both.map((r) => r.status)).toEqual([303, 303]);
    expect(await flags()).toHaveLength(2);
  });

  it("answers 429 to the 11th report of a day and writes nothing", async () => {
    await flag(COMMENT);
    await db.prepare("UPDATE write_quota SET flags = 10").run();
    const res = await flag(REPLY);
    expect(res.status).toBe(429);
    expect(await res.text()).toContain("daily limit");
    expect(await flags()).toHaveLength(1);
  });

  it("refuses a post that is not visible", async () => {
    expect((await flag(99)).status).toBe(404);
    await act("hide", REPLY);
    expect((await get(PAGE, bob)).html).not.toContain(`/ratings/posts/${REPLY}/flag`);
    expect((await flag(REPLY)).status).toBe(404);
    await wipe(COMMENT);
    expect((await flag(COMMENT)).status).toBe(404);
    expect(await flags()).toEqual([]);
    expect(await quota()).toBeNull();
  });

  it("writes no report when the post is hidden between the check and the write", async () => {
    const late = {
      prepare: (sql: string) => db.prepare(sql),
      batch: async (writes: D1PreparedStatement[]) => {
        await act("hide");
        return db.batch(writes);
      },
    } as D1Database;
    await flagPost(late, bob.id, COMMENT, "abuse");
    expect(await flags()).toEqual([]);
  });

  it("refuses a form that is not ours, and a visitor who is signed out", async () => {
    const path = `/ratings/posts/${COMMENT}/flag`;
    for (const body of [
      "",
      "reason=",
      "reason=x",
      "reason=abuse&reason=abuse",
      "reason=abuse&x=1",
    ]) {
      expect((await post(path, body, bob)).status, body).toBe(400);
    }
    expect((await post(path, `reason=${"a".repeat(16 * 1024)}`, bob)).status).toBe(413);
    expect((await post("/ratings/posts/x/flag", "reason=abuse", bob)).status).toBe(400);
    expect((await flag(COMMENT, nobody)).status).toBe(401);
    expect((await post(path, "reason=abuse", bob, "https://evil.example")).status).toBe(403);
    expect(await flags()).toEqual([]);
  });

  it("is refused by the table without a listed reason", async () => {
    const refused = db
      .prepare("INSERT INTO post_flags VALUES (1, ?, 'x', NULL)")
      .bind(bob.id)
      .run();
    await expect(refused).rejects.toThrow(/CHECK/);
  });
});

describe("the admin page", () => {
  it("is for the admin only, and so is every action", async () => {
    await flag(COMMENT);
    for (const [who, page, action] of [
      [ann, 403, 403],
      [pat, 403, 403],
      [nobody, 302, 401],
    ] as const) {
      const { status, html } = await get("/admin/moderation", who);
      expect(status).toBe(page);
      expect(html).not.toMatch(/ann@icu|Bad words/);
      for (const name of ["hide", "unhide", "dismiss"]) {
        expect((await act(name, COMMENT, who)).status).toBe(action);
      }
    }
    const evil = await post(`/admin/posts/${COMMENT}/hide`, "", root, "https://evil.example");
    expect(evil.status).toBe(403);
    expect(await open()).toBe(1);
    expect((await get(PAGE, bob)).html).toContain(BAD);
  });

  it("is linked from the requests page", async () => {
    expect((await get("/admin/requests", root)).html).toContain('href="/admin/moderation"');
  });

  it("shows the reported and the hidden posts with their authors, and no other post", async () => {
    expect(await queue()).toContain("Nothing to review");
    await db.batch([insert(3, bob, "A calm comment"), insert(4, bob, "Removed later")]);
    await flag(4, ann);
    await wipe(4);
    await flag(COMMENT);
    await flag(COMMENT, pat, "personal_info");
    await act("hide", REPLY);
    const comment = await card(BAD);
    expect(comment).toContain("ann@icu.ac.jp");
    expect(comment).toContain("2 reports");
    expect(comment).toContain("GEX001, SAMPLE, Aiko");
    expect(comment).toMatch(/insult/i);
    expect(comment).toMatch(/personal information/i);
    expect(await card(BAD_REPLY)).toContain("pat@icu.ac.jp");
    const main = /<main.*<\/main>/s.exec(await queue())?.[0] ?? "";
    expect(main.match(/<li /g)).toHaveLength(2);
    // Bob and Pat reported, and Bob wrote a post that nobody reported.
    expect(main).not.toMatch(/bob@icu|A calm comment/);
    expect(comment).not.toContain("pat@icu.ac.jp");
  });

  it("shows markup as plain text", async () => {
    await insert(3, ann, `<script>alert(1)</script>`).run();
    await flag(3);
    expect(await queue()).toContain("&lt;script&gt;alert(1)");
    expect(await queue()).not.toContain("<script>alert");
  });

  it("lists 50 reported posts, those with the most reports first", async () => {
    const ids = Array.from({ length: 51 }, (_, i) => 100 + i);
    await db.batch(ids.map((id) => insert(id, ann, `post ${id}.`)));
    await db.batch(
      ids.map((id) =>
        db.prepare("INSERT INTO post_flags VALUES (?, ?, 'other', NULL)").bind(id, bob.id),
      ),
    );
    await flag(150, pat);
    const shown = [...(await queue()).matchAll(/post (\d+)\./g)].map((m) => Number(m[1]));
    expect(shown).toHaveLength(50);
    expect(shown[0]).toBe(150);
  });

  it("lists the 50 posts that were hidden last, newest first, and none that its author removed", async () => {
    const ids = Array.from({ length: 52 }, (_, i) => 100 + i);
    await db.batch(ids.map((id) => insert(id, ann, `post ${id}.`)));
    await db.prepare("UPDATE posts SET hidden_at = 'day ' || id WHERE id >= 100").run();
    await wipe(151);
    const cards = (await queue()).split("<li ").filter((item) => item.includes("ann@icu.ac.jp"));
    const shown = cards.map((item) => Number(/post (\d+)\./.exec(item)?.[1]));
    expect(shown).toEqual(Array.from({ length: 50 }, (_, i) => 150 - i));
  });
});

describe("hide, unhide and dismiss", () => {
  it("takes the text of a hidden post out of every public answer, and brings it back", async () => {
    const paths = [
      PAGE,
      "/ratings",
      "/ratings/course/GEX001?term=2026A",
      `/ratings/professor?${new URLSearchParams({ name: PAIRING.name, term: "2026A" })}`,
    ];
    const seen = async () => {
      let all = "";
      for (const who of [ann, bob, pat, root, nobody]) {
        for (const path of paths) all += (await get(path, who)).html;
        const reply = new URLSearchParams({ user: String(who.id), body: "Why?" }).toString();
        for (const id of [COMMENT, REPLY]) {
          for (const [action, body] of [
            ["reply", reply],
            ["flag", "reason=abuse"],
          ] as const) {
            all += await (await post(`/ratings/posts/${id}/${action}`, body, who)).text();
          }
        }
      }
      return all;
    };
    await flag(COMMENT);
    for (const id of [COMMENT, REPLY]) {
      const res = await act("hide", id);
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe("/admin/moderation");
    }
    const hidden = await seen();
    expect(hidden).toContain("Hidden by the admin");
    expect(hidden).not.toContain(BAD);
    expect(hidden).not.toContain(BAD_REPLY);
    expect(hidden).not.toMatch(/(ann|bob|pat)@icu/);
    expect(await flags()).toHaveLength(1);
    for (const id of [COMMENT, REPLY]) expect((await act("unhide", id)).status).toBe(303);
    const { html } = await get(PAGE, bob);
    expect(html).toContain(BAD);
    expect(html).toContain(BAD_REPLY);
    expect(await queue()).toContain("Nothing to review"); // hiding settled the report
  });

  it("refuses a reply to a hidden comment", async () => {
    await act("hide");
    const body = new URLSearchParams({ user: String(bob.id), body: "Why?" }).toString();
    expect((await post(`/ratings/posts/${COMMENT}/reply`, body, bob)).status).toBe(404);
  });

  it("keeps a dismissed post visible, and the same user cannot report it again", async () => {
    await flag(COMMENT);
    await flag(REPLY);
    expect((await act("dismiss")).status).toBe(303);
    expect((await get(PAGE, ann)).html).toContain(BAD);
    expect((await flag(COMMENT)).status).toBe(303);
    expect(await card(BAD)).toBe("");
    expect(await card(BAD_REPLY)).not.toBe(""); // the other report still waits
    await act("unhide", REPLY); // from an old page
    expect(await card(BAD_REPLY)).not.toBe("");
    await flag(COMMENT, pat);
    expect(await card(BAD)).toContain("1 report");
  });

  it("offers what fits the state of the post", async () => {
    const offered = async () =>
      [...(await card(BAD)).matchAll(/action="\/admin\/posts\/1\/(\w+)"/g)].map((m) => m[1]);
    await flag(COMMENT);
    expect(await offered()).toEqual(["hide", "dismiss"]);
    await act("hide");
    expect(await offered()).toEqual(["unhide"]);
  });

  it("answers 404 for a post that does not exist or was removed, and for another action", async () => {
    await wipe(COMMENT);
    for (const action of ["hide", "unhide", "dismiss"]) {
      for (const id of [COMMENT, 99]) expect((await act(action, id)).status).toBe(404);
    }
    expect((await act("delete", REPLY)).status).toBe(404);
    expect((await post("/admin/posts/x/hide", "", root)).status).toBe(404);
    const { results } = await db.prepare("SELECT hidden_at FROM posts").all();
    expect(results).toEqual([{ hidden_at: null }, { hidden_at: null }]);
  });
});
