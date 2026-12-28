import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { savePlan } from "../src/db/plans";
import { listRecords, saveTerm as saveTermOn } from "../src/db/records";
import type { Bindings } from "../src/env";
import app from "../src/index";
import type { Entry } from "../src/records/rules";
import { currentTerm, jstDate } from "../src/timetable/terms";
import { fixtureAssets } from "./helpers/assets";
import { createTestDb, noLimit } from "./helpers/db";

let db: D1Database;
let dispose: () => Promise<void>;
let env: Bindings;
let ann = { cookie: "", id: 0 };

const ORIGIN = "http://localhost:8787";
const FORM = "application/x-www-form-urlencoded";
const call = (path: string, init: RequestInit = {}) => app.request(`${ORIGIN}${path}`, init, env);
const post = (
  path: string,
  cookie: string,
  fields: Record<string, string>,
  headers: Record<string, string> = {},
) =>
  call(path, {
    method: "POST",
    headers: { cookie, origin: ORIGIN, "content-type": FORM, ...headers },
    body: new URLSearchParams(fields).toString(),
  });
const get = (path: string, cookie = ann.cookie) => call(path, { headers: { cookie } });

async function signInAs(email: string, role = "student") {
  const res = await post("/dev/login", "", { email, role });
  const cookie =
    (res.headers.getSetCookie().find((c) => c.startsWith("__Host-session=")) ?? "").split(";")[0] ??
    "";
  const row = await db.prepare("SELECT id FROM users WHERE email = ?").bind(email).first("id");
  return { cookie, id: Number(row) };
}

const entry = (over: Partial<Entry> = {}): Entry => ({
  code: "GEX001",
  title: "Sample course",
  credits: 3,
  creditsCounted: true,
  result: "passed",
  ...over,
});
const row = (n: number, over: Record<string, string> = {}) => {
  const fields = { code: "GEX001", title: "Sample course", credits: "3", result: "passed" };
  return Object.fromEntries(
    Object.entries({ ...fields, counted: "on", ...over }).map(([k, v]) => [`${k}.${n}`, v]),
  );
};
/** The fields every save sends; `base` is empty for a term without a record. */
const head = (over: Record<string, string> = {}) => ({
  user: String(ann.id),
  base: "",
  intent: "save",
  ...over,
});
const baseOf = async (term: string, userId = ann.id) =>
  (await listRecords(db, userId)).find((t) => t.term === term)?.updatedAt ?? "";
const saved = async (userId = ann.id) =>
  (await listRecords(db, userId)).map(({ term, entries }) => ({ term, entries }));

/** Stores a term over whatever is there. */
const saveTerm = async (term: string, entries: Entry[]) =>
  saveTermOn(db, ann.id, term, entries, await baseOf(term));

const plan = (term: string, slot: number, courseIds: string[], name = "", userId = ann.id) =>
  savePlan(db, userId, term, slot, name, courseIds, null);

const now = currentTerm(jstDate(Date.now()));
const thisYear = Number(now.slice(0, 4));
const future = `${thisYear + 1}S`;

beforeAll(async () => {
  ({ db, dispose } = await createTestDb());
  env = {
    DB: db,
    ASSETS: fixtureAssets("tests/fixtures/catalog"),
    SESSION_SECRET: "test-secret-test-secret-test-secret",
    WRITES: noLimit,
    ENVIRONMENT: "dev",
  } as Bindings;
});
afterAll(() => dispose());
beforeEach(async () => {
  await db.prepare("DELETE FROM users").run();
  ann = await signInAs("ann@icu.ac.jp");
});

