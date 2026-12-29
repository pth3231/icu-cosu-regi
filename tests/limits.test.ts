// What the app may cost. Lower a limit when a change makes something cheaper; raising one needs a reason.
// `npm run measure` prints the current numbers.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Use } from "./helpers/rows";
import { buildInto, measureActions, weigh } from "./helpers/usage";

// D1 rows per action: [read, written]. The free plan has 5 million and 100,000 a day.
const ROWS: Record<string, [number, number]> = {
  "sign in, first time": [2, 3],
  "sign in again": [1, 0],
  "journey: guest plans": [1, 0],
  "open the timetable, signed in": [3, 0],
  "save a plan after adding course 1": [4, 2],
  "save a plan after adding course 2": [5, 1],
  "save a plan after adding course 3": [5, 1],
  "save a plan after adding course 8": [5, 1],
  "journey: signed-in student builds one 8-course plan": [22, 5],
  "save an 8-course plan again, nothing changed": [3, 0],
  "remove one of 8 courses": [5, 1],
  "load 3 plans of 8 courses": [5, 0],
  "delete an 8-course plan": [3, 1],
  "save a new record term of 8 courses": [4, 1],
  "save that record term again, nothing changed": [2, 0],
  "change a course of that record term": [4, 1],
  "open the records page, 1 term": [4, 0],
  "open a term to edit": [2, 0],
  "fill a new term from a plan": [4, 0],
  "delete a record term": [5, 1],
  "rate a class with 10 ratings": [17, 5],
  "change that rating": [20, 2],
  "delete that rating": [12, 1],
  // 1 for each comment before it, to lead back to the right page. The post and its indexes are 6 written.
  "comment on a class with 50 comments": [60, 7],
  "reply to a comment": [62, 7],
  "delete a comment": [58, 1],
  "open the professor page": [2, 0],
  "ask for the professor role": [4, 1],
  "admin: list 6 requests": [19, 0],
  "admin: approve a request": [6, 2],
  "admin: link a professor to a name": [5, 2],
  "reply under a name": [15, 7],
  "open a class with 50 comments as a professor": [65, 0], // as a student below, and the linked name
  "admin: remove a name shown on 1 reply": [4, 2],
  "report a comment": [61, 4], // on a class with 50 comments
  "admin: hide a post with 2 reports": [10, 4],
  "admin: show it again": [3, 2],
  "admin: dismiss 2 reports": [9, 2],
  "admin: save period times": [4, 22],
  "open the timetable, edited period times": [11, 0],
  "change an 8-course plan, edited period times": [15, 1],
  "admin: back to official times": [1, 11],
  "admin: save graduation rules": [1, 1],
  "open / as a guest": [0, 0],
  "open /": [0, 0],
  "open /account": [1, 0],
  "open /records": [3, 0],
  "open /records/2025A": [1, 0],
  "open /graduation": [3, 0],
  "open /professor": [2, 0],
  "open /ratings": [1, 0],
  "open /ratings/course/GEX001?term=2026A": [11, 0], // 1 for each of the 10 ratings
  "open /ratings/professor?name=SAMPLE%2C+Aiko&term=2026A": [101, 0], // 1 for each of the 100 ratings
  "open /ratings/pairing?code=GEX001&name=SAMPLE%2C+Aiko&term=2026A": [11, 0],
  "open /ratings/course/TALK1": [6, 0],
  "open /ratings/professor?name=TALK%2C+Taro": [106, 0], // 2 for each of the 51 courses with comments
  "open /ratings/pairing?code=TALK1&name=TALK%2C+Taro": [64, 0], // 21 of the 50 comments and 10 replies
  "open /privacy": [0, 0],
  "open /admin/requests": [17, 0],
  "open /admin/professors": [106, 0], // 1 for each of the 102 accounts
  "open /admin/times": [2, 0],
  "open /admin/rules": [3, 0],
  "open /admin/rules/2025": [3, 0],
  "open /admin/moderation": [484, 0], // 51 posts with about 100 reports, and 10 hidden posts
};

// Worker requests for one plan, from opening the page to the last save.
const REQUESTS: Record<string, number> = {
  "journey: guest plans": 1,
  "journey: signed-in student builds one 8-course plan": 5,
};

// Gzip bytes a page loads, with up to 0.1 KB to spare: compressed sizes differ a little between computers.
const STYLE = 8_750;
const SCRIPT: Record<string, number> = { "/timetable": 20_750, "/graduation": 5_650 }; // no script on any other page
const MAJORS_SCRIPT = 2_100; // loaded after the page, and only when there are majors

let actions: Record<string, Use>;
let pages: Record<string, string>;
let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "limits-"));
  buildInto(dir); // CI runs the tests before the build, so public/ may be empty or old
  ({ actions, pages } = await measureActions());
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("D1 rows", () => {
  it("has a limit for every measured action", () => {
    expect(Object.keys(actions).sort()).toEqual(Object.keys(ROWS).sort());
  });

  it.each(Object.entries(ROWS))("%s", (name, [read, written]) => {
    expect(actions[name]?.read).toBeLessThanOrEqual(read);
    expect(actions[name]?.written).toBeLessThanOrEqual(written);
  });
});

describe("Worker requests", () => {
  it.each(Object.entries(REQUESTS))("%s", (name, most) => {
    expect(actions[name]?.requests).toBeLessThanOrEqual(most);
  });
});

describe("page size", () => {
  it("finds the files a page loads", () => {
    // Otherwise a page would pass every limit with 0 bytes.
    expect(weigh(pages["/timetable"] ?? "", dir).script).toBeGreaterThan(1000);
    expect(weigh(pages["/timetable"] ?? "", dir).style).toBeGreaterThan(1000);
  });

  it("takes styles from the app source only", () => {
    // This file names a class the app does not use. Text outside src must not change the stylesheet.
    const [, name = ""] = /href="(\/assets\/[^"]+\.css)"/.exec(pages["/"] ?? "") ?? [];
    const css = readFileSync(join(dir, name), "utf8");
    expect(css).not.toContain("mt-\\[1234px\\]"); // mt-[1234px]
    expect(css).toContain(".text-ink-soft");
  });

  it("stays within the limits", () => {
    for (const [path, html] of Object.entries(pages)) {
      const { script, style } = weigh(html, dir);
      expect(script, `script on ${path}`).toBeLessThanOrEqual(SCRIPT[path] ?? 0);
      expect(style, `style on ${path}`).toBeLessThanOrEqual(STYLE);
    }
    const [, majors = ""] = /data-majors="([^"]+)"/.exec(pages["/timetable"] ?? "") ?? [];
    expect(gzipSync(readFileSync(join(dir, majors))).length).toBeLessThanOrEqual(MAJORS_SCRIPT);
  });
});
