import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Bindings } from "../src/env";
import app from "../src/index";
import { noAssets } from "./helpers/assets";
import { createTestDb, noLimit } from "./helpers/db";
import { devSignIn } from "./helpers/sign-in";

let db: D1Database;
let dispose: () => Promise<void>;
let env: Bindings;

const ORIGIN = "http://localhost:8787";
const get = (path: string, cookie = "") =>
  app.request(`${ORIGIN}${path}`, { headers: { cookie } }, env);
const signInAs = async (role: string) => (await devSignIn(env, `${role}@icu.ac.jp`, role)).cookie;
const home = async () => (await get("/admin", await signInAs("admin"))).text();
/** Read from the routes, so a new admin page is tested without a change here. */
const pages = [
  ...new Set(
    app.routes.filter((r) => r.method === "GET" && r.path.startsWith("/admin/")).map((r) => r.path),
  ),
];
/** The text of the link to `path` on the admin page, without its markup. */
const linkText = (html: string, path: string) =>
  new RegExp(`<a href="${path}"[^>]*>(.*?)</a>`, "s")
    .exec(/<main[^>]*>(.*?)<\/main>/s.exec(html)?.[1] ?? "")?.[1]
    ?.replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

beforeAll(async () => {
  ({ db, dispose } = await createTestDb());
  env = {
    DB: db,
    SESSION_SECRET: "test-secret-test-secret-test-secret",
    WRITES: noLimit,
    ASSETS: noAssets,
    ADMIN_EMAIL: "",
    ENVIRONMENT: "dev",
  } as Bindings;
});
afterAll(() => dispose());

describe("GET /admin", () => {
  it("is opened by the admin only, and refuses others as the other admin pages do", async () => {
    const guest = await get("/admin");
    expect(guest.status).toBe(302);
    expect(guest.headers.get("location")).toBe((await get("/admin/times")).headers.get("location"));
    for (const role of ["student", "professor"]) {
      const cookie = await signInAs(role);
      const res = await get("/admin", cookie);
      expect(res.status).toBe(403);
      expect(await res.text()).toBe(await (await get("/admin/times", cookie)).text());
    }
    const res = await get("/admin", await signInAs("admin"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("links every admin page", async () => {
    expect(pages.length).toBeGreaterThanOrEqual(5);
    const html = await home();
    for (const path of pages) expect(linkText(html, path), path).toBeTruthy();
  });

  it("is where the navigation leads, and where each admin page leads back to", async () => {
    const admin = await signInAs("admin");
    const html = await home();
    expect(html.match(/<a href="\/admin"[^>]*aria-current="page"/g)).toHaveLength(2);
    expect(html).not.toContain("Requests"); // the old name of the link, also in its icon
    for (const path of pages) {
      const page = await (await get(path, admin)).text();
      expect(page, path).toMatch(/<a href="\/admin" [^>]*>Admin tools<\/a>/);
    }
    expect(await (await get("/", admin)).text()).toMatch(
      /<a href="\/admin" [^>]*>Admin tools<\/a>/,
    );
  });

  it("counts nothing when nothing waits", async () => {
    const html = await home();
    expect(linkText(html, "/admin/requests")).toBe("Professor requests 0 waiting");
    expect(linkText(html, "/admin/moderation")).toBe("Reported comments 0 waiting");
    expect(linkText(html, "/admin/course-reports")).toBe("Course reports 0 waiting");
  });

  it("counts what waits for the admin", async () => {
    await db.batch(
      [
        `INSERT INTO users (id, email, google_sub)
         SELECT value, value || '@icu.ac.jp', 'sub' || value FROM json_each('[1,2,3,4]')`,
        "INSERT INTO professor_requests (user_id, status) VALUES (1, 'pending'), (2, 'pending'), (3, 'approved')",
        // Post 1: two open reports. 2: dismissed. 3: hidden. 4: removed by its author. 5: a reply.
        `INSERT INTO posts (id, author_id, course_code, instructor, depth, body, hidden_at, deleted_at) VALUES
           (1, 1, 'A', 'B', 0, 'x', NULL, NULL), (2, 1, 'A', 'B', 0, 'x', NULL, NULL),
           (3, 1, 'A', 'B', 0, 'x', 'x', NULL), (4, 1, 'A', 'B', 0, '', NULL, 'x')`,
        `INSERT INTO posts (id, author_id, course_code, instructor, depth, parent_id, parent_depth, body)
         VALUES (5, 2, 'A', 'B', 1, 1, 0, 'x')`,
        `INSERT INTO post_flags VALUES (1, 2, 'other', NULL), (1, 3, 'other', NULL), (2, 2, 'other', 'x'),
           (3, 2, 'other', NULL), (4, 2, 'other', NULL), (5, 3, 'other', NULL)`,
        `INSERT INTO course_reports (user_id, term, course_id, course_code, kind, detail, status) VALUES
           (1, '2026A', '1', 'A', 'room', 'x', 'open'), (2, '2026A', '1', 'A', 'room', 'x', 'open'),
           (3, '2026A', '1', 'A', 'room', 'x', 'open'), (4, '2026A', '1', 'A', 'room', 'x', 'accepted')`,
      ].map((sql) => db.prepare(sql)),
    );
    const html = await home();
    expect(linkText(html, "/admin/requests")).toBe("Professor requests 2 waiting");
    expect(linkText(html, "/admin/moderation")).toBe("Reported comments 2 waiting");
    expect(linkText(html, "/admin/course-reports")).toBe("Course reports 3 waiting");
  });
});