describe("who may use records", () => {
  it("sends a signed-out visitor to sign in", async () => {
    for (const path of ["/records", "/records/2020S", "/records/open?year=2020&season=S"]) {
      const res = await call(path);
      expect(res.status, path).toBe(302);
      expect(res.headers.get("location")).toBe("/auth/login");
    }
  });

  it("refuses a save without a session, or from a deleted account", async () => {
    expect((await post("/records/2020S", "", { ...head(), ...row(0) })).status).toBe(401);
    await db.prepare("DELETE FROM users").run();
    expect((await post("/records/2020S", ann.cookie, { ...head(), ...row(0) })).status).toBe(401);
  });

  it("keeps what was typed when the session ended on another device, and saves it after signing in", async () => {
    await saveTerm("2020S", [entry({ title: "Old" })]);
    const typed = {
      ...head({ base: await baseOf("2020S") }),
      ...row(0, { title: "Typed <by> hand", credits: "1/3", result: "not_passed" }),
    };
    const phone = await signInAs("ann@icu.ac.jp");
    await post("/auth/logout", phone.cookie, {});

    const res = await post("/records/2020S", ann.cookie, typed);
    expect(res.status).toBe(401);
    const html = await res.text();
    expect(html).toContain('value="Typed &lt;by&gt; hand"');
    expect(html).toContain('value="1/3"');
    expect(html).toContain('<option value="not_passed" selected="">');
    expect(html).toContain(`name="user" value="${ann.id}"`);
    expect(html).toContain(`name="base" value="${typed.base}"`);
    expect(html).toMatch(/<a href="\/auth\/login" target="_blank"/);
    expect(html).not.toContain('action="/auth/logout"'); // the page is a signed-out one
    expect((await saved())[0]?.entries[0]?.title).toBe("Old");

    // The same with no session cookie left at all.
    expect(await (await post("/records/2020S", "", typed)).text()).toContain("Typed &lt;by&gt;");

    const again = await signInAs("ann@icu.ac.jp");
    expect((await post("/records/2020S", again.cookie, typed)).status).toBe(303);
    expect((await saved())[0]?.entries[0]?.title).toBe("Typed <by> hand");
  });

  it("answers a signed-out post that is not our form, or is too large, without a form", async () => {
    expect((await post("/records/2020S", "", { junk: "x" })).status).toBe(401);
    expect((await post("/records/nope", "", { ...head(), ...row(0) })).status).toBe(404);
    const big = { ...head(), ...row(0, { title: "x".repeat(70_000) }) };
    expect((await post("/records/2020S", "", big)).status).toBe(413);
  });

  it("refuses a post from another site", async () => {
    const res = await post(
      "/records/2020S",
      ann.cookie,
      { ...head(), ...row(0) },
      { origin: "https://evil.example" },
    );
    expect(res.status).toBe(403);
    expect(await saved()).toEqual([]);
  });

  it("refuses a page made for another account and writes nothing", async () => {
    const bob = await signInAs("bob@icu.ac.jp");
    const res = await post("/records/2020S", bob.cookie, { ...head(), ...row(0) });
    expect(res.status).toBe(403);
    // The rows stay on the page, still marked as Ann's, for when she signs in to her account again.
    const html = await res.text();
    expect(html).toContain('value="Sample course"');
    expect(html).toContain(`name="user" value="${ann.id}"`);
    expect(await saved(ann.id)).toEqual([]);
    expect(await saved(bob.id)).toEqual([]);
  });

  it("shows and changes only the account's own records, whatever its role", async () => {
    await saveTerm("2020S", [entry({ title: "Private to Ann" })]);
    const bob = await signInAs("bob@icu.ac.jp", "admin");
    for (const path of ["/records", "/records/2020S"]) {
      expect(await (await get(path, bob.cookie)).text()).not.toContain("Private to Ann");
    }
    const fields = { ...head({ user: String(bob.id) }), ...row(0, { title: "Bob's" }) };
    expect((await post("/records/2020S", bob.cookie, fields)).status).toBe(303);
    expect(await saved()).toEqual([
      { term: "2020S", entries: [entry({ title: "Private to Ann" })] },
    ]);
    expect(await saved(bob.id)).toEqual([{ term: "2020S", entries: [entry({ title: "Bob's" })] }]);
  });

  it("never lets a response be stored", async () => {
    const responses = [
      await call("/records"),
      await get("/records"),
      await get("/records/2020S"),
      await get("/records/nope"),
      await get("/records/open?year=2020&season=S"),
      await post("/records/2020S", "", head()),
      await post("/records/2020S", ann.cookie, head()),
      await post("/records/2020S", ann.cookie, { note: "x" }),
      await post("/records/2020S", ann.cookie, head(), { origin: "https://evil.example" }),
    ];
    for (const res of responses) {
      expect(res.headers.get("cache-control"), String(res.status)).toBe("private, no-store");
    }
  });
});

