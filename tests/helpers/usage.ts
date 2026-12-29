import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import type { Bindings } from "../../src/env";
import app from "../../src/index";
import type { Course } from "../../src/timetable/catalog";
import { canAdd } from "../../src/timetable/plan";
import { OFFICIAL, timeRows } from "../../src/timetable/schedule";
import { timetablePage } from "../../src/views/timetable";
import { fixtureAssets } from "./assets";
import { createTestDb, noLimit } from "./db";
import { countRows, type Use } from "./rows";

const ORIGIN = "http://localhost:8787";
const TERM = "2026A";
const FIXTURES = "tests/fixtures/catalog";

/** The first `n` courses that fit in one plan. */
function pickCourses(all: Course[], n: number): Course[] {
  const plan: Course[] = [];
  for (const c of all) {
    if (plan.length < n && c.slots.length > 0 && canAdd(plan, c, OFFICIAL).ok) plan.push(c);
  }
  if (plan.length < n) throw new Error(`only ${plan.length} of ${n} courses fit together`);
  return plan;
}

/** Other people's data, so a query that scans a whole table shows in the counts. */
async function fill(db: D1Database) {
  const users = "WITH RECURSIVE n(i) AS (SELECT 1001 UNION ALL SELECT i + 1 FROM n WHERE i < 1100)";
  const list = (item: string) =>
    `(SELECT json_group_array(${item}) FROM json_each('[1,2,3,4,5,6,7,8]'))`;
  const entry = `json_object('code', 'C' || value, 'title', 'T', 'credits', 3, 'creditsCounted', json('true'), 'result', 'passed')`;
  await db.batch(
    [
      `${users} INSERT INTO users (id, email, google_sub) SELECT i, 'u' || i || '@icu.ac.jp', 'sub' || i FROM n`,
      `${users} INSERT INTO plans (user_id, term, slot, updated_at, course_ids) SELECT i, '${TERM}', 1, 'x', ${list("'c' || value")} FROM n`,
      `${users} INSERT INTO record_terms (user_id, term, updated_at, entries) SELECT i, '2025A', 'x', ${list(entry)} FROM n`,
      // Ten ratings of each of ten classes by one instructor.
      `${users} INSERT INTO ratings SELECT i, CASE WHEN i % 10 THEN 'C' || i % 10 ELSE 'GEX001' END, 'SAMPLE, Aiko', 8, 7, 4 FROM n`,
      // Another instructor: three pages of comments on one class, one comment on each of 50 others, ten replies.
      `${users} INSERT INTO posts (id, author_id, course_code, instructor, depth, body)
       SELECT i, i, CASE WHEN i % 2 THEN 'C' || i ELSE 'TALK1' END, 'TALK, Taro', 0, 'text' FROM n`,
      `INSERT INTO posts (id, author_id, course_code, instructor, depth, parent_id, parent_depth, body)
       SELECT i + 1000, i, course_code, instructor, 1, id, 0, 'text' FROM
         (SELECT value AS i FROM json_each('[1001,1002,1003,1004,1005,1006,1007,1008,1009,1010]')), posts WHERE id = 1002`,
      // Two reports of each of the other fifty posts, and ten hidden posts.
      `INSERT INTO post_flags (post_id, user_id, reason)
       SELECT id, 1001, 'other' FROM posts WHERE course_code <> 'TALK1' UNION ALL
       SELECT id, 1002, 'other' FROM posts WHERE course_code <> 'TALK1'`,
      `INSERT INTO posts (id, author_id, course_code, instructor, depth, body, hidden_at)
       SELECT id + 2000, id, 'HIDE1', 'HIDE, Hana', 0, 'text', 'x' FROM users WHERE id <= 1010`,
      `INSERT INTO professor_requests (user_id) SELECT id FROM users WHERE id <= 1005`,
      // A decided and a waiting report from each of them.
      `INSERT INTO course_reports (user_id, term, course_id, course_code, kind, detail, status)
       SELECT id, '${TERM}', '30001', 'GEX001', 'room', 'text', 'accepted' FROM users UNION ALL
       SELECT id, '${TERM}', '30001', 'GEX001', 'room', 'text', 'open' FROM users`,
    ].map((sql) => db.prepare(sql)),
  );
}