describe("GET /records", () => {
  it("says so when there is nothing yet, and links to the timetable", async () => {
    const html = await (await get("/records")).text();
    expect(html).toContain("No records yet");
    expect(html).toContain('action="/records/open"');
    expect(html).toContain('href="/records/other"');
    expect(html).toContain('href="/timetable"');
  });

  it("shows the total, what is not counted, repeated codes and the terms, newest first", async () => {
    const thesis = entry({ code: "THS401", title: "Thesis" });
    const part = entry({ code: "ELA030", title: "English", credits: 9, creditsCounted: false });
    await saveTerm("other", [entry({ code: "TRANSFER-1", credits: 1 / 3 })]);
    await saveTerm("2020S", [thesis, part]);
    await saveTerm("2020A", [
      thesis,
      entry({ code: "MAT101", title: "Failed one", result: "not_passed" }),
    ]);
    const html = await (await get("/records")).text();
    expect(html).toContain("6 1/3 credits passed");
    expect(html).toContain("9 more marked not counted");
    expect(html).toMatch(/more than once: THS401/);
    const at = ["2020 Autumn", "2020 Spring", "Transfer and other credits"].map((t) =>
      html.indexOf(`>${t}<`),
    );
    expect(at.every((x) => x > 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(html).toContain("Not passed");
    for (const term of ["2020A", "2020S", "other"])
      expect(html).toContain(`href="/records/${term}"`);
  });

  it("confirms a save or a delete, and ignores a term that is not one", async () => {
    await saveTerm("2020S", [entry()]);
    expect(await (await get("/records?saved=2020S")).text()).toContain("2020 Spring saved.");
    expect(await (await get("/records?saved=2020A")).text()).toContain("2020 Autumn deleted.");
    for (const term of ["nope", future, "<b>x</b>", ""]) {
      const html = await (await get(`/records?saved=${encodeURIComponent(term)}`)).text();
      expect(html).not.toContain('role="status"');
      expect(html).not.toContain("<b>x</b>");
    }
  });
});

describe("GET /records/open", () => {
  it("goes to the term", async () => {
    const res = await get("/records/open?year=2000&season=W");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/records/2000W");
    const current = await get(`/records/open?year=${thisYear}&season=${now.slice(4)}`);
    expect(current.headers.get("location")).toBe(`/records/${now}`);
  });

  it.each([
    "",
    "?year=1999&season=S",
    "?year=2101&season=S",
    "?year=20x0&season=S",
    "?year=2020&season=F",
    "?year=2020",
  ])("refuses %j", async (query) => {
    expect((await get(`/records/open${query}`)).status).toBe(400);
  });

  it("says that a later term has not finished", async () => {
    const res = await get(`/records/open?year=${thisYear + 1}&season=S`);
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("This term has not finished");
  });
});

describe("GET /records/:term", () => {
  const legends = (html: string) => html.match(/<legend/g)?.length;

  it("opens an empty form with 5 rows for the current term, an old one and other", async () => {
    for (const term of [now, "2000S", "other"]) {
      const res = await get(`/records/${term}`);
      expect(res.status, term).toBe(200);
      const html = await res.text();
      expect(legends(html)).toBe(5);
      expect(html).toContain(`name="user" value="${ann.id}"`);
      expect(html).toContain('name="base" value=""');
      expect(html).not.toContain("Delete this term");
    }
  });

  it("fills in the stored courses and adds blank rows up to 30", async () => {
    await saveTerm("2020S", [entry({ credits: 10 / 3, result: "not_passed" })]);
    const html = await (await get("/records/2020S")).text();
    expect(legends(html)).toBe(6);
    expect(html).toContain('value="GEX001"');
    expect(html).toContain('value="3 1/3"');
    expect(html).toMatch(/<option value="not_passed" selected/);
    expect(html).toContain(`name="base" value="${await baseOf("2020S")}"`);
    expect(html).toContain("Delete this term");

    const many = Array.from({ length: 28 }, (_, n) => entry({ code: `C${n}` }));
    await saveTerm("2020A", many);
    expect(legends(await (await get("/records/2020A")).text())).toBe(30);
  });

  it("offers more rows only while the term has room", async () => {
    expect(await (await get("/records/2020S")).text()).toContain("Need more rows?");
    const full = Array.from({ length: 30 }, (_, n) => entry({ code: `GEX${100 + n}` }));
    await saveTerm("2020S", full);
    expect(await (await get("/records/2020S")).text()).not.toContain("Need more rows?");
  });

  it("explains courses over several terms when one is not counted", async () => {
    const hint = "only in its last term";
    await saveTerm("2020S", [entry()]);
    expect(await (await get("/records/2020S")).text()).not.toContain(hint);
    await saveTerm("2020S", [entry({ creditsCounted: false })]);
    expect(await (await get("/records/2020S")).text()).toContain(hint);
  });

  it("does not know any other term", async () => {
    for (const term of ["1999W", "2020X", "2020s", "202S", "Other", future, "2101S"]) {
      expect((await get(`/records/${term}`)).status, term).toBe(404);
    }
  });
});

describe("terms to record", () => {
  const legends = (html: string) => html.match(/<legend/g)?.length;
  const waiting = (html: string) =>
    [...html.matchAll(/href="(\/records\/\w+\?from=\d)"/g)].map((m) => m[1]);

  it("lists each finished term with a plan and no record, newest first, with a button per plan", async () => {
    await plan("2020S", 1, ["1"]);
    await plan("2020A", 1, ["1"], "Main <b>");
    await plan("2020A", 2, []);
    await plan("2020A", 3, ["2"]);
    await plan("2021S", 1, []);
    await plan("2021A", 1, ["1"]);
    await plan(now, 2, ["1"]);
    await plan(future, 1, ["1"]);
    await saveTerm("2021A", [entry()]);
    const html = await (await get("/records")).text();
    expect(waiting(html)).toEqual([
      `/records/${now}?from=2`,
      "/records/2020A?from=1",
      "/records/2020A?from=3",
      "/records/2020S?from=1",
    ]);
    expect(html).toContain("From Main &lt;b&gt;");
    expect(html).toContain("From Plan 3");
    expect(html.match(/Current term/g)).toHaveLength(1);
    // A space keeps the term and its tag two words for a screen reader.
    expect(html).toMatch(/\d (Spring|Autumn|Winter) <span[^>]*>Current term/);
    expect(html).toContain("Only plans saved to your account appear here.");
  });

  it("puts the plans in the student's order", async () => {
    await savePlan(db, ann.id, "2020S", 1, "", ["1"], 2);
    await savePlan(db, ann.id, "2020S", 2, "", ["1"], 1);
    expect(waiting(await (await get("/records")).text())).toEqual([
      "/records/2020S?from=2",
      "/records/2020S?from=1",
    ]);
  });

  it("is absent when no term waits, and replaces the empty state when one does", async () => {
    await plan(future, 1, ["1"]);
    const none = await (await get("/records")).text();
    expect(none).not.toContain("To record");
    expect(none).toContain("No records yet");
    await plan("2020S", 1, ["1"]);
    const one = await (await get("/records")).text();
    expect(one).toContain("To record");
    expect(one).not.toContain("No records yet");
  });

  it("fills the form from the chosen plan, in plan order, and stores nothing", async () => {
    await plan("2026A", 1, ["30001"]);
    await plan("2026A", 2, ["30003", "30002"]);
    const res = await get("/records/2026A?from=2");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(legends(html)).toBe(7);
    expect(html).toMatch(/id="code-0"[^>]*value="GEX003"/);
    expect(html).toMatch(/id="code-1"[^>]*value="GEX002"/);
    expect(html).toMatch(/id="credits-0"[^>]*value="3"/);
    expect(html).toContain('value="X: Sample Modern History"');
    expect(html).toContain('name="base" value=""');
    expect(html).not.toContain("GEX001");
    expect(html).not.toContain("by hand");
    expect(await saved()).toEqual([]);
  });

  it("reads only the signed-in account's plans", async () => {
    await plan("2026A", 1, ["30001"], "Private to Ann");
    const bob = await signInAs("bob@icu.ac.jp", "admin");
    const page = await (await get("/records", bob.cookie)).text();
    expect(page).not.toContain("Private to Ann");
    expect(waiting(page)).toEqual([]);
    const html = await (await get("/records/2026A?from=1", bob.cookie)).text();
    expect(legends(html)).toBe(5);
    expect(html).not.toContain("GEX001");
    expect(html).toContain("This plan is empty or no longer saved.");
  });

  it("ignores the plan of a recorded term", async () => {
    await plan("2026A", 1, ["30001"]);
    await saveTerm("2026A", [entry({ code: "KEPT1" })]);
    const html = await (await get("/records/2026A?from=1")).text();
    expect(legends(html)).toBe(6);
    expect(html).toContain('value="KEPT1"');
    expect(html).not.toContain("GEX001");
  });

  it("refuses any other plan number", async () => {
    for (const from of ["4", "0", "", "1x", "11"]) {
      expect((await get(`/records/2026A?from=${from}`)).status, from).toBe(400);
    }
    expect((await get(`/records/${future}?from=1`)).status).toBe(404);
  });

  it("gives blank rows and a note for an empty or missing plan", async () => {
    await plan("2026A", 1, []);
    for (const path of ["2026A?from=1", "2026A?from=2", "other?from=1"]) {
      const res = await get(`/records/${path}`);
      expect(res.status, path).toBe(200);
      const html = await res.text();
      expect(legends(html)).toBe(5);
      expect(html).toContain("This plan is empty or no longer saved.");
    }
  });

  it("names the courses that left the course list", async () => {
    await plan("2026A", 1, ["99998", "30001", "<i>9"]);
    const html = await (await get("/records/2026A?from=1")).text();
    expect(legends(html)).toBe(6);
    expect(html).toContain('value="GEX001"');
    expect(html).toContain("registration number 99998, &lt;i&gt;9.");
  });

  it("gives blank rows and a note when the course list is missing or broken", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const note = "The course list of this term cannot be read.";
    await plan("2020S", 1, ["30001"]);
    const missing = await get("/records/2020S?from=1");
    expect(missing.status).toBe(200);
    expect(await missing.text()).toContain(note);
    for (const body of ["not json", '{"term":"2020S"}']) {
      const ASSETS = { fetch: async () => new Response(body) } as unknown as Fetcher;
      const init = { headers: { cookie: ann.cookie } };
      const url = `${ORIGIN}/records/2020S?from=1`;
      const res = await app.request(url, init, { ...env, ASSETS });
      expect(res.status, body).toBe(200);
      const html = await res.text();
      expect(html).toContain(note);
      expect(legends(html)).toBe(5);
    }
    expect(log).toHaveBeenCalledTimes(2);
    expect(log.mock.calls.flat().join("\n")).toContain("2020S");
    log.mockRestore();
  });
});

describe("POST /records/:term", () => {
  it("saves the rows, cleaned, without blank and removed ones", async () => {
    const res = await post("/records/2020S", ann.cookie, {
      ...head(),
      ...row(0, { code: " ela 030 ", title: " English " }),
      ...row(1, { code: "", title: "", credits: "" }),
      ...row(2, { code: "", credits: "abc", remove: "on" }),
      "code.3": "GEX002",
      "title.3": "Not counted",
      "credits.3": "1/3",
      "result.3": "not_passed",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/records?saved=2020S");
    expect(await saved()).toEqual([
      {
        term: "2020S",
        entries: [
          entry({ code: "ELA030", title: "English" }),
          entry({
            code: "GEX002",
            title: "Not counted",
            credits: 1 / 3,
            creditsCounted: false,
            result: "not_passed",
          }),
        ],
      },
    ]);
  });

  it("replaces the term when the page is up to date", async () => {
    await saveTerm("2020S", [entry()]);
    const base = await baseOf("2020S");
    const fields = { ...head({ base }), ...row(0, { code: "GEX009" }) };
    expect((await post("/records/2020S", ann.cookie, fields)).status).toBe(303);
    expect(await saved()).toEqual([{ term: "2020S", entries: [entry({ code: "GEX009" })] }]);
  });

  it("asks for a course when a new term is saved empty", async () => {
    const fields = { ...head(), ...row(0, { code: "", title: "", credits: "" }) };
    const res = await post("/records/2020S", ann.cookie, fields);
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("Nothing was saved. Enter at least one course.");
    expect(await saved()).toEqual([]);
  });

  it("deletes the term on delete, whatever the rows hold, or when no course is left", async () => {
    for (const last of [
      { ...head({ intent: "delete" }), ...row(0, { credits: "abc" }) },
      { ...head(), ...row(0, { remove: "on" }) },
    ]) {
      await saveTerm("2020S", [entry()]);
      const base = await baseOf("2020S");
      const res = await post("/records/2020S", ann.cookie, { ...last, base });
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe("/records?saved=2020S");
      expect(await saved()).toEqual([]);
    }
  });

  it.each([
    ["an unknown field", { "grade.0": "A" }],
    ["row 30", row(30)],
    ["an unknown intent", { intent: "purge" }],
    ["an unknown result", row(0, { result: "A" })],
  ])("answers 400 to %s", async (_, over) => {
    const res = await post("/records/2020S", ann.cookie, { ...head(), ...row(0), ...over });
    expect(res.status).toBe(400);
    expect(await saved()).toEqual([]);
  });

  it("answers 400 to a body that is not this form", async () => {
    for (const type of ["application/json", "multipart/form-data", "text/plain"]) {
      const res = await post("/records/2020S", ann.cookie, head(), { "content-type": type });
      expect(res.status, type).toBe(400);
    }
  });

  it("answers 404 for a term that cannot be recorded", async () => {
    for (const term of [future, "nope", "1999S"]) {
      const res = await post(`/records/${term}`, ann.cookie, { ...head(), ...row(0) });
      expect(res.status, term).toBe(404);
    }
    expect(await saved()).toEqual([]);
  });

  it("answers 409 to an old page, keeps what was typed and replaces on the next save", async () => {
    await saveTerm("2020S", [entry({ title: "From another tab" })]);
    const base = await baseOf("2020S");
    for (const old of ["", "2020-01-01T00:00:00.000Z"]) {
      const fields = { ...head({ base: old }), ...row(0, { title: "Typed here" }) };
      const res = await post("/records/2020S", ann.cookie, fields);
      expect(res.status).toBe(409);
      const html = await res.text();
      expect(html).toContain("Changed in another tab or device. Saving again replaces it.");
      expect(html).toContain('value="Typed here"');
      expect(html).toContain(`name="base" value="${base}"`);
    }
    expect(await saved()).toEqual([
      { term: "2020S", entries: [entry({ title: "From another tab" })] },
    ]);
    const again = { ...head({ base }), ...row(0, { title: "Typed here" }) };
    expect((await post("/records/2020S", ann.cookie, again)).status).toBe(303);
  });

  it("does not delete a term that changed since the page was made", async () => {
    await saveTerm("2020S", [entry()]);
    const res = await post("/records/2020S", ann.cookie, head({ intent: "delete", base: "old" }));
    expect(res.status).toBe(409);
    expect(await saved()).toHaveLength(1);
  });

  it("answers 429 over the write limit, keeps what was typed, and saves it a minute later", async () => {
    await saveTerm("2020S", [entry()]);
    const base = await baseOf("2020S");
    const fields = { ...head({ base }), ...row(0, { title: "Typed here" }) };
    env = { ...env, WRITES: { limit: async () => ({ success: false }) } };
    const res = await post("/records/2020S", ann.cookie, fields);
    env = { ...env, WRITES: noLimit };
    expect(res.status).toBe(429);
    const html = await res.text();
    expect(html).toContain("Nothing was saved. Too many changes at once: wait a minute");
    expect(html).toContain('value="Typed here"');
    expect(html).toContain(`name="base" value="${base}"`);
    expect(await saved()).toEqual([{ term: "2020S", entries: [entry()] }]);
    expect((await post("/records/2020S", ann.cookie, fields)).status).toBe(303);
  });

  it("answers 413 to a body over 64 KB", async () => {
    const res = await post("/records/2020S", ann.cookie, {
      ...head(),
      ...row(0, { title: "x".repeat(64 * 1024) }),
    });
    expect(res.status).toBe(413);
  });

  it("answers 422 with the typed values and an error on each field", async () => {
    const res = await post("/records/2020S", ann.cookie, {
      ...head(),
      ...row(0, { credits: "31", title: "Kept title" }),
      ...row(1, { code: "x".repeat(17), title: "" }),
      ...row(2, { code: "gex001" }),
    });
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('value="Kept title"');
    expect(html).toContain('value="31"');
    expect(html).toContain('value="gex001"');
    for (const id of ["credits-0", "code-1", "title-1", "code-2"]) {
      expect(html).toContain(`href="#${id}"`);
      expect(html).toContain(`id="${id}"`);
      expect(html).toContain(`aria-describedby="${id}-error"`);
      expect(html).toContain(`id="${id}-error"`);
    }
    expect(html).not.toContain('href="#title-0"');
    expect(await saved()).toEqual([]);
  });

  it("answers 422 to a 41st term, and still lets the other 40 change", async () => {
    const terms = Array.from({ length: 40 }, (_, n) => `${2000 + Math.floor(n / 2)}${"SA"[n % 2]}`);
    for (const term of terms) await saveTerm(term, [entry()]);
    const res = await post("/records/2000W", ann.cookie, { ...head(), ...row(0) });
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain("40 terms");
    expect(html).toContain('value="GEX001"');
    expect(await saved()).toHaveLength(40);
    const base = await baseOf("2000S");
    const edit = { ...head({ base }), ...row(0, { title: "Edited" }) };
    expect((await post("/records/2000S", ann.cookie, edit)).status).toBe(303);
  });

  it("lets one of two saves at once through and shows the other what is stored now", async () => {
    let base = "";
    for (let round = 0; round < 5; round++) {
      const fields = (title: string) => ({ ...head({ base }), ...row(0, { title }) });
      const answers = await Promise.all(
        ["Phone", "Laptop"].map((name) =>
          post("/records/2020S", ann.cookie, fields(`${name} ${round}`)),
        ),
      );
      expect(answers.map((r) => r.status).sort()).toEqual([303, 409]);
      base = await baseOf("2020S");
      const lost = await answers.find((r) => r.status === 409)?.text();
      expect(lost).toContain(`name="base" value="${base}"`);
      const [term] = await saved();
      expect(lost).not.toContain(`value="${term?.entries[0]?.title}"`);
    }
  });

  it("keeps the 40-term limit when several new terms are saved at once", async () => {
    for (let n = 0; n < 39; n++)
      await saveTerm(`${2000 + Math.floor(n / 2)}${"SA"[n % 2]}`, [entry()]);
    const answers = await Promise.all(
      ["2000W", "2001W", "2002W"].map((term) =>
        post(`/records/${term}`, ann.cookie, { ...head(), ...row(0) }),
      ),
    );
    expect(answers.map((r) => r.status).sort()).toEqual([303, 422, 422]);
    expect(await saved()).toHaveLength(40);
  });

  it("writes nothing when nothing changed", async () => {
    await saveTerm("2020S", [entry({ credits: 1 / 3 }), entry({ code: "GEX002" })]);
    const base = await baseOf("2020S");
    const again = {
      ...head({ base }),
      ...row(0, { code: "GEX002" }),
      ...row(1, { credits: "1/3" }),
    };
    expect((await post("/records/2020S", ann.cookie, again)).status).toBe(303);
    expect(await baseOf("2020S")).toBe(base);
    const edit = { ...again, "result.0": "not_passed" };
    expect((await post("/records/2020S", ann.cookie, edit)).status).toBe(303);
    expect((await baseOf("2020S")) > base).toBe(true);
  });

  it("shows titles with HTML as text", async () => {
    const title = '"><script>alert(1)</script>';
    await post("/records/2020S", ann.cookie, { ...head(), ...row(0, { title }) });
    expect((await saved())[0]?.entries[0]?.title).toBe(title);
    const stale = await post("/records/2020S", ann.cookie, { ...head(), ...row(0, { title }) });
    expect(stale.status).toBe(409);
    for (const res of [await get("/records"), await get("/records/2020S"), stale]) {
      const html = await res.text();
      expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
      expect(html).not.toContain("<script>alert");
    }
  });
});

describe("a database failure", () => {
  it("shows the error page, changes nothing and logs no course", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await db.prepare("ALTER TABLE record_terms RENAME TO records_away").run();
    try {
      const reads = [await get("/records"), await get("/records/2020S")];
      const write = await post("/records/2020S", ann.cookie, { ...head(), ...row(0) });
      for (const res of [...reads, write]) {
        expect(res.status).toBe(500);
        expect(res.headers.get("cache-control")).toBe("private, no-store");
        expect(await res.text()).toContain("Something went wrong");
      }
      expect(log.mock.calls.flat().join("\n")).not.toMatch(/GEX001|Sample course/);
    } finally {
      await db.prepare("ALTER TABLE records_away RENAME TO record_terms").run();
      log.mockRestore();
    }
    expect(await saved()).toEqual([]);
  });
});