/** Runs every user action once against a real local D1 and reports what each one cost. */
export async function measureActions() {
  const { db, dispose } = await createTestDb();
  try {
    await fill(db);
    const use: Use = { requests: 0, read: 0, written: 0 };
    const env: Bindings = {
      DB: countRows(db, use),
      ASSETS: fixtureAssets(FIXTURES),
      SESSION_SECRET: "test-secret-test-secret-test-secret",
      WRITES: noLimit,
      GOOGLE_CLIENT_ID: "client-1",
      GOOGLE_CLIENT_SECRET: "client-secret-1",
      ICU_EMAIL_DOMAIN: "icu.ac.jp",
      ADMIN_EMAIL: "admin@icu.ac.jp",
    };
    const actions: Record<string, Use> = {};
    const send = async (method: string, path: string, who: string, body?: unknown) => {
      use.requests++;
      const form = body instanceof URLSearchParams;
      const res = await app.request(
        `${ORIGIN}${path}`,
        {
          method,
          headers: {
            cookie: who,
            origin: ORIGIN,
            "content-type": form ? "application/x-www-form-urlencoded" : "application/json",
          },
          body: body === undefined ? undefined : form ? body.toString() : JSON.stringify(body),
        },
        env,
      );
      // A refused action would look cheap, so it stops the measurement.
      if (res.status >= 400)
        throw new Error(`${method} ${path}: ${res.status} ${(await res.text()).slice(0, 200)}`);
      return res;
    };
    /** Runs `fn` and files what it used under `name`. */
    const action = async <T>(name: string, fn: () => Promise<T>) => {
      const before = { ...use };
      const result = await fn();
      actions[name] = {
        requests: use.requests - before.requests,
        read: use.read - before.read,
        written: use.written - before.written,
      };
      return result;
    };
    /** The real sign-in, with only Google's token answer made up. Returns the session cookie. */
    const signIn = async (email: string) => {
      const cookie = (res: Response, name: string) => {
        const found = res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
        if (!found) throw new Error(`sign-in set no ${name} cookie`);
        return found.split(";")[0] ?? "";
      };
      const login = await send("GET", "/auth/login", "");
      const asked = new URL(login.headers.get("location") ?? "").searchParams;
      const claims = {
        iss: "https://accounts.google.com",
        aud: env.GOOGLE_CLIENT_ID,
        exp: Math.floor(Date.now() / 1000) + 300,
        nonce: asked.get("nonce"),
        email,
        email_verified: true,
        hd: env.ICU_EMAIL_DOMAIN,
        sub: `google:${email}`,
      };
      const token = `e30.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;
      const realFetch = globalThis.fetch;
      globalThis.fetch = async () => Response.json({ id_token: token });
      try {
        const path = `/auth/callback?code=abc&state=${asked.get("state")}`;
        return cookie(await send("GET", path, cookie(login, "__Host-oauth")), "__Host-session");
      } finally {
        globalThis.fetch = realFetch;
      }
    };
    const idOf = async (email: string) =>
      Number(
        (
          await db
            .prepare("SELECT id FROM users WHERE email = ?")
            .bind(email)
            .first<{ id: number }>()
        )?.id,
      );

    const ann = await action("sign in, first time", () => signIn("ann@icu.ac.jp"));
    await action("sign in again", () => signIn("ann@icu.ac.jp"));
    const annId = await idOf("ann@icu.ac.jp");

    const catalog = JSON.parse(readFileSync(`${FIXTURES}/${TERM}.json`, "utf8")) as {
      courses: Course[];
    };
    const ids = pickCourses(catalog.courses, 8).map((c) => c.id);
    const base: Record<number, string> = {}; // slot -> the save time the page builds on
    const save = async (slot: number, courseIds: string[]) => {
      const body = { name: "", courseIds, position: 0, base: base[slot] ?? null };
      const res = await send("PUT", `/api/plans/${TERM}/${slot}`, ann, body);
      base[slot] = ((await res.json()) as { updatedAt: string }).updatedAt;
    };
    // The page itself is a static file. This is the one call it makes.
    const visit = (who: string) => send("GET", "/api/me", who);
    await action("journey: guest plans", () => visit(""));
    // The most the page sends at a steady pace: tests/client-plans.test.ts holds it to 4 saves.
    await action("journey: signed-in student builds one 8-course plan", async () => {
      await action("open the timetable, signed in", () => visit(ann));
      for (const n of [1, 2, 3, 8])
        await action(`save a plan after adding course ${n}`, () => save(1, ids.slice(0, n)));
    });
    await action("save an 8-course plan again, nothing changed", () => save(1, ids));
    await action("remove one of 8 courses", () => save(1, ids.slice(0, 7)));
    await save(1, ids);
    await save(2, ids);
    await save(3, ids);
    await action("load 3 plans of 8 courses", () => send("GET", "/api/plans", ann));
    await action("delete an 8-course plan", () =>
      send("DELETE", `/api/plans/${TERM}/3?base=${encodeURIComponent(base[3] ?? "")}`, ann),
    );

    const recordForm = async (intent: "save" | "delete", title = "Sample course") => {
      const stored = await db
        .prepare("SELECT updated_at FROM record_terms WHERE user_id = ? AND term = ?")
        .bind(annId, "2025A")
        .first<{ updated_at: string }>();
      const form = new URLSearchParams({
        user: `${annId}`,
        base: stored?.updated_at ?? "",
        intent,
      });
      for (let i = 0; i < 8; i++) {
        form.append(`code.${i}`, `GEX00${i}`);
        form.append(`title.${i}`, title);
        form.append(`credits.${i}`, "3");
        form.append(`counted.${i}`, "on");
        form.append(`result.${i}`, "passed");
      }
      return form;
    };
    const saveRecord = async (title?: string) =>
      send("POST", "/records/2025A", ann, await recordForm("save", title));
    await action("save a new record term of 8 courses", () => saveRecord());
    await action("save that record term again, nothing changed", () => saveRecord());
    await action("change a course of that record term", () => saveRecord("Another title"));
    await action("open the records page, 1 term", () => send("GET", "/records", ann));
    await action("open a term to edit", () => send("GET", "/records/2025A", ann));
    await action("fill a new term from a plan", () => send("GET", `/records/${TERM}?from=1`, ann));
    await action("delete a record term", async () =>
      send("POST", "/records/2025A", ann, await recordForm("delete")),
    );

    const pairing = { code: "GEX001", name: "SAMPLE, Aiko", term: TERM };
    const own = { ...pairing, user: String(await idOf("ann@icu.ac.jp")) };
    const rate = (teaching: string) => {
      const form = { ...own, teaching, attitude: "7", difficulty: "4" };
      return send("POST", "/ratings/pairing", ann, new URLSearchParams(form));
    };
    await action("rate a class with 10 ratings", () => rate("9"));
    await action("change that rating", () => rate("8"));
    await action("delete that rating", () =>
      send("POST", "/ratings/pairing/delete", ann, new URLSearchParams(own)),
    );

    const talk = { code: "TALK1", name: "TALK, Taro" };
    const newest = async () =>
      db.prepare("SELECT id FROM posts WHERE author_id = ?").bind(annId).first<number>("id");
    await action("comment on a class with 50 comments", () =>
      send(
        "POST",
        "/ratings/comments",
        ann,
        new URLSearchParams({ ...talk, user: own.user, body: "text" }),
      ),
    );
    const comment = `/ratings/posts/${await newest()}`;
    await action("reply to a comment", () =>
      send("POST", `${comment}/reply`, ann, new URLSearchParams({ user: own.user, body: "text" })),
    );
    await action("delete a comment", () =>
      send("POST", `${comment}/delete`, ann, new URLSearchParams({ user: own.user })),
    );

    await action("open the professor page", () => send("GET", "/professor", ann));
    await action("ask for the professor role", () =>
      send(
        "POST",
        "/professor/request",
        ann,
        new URLSearchParams({ note: "faculty page", user: String(annId) }),
      ),
    );
    const admin = await signIn(env.ADMIN_EMAIL);
    await action("admin: list 6 requests", () => send("GET", "/admin/requests", admin));
    // Not Ann: she opens the pages below as a student.
    await action("admin: approve a request", () =>
      send("POST", "/admin/requests/1001/approve", admin),
    );
    // Ids are random, and a search in an index reads one row more when a higher id follows. The highest
    // id for Pat keeps the counts the same on every run.
    const patId = String(Number.MAX_SAFE_INTEGER);
    await db
      .prepare(
        "INSERT INTO users (id, email, google_sub, role) VALUES (?1, 'pat@icu.ac.jp', 'google:pat@icu.ac.jp', 'professor')",
      )
      .bind(patId)
      .run();
    const pat = await signIn("pat@icu.ac.jp");
    const setName = (name: string) => {
      const form = new URLSearchParams({ name, term: TERM });
      return send("POST", `/admin/professors/${patId}/name`, admin, form);
    };
    await action("admin: link a professor to a name", () => setName("SAMPLE, Ben"));
    await action("reply under a name", () => {
      const form = new URLSearchParams({ user: patId, body: "text", showName: "yes" });
      return send("POST", "/ratings/posts/1003/reply", pat, form);
    });
    await action("open a class with 50 comments as a professor", () =>
      send("GET", `/ratings/pairing?${new URLSearchParams(talk)}`, pat),
    );
    await action("admin: remove a name shown on 1 reply", () => setName(""));
    await action("report a comment", () =>
      send("POST", "/ratings/posts/1002/flag", pat, new URLSearchParams({ reason: "abuse" })),
    );
    await action("admin: hide a post with 2 reports", () =>
      send("POST", "/admin/posts/1003/hide", admin),
    );
    await action("admin: show it again", () => send("POST", "/admin/posts/1003/unhide", admin));
    await action("admin: dismiss 2 reports", () =>
      send("POST", "/admin/posts/1005/dismiss", admin),
    );
    // By the admin: deleting Ann's account below is measured without reports of her own, and one more
    // account would change what the pages that list accounts read.
    const reportPath = `/reports/new?term=${TERM}&id=30001`;
    await action("open the report form", () => send("GET", reportPath, admin));
    await action("report a course change", () => {
      const form = new URLSearchParams({ term: TERM, id: "30001", kind: "room", detail: "text" });
      return send("POST", "/reports", admin, form);
    });
    await action("admin: accept a course report", () =>
      send("POST", "/admin/course-reports/101/accept", admin),
    );
    const two = (n: number) => String(n).padStart(2, "0");
    const clock = (m: number) => `${two(Math.floor(m / 60))}:${two(m % 60)}`;
    const times = new URLSearchParams(
      timeRows(OFFICIAL).flatMap((r) => {
        const key = `${r.super ? "s" : "n"}${r.period}`;
        return [
          [`${key}_start`, clock(r.start)],
          [`${key}_end`, clock(r.end)],
        ];
      }),
    );
    await action("admin: save period times", () => send("POST", "/admin/times", admin, times));
    await action("open the timetable, edited period times", () => visit(""));
    await action("change an 8-course plan, edited period times", () => save(1, ids.slice(1)));
    await action("admin: back to official times", () =>
      send("POST", "/admin/times/reset", admin, new URLSearchParams({ confirm: "yes" })),
    );

    const pages: Record<string, string> = { "/timetable": String(timetablePage()) };
    const open = async (path: string, who: string) => {
      pages[path] = await action(`open ${path}`, async () => (await send("GET", path, who)).text());
    };
    await action("open / as a guest", () => send("GET", "/", ""));
    const paths = [
      "/",
      "/account",
      "/records",
      "/records/2025A",
      "/professor",
      "/ratings",
      `/ratings/course/${pairing.code}?term=${TERM}`,
      `/ratings/professor?${new URLSearchParams({ name: pairing.name, term: TERM })}`,
      `/ratings/pairing?${new URLSearchParams(pairing)}`,
      `/ratings/course/${talk.code}`,
      `/ratings/professor?${new URLSearchParams({ name: talk.name })}`,
      `/ratings/pairing?${new URLSearchParams(talk)}`,
      "/privacy",
    ];
    for (const p of paths) await open(p, ann);
    for (const p of [
      "/admin",
      "/admin/requests",
      "/admin/professors",
      "/admin/times",
      "/admin/moderation",
    ])
      await open(p, admin);
    await open("/admin/course-reports", admin);
    await action("delete an account", () =>
      send("POST", "/account/delete", ann, new URLSearchParams({ user: own.user, confirm: "yes" })),
    );
    return { actions, pages };
  } finally {
    await dispose();
  }
}

/** Gzip bytes of the scripts and styles a page loads, from the last build. */
export function weigh(html: string) {
  const size = (pattern: RegExp) =>
    [...html.matchAll(pattern)].reduce(
      (sum, m) => sum + gzipSync(readFileSync(`public${m[1]}`)).length,
      0,
    );
  return {
    script: size(/<script[^>]* src="([^"]+)"/g),
    style: size(/<link rel="stylesheet" href="([^"]+)"/g),
    html: gzipSync(html).length,
  };
}
