import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { listRules, type RuleRow, saveRules } from "../src/db/grad-rules";
import type { Bindings } from "../src/env";
import { parseRules } from "../src/grad/rules";
import app from "../src/index";
import { noAssets } from "./helpers/assets";
import { createTestDb } from "./helpers/db";

const ORIGIN = "http://localhost:8787";
const FORM = "application/x-www-form-urlencoded";
const SOURCE = "https://example.org/rules";
let db: D1Database;
let dispose: () => Promise<void>;
let env: Bindings;
let seed: RuleRow[];

const call = (path: string, init: RequestInit = {}) => app.request(`${ORIGIN}${path}`, init, env);
const post = (
  path: string,
  cookie: string,
  fields: string | Record<string, string>,
  headers: Record<string, string> = {},
) =>
  call(path, {
    method: "POST",
    headers: { cookie, origin: ORIGIN, "content-type": FORM, ...headers },
    body: new URLSearchParams(fields).toString(),
  });

async function signInAs(role: string) {
  const res = await post("/dev/login", "", { email: `${role}@icu.ac.jp`, role });
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith("__Host-session="));
  return cookie?.split(";")[0] ?? "";
}

const rulesOf = (text: string) => {
  const parsed = parseRules(text);
  if (!parsed.ok) throw new Error(parsed.errors.join());
  return parsed.rules;
};
/** The seeded rules with another total. */
const body = (total = 124) => JSON.stringify({ ...rulesOf(seed[0]?.body ?? ""), total });
const save = (over: Record<string, string> = {}) => ({
  intent: "save",
  source: SOURCE,
  body: body(),
  ...over,
});
const plain = (html: string) =>
  html
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
const typed = (html: string) =>
  // Like a browser, which drops one line break right after the tag.
  plain(/<textarea[^>]*>\n?(.*?)<\/textarea>/s.exec(html)?.[1] ?? "no text box");
const sourceOf = (html: string) =>
  plain(/name="source"[^>]*?value="([^"]*)"/.exec(html)?.[1] ?? "no source field");

const majorsFile = {
  updated: "2027-01-10",
  majors: [
    { id: "12", name: "Biology (import)" },
    { id: "13", name: "Physics (import)" },
  ],
  courses: {
    BIO101: ["12"],
    BIO102: ["12", "13"],
    BIO201: ["12"],
    BIO301: ["12"],
    BIO401: ["12"],
    PHY101: ["13"],
  },
};
const withMajors = (text = JSON.stringify(majorsFile)) => {
  env.ASSETS = {
    fetch: async (url: URL) =>
      url.pathname === "/catalog/majors.json"
        ? new Response(text)
        : new Response("not found", { status: 404 }),
  } as unknown as Fetcher;
};

beforeAll(async () => {
  ({ db, dispose } = await createTestDb());
  seed = await listRules(db);
  env = {
    DB: db,
    ASSETS: noAssets,
    SESSION_SECRET: "test-secret-test-secret-test-secret",
    ENVIRONMENT: "dev",
  } as Bindings;
});
afterAll(() => dispose());
beforeEach(async () => {
  env.ASSETS = noAssets;
  await db.batch([db.prepare("DELETE FROM users"), db.prepare("DELETE FROM grad_rules")]);
  for (const r of seed) await saveRules(db, r.entryYear, r.body, r.sourceUrl);
});

const contents = async () =>
  (await listRules(db)).map((r) => [r.entryYear, r.body, r.sourceUrl] as const);
const seeded = () => seed.map((r) => [r.entryYear, r.body, r.sourceUrl]);

const PAGES = ["/admin/rules", "/admin/rules/open?year=2027", "/admin/rules/2025"];

describe("who may use /admin/rules", () => {
  it("sends a signed-out visitor to sign in and answers 401 to a post", async () => {
    for (const path of PAGES) {
      const res = await call(path);
      expect(res.status, path).toBe(302);
      expect(res.headers.get("location")).toBe("/auth/login");
    }
    expect((await post("/admin/rules/2025", "", save())).status).toBe(401);
    expect(await contents()).toEqual(seeded());
  });

  it.each(["student", "professor"])("refuses a %s", async (role) => {
    const cookie = await signInAs(role);
    for (const path of PAGES) {
      const res = await call(path, { headers: { cookie } });
      expect(res.status, path).toBe(403);
      expect(await res.text()).toContain(
        '<h1 class="text-2xl font-bold tracking-tight">Admins only</h1>',
      );
    }
    for (const fields of [save(), { intent: "delete", confirm: "yes" }]) {
      expect((await post("/admin/rules/2025", cookie, fields)).status).toBe(403);
    }
    expect(await contents()).toEqual(seeded());
  });

  it("refuses an admin who was demoted after signing in", async () => {
    const cookie = await signInAs("admin");
    await db.prepare("UPDATE users SET role = 'student'").run();
    for (const path of PAGES) {
      expect((await call(path, { headers: { cookie } })).status, path).toBe(403);
    }
    expect((await post("/admin/rules/2025", cookie, save())).status).toBe(403);
    expect(await contents()).toEqual(seeded());
  });

  it("refuses a post from another site, even with an admin's cookie", async () => {
    const cookie = await signInAs("admin");
    const foreign = { origin: "https://evil.example" };
    for (const fields of [save(), { intent: "delete", confirm: "yes" }]) {
      expect((await post("/admin/rules/2025", cookie, fields, foreign)).status).toBe(403);
      // A type the cross-site check does not cover is not a form, so it is refused too.
      const json = { ...foreign, "content-type": "application/json" };
      expect((await post("/admin/rules/2025", cookie, fields, json)).status).toBe(400);
    }
    expect(await contents()).toEqual(seeded());
  });
});

describe("reading", () => {
  const open = async (path: string) => call(path, { headers: { cookie: await signInAs("admin") } });
  const html = async (path: string) => {
    const res = await open(path);
    expect(res.status, path).toBe(200);
    return res.text();
  };

  it("is linked from the admin's home page only", async () => {
    expect(await html("/")).toContain('href="/admin/rules"');
    const student = await call("/", { headers: { cookie: await signInAs("student") } });
    expect(await student.text()).not.toContain("/admin/rules");
  });

  it("lists the years with source and date, and offers the next one", async () => {
    await db.prepare("UPDATE grad_rules SET updated_at = '2026-12-31 20:00:00'").run();
    const page = await html("/admin/rules");
    expect(page).toContain('href="/admin/rules/2025"');
    expect(page).toContain('href="/admin/rules/2026"');
    expect(page).toContain(`href="${seed[0]?.sourceUrl}"`);
    expect(page).toContain("2027-01-01"); // the day in Japan
    expect(page).toMatch(/name="year"[^>]*value="2027"/);
    expect(page).not.toContain("No rules yet.");
  });

  it("says so when there are no rules", async () => {
    await db.prepare("DELETE FROM grad_rules").run();
    expect(await html("/admin/rules")).toContain("No rules yet.");
  });

  it("goes to the year that was asked for", async () => {
    const to = async (query: string) => {
      const res = await open(`/admin/rules/open?${query}`);
      return [res.status, res.headers.get("location")];
    };
    expect(await to("year=2027&from=2026")).toEqual([303, "/admin/rules/2027?from=2026"]);
    expect(await to("year=2027")).toEqual([303, "/admin/rules/2027"]);
    expect(await to("year=2027&from=")).toEqual([303, "/admin/rules/2027"]);
    for (const bad of [
      "",
      "year=",
      "year=2007",
      "year=2101",
      "year=2027.5",
      "year=%2Fevil",
      "year=2027&from=x",
      "year=2027&from=2007",
    ]) {
      expect(await to(bad), bad).toEqual([400, null]);
    }
  });

  it("shows a year with its text, source and a summary", async () => {
    const page = await html("/admin/rules/2025");
    expect(typed(page)).toBe(seed[0]?.body);
    expect(sourceOf(page)).toBe(seed[0]?.sourceUrl);
    const table = /<table.*?<\/table>/s.exec(page)?.[0] ?? "";
    for (const text of ["130", "GEX001", "STH391", "Stream 3", "HPE", "Biology"]) {
      expect(table).toContain(text);
    }
    expect(page).toContain('value="delete"');
    expect(page).not.toContain('value="add-major"');
  });

  it("copies another year into an empty one without saving it", async () => {
    const page = await html("/admin/rules/2027?from=2026");
    expect(typed(page)).toBe(seed[1]?.body);
    expect(sourceOf(page)).toBe(seed[1]?.sourceUrl);
    expect(page).toContain("Not saved yet");
    expect(page).not.toContain("<table");
    expect(page).not.toContain('value="delete"');
    expect(await contents()).toEqual(seeded());
  });

  it("never copies over a year that has rules", async () => {
    await saveRules(db, 2026, body(99), SOURCE);
    const page = await html("/admin/rules/2026?from=2025");
    expect(typed(page)).toBe(body(99));
    expect(page).toContain("Nothing was copied");
  });

  it("opens an empty year with nothing typed", async () => {
    expect(typed(await html("/admin/rules/2027"))).toBe("");
  });

  it("answers 404 for a bad year or an unknown year to copy", async () => {
    for (const path of ["2007", "2101", "abc", "2025.0", "02025", "2027?from=2030", "2027?from=x"])
      expect((await open(`/admin/rules/${path}`)).status, path).toBe(404);
  });

  it("opens a year whose saved rules this version cannot read", async () => {
    await saveRules(db, 2025, '{"old":true}', SOURCE);
    const page = await html("/admin/rules/2025");
    expect(typed(page)).toBe('{"old":true}');
    expect(page).toContain("The saved rules cannot be read");
  });
});

describe("saving", () => {
  it("replaces a year, or makes a new one, and touches no other", async () => {
    const cookie = await signInAs("admin");
    for (const year of [2025, 2027]) {
      const res = await post(`/admin/rules/${year}`, cookie, save({ source: ` ${SOURCE} ` }));
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(`/admin/rules/${year}?done=saved`);
    }
    expect(await contents()).toEqual([[2025, body(), SOURCE], seeded()[1], [2027, body(), SOURCE]]);
    const page = await call("/admin/rules/2027?done=saved", { headers: { cookie } });
    expect(await page.text()).toMatch(/role="status"[^>]*>Rules saved\./);
  });

  it("stores the line ends a browser sends as single ones", async () => {
    const cookie = await signInAs("admin");
    const text = JSON.stringify(rulesOf(body()), null, 1);
    await post("/admin/rules/2025", cookie, save({ body: text.replaceAll("\n", "\r\n") }));
    expect((await contents())[0]?.[1]).toBe(text);
  });

  it.each([
    ["text that is not JSON", { body: '{"total": <b>&amp;</textarea><script>x</script>' }],
    ["rules with an unknown key", { body: '{"nope":1}' }],
    ["empty rules", { body: "" }],
    ["rules that start with an empty line", { body: '\n{"nope":1}\n' }],
    ["a source on http", { source: "http://example.org/" }],
    ["a source that is a script", { source: 'javascript:alert("1")' }],
    ["a source without a site", { source: "https://" }],
    ["a source with a space", { source: "https://example.org/a b" }],
    ["a source with a NUL character", { source: "https://example.org/\0" }],
    ["no source", { source: "" }],
    ["a source over 300 characters", { source: `${SOURCE}/`.padEnd(301, "a") }],
  ])("refuses %s, keeps what was typed and changes nothing", async (_, over) => {
    const fields = save(over);
    const res = await post("/admin/rules/2025", await signInAs("admin"), fields);
    expect(res.status).toBe(422);
    const html = await res.text();
    // It takes the focus, so a screen reader starts at the problem.
    expect(html).toMatch(/role="alert"[^>]* autofocus/);
    expect(html).toContain("Nothing was saved");
    expect(typed(html)).toBe(fields.body);
    expect(sourceOf(html)).toBe(fields.source);
    expect(html).not.toContain("<script>x");
    expect(await contents()).toEqual(seeded());
  });

  it("refuses a NUL character in the rules", async () => {
    const cookie = await signInAs("admin");
    for (const text of [`${body()}\0`, body().replace("Biology", "Bio\0logy")]) {
      expect((await post("/admin/rules/2025", cookie, save({ body: text }))).status).toBe(422);
    }
    expect(await contents()).toEqual(seeded());
  });

  it("names every problem, but not thousands of them", async () => {
    const text = JSON.stringify({ ...rulesOf(body()), required: Array(3000).fill("x") });
    const res = await post(
      "/admin/rules/2025",
      await signInAs("admin"),
      save({ body: text, source: "" }),
    );
    const html = await res.text();
    expect(html).toContain("required.0 must be a course code");
    expect(html).toContain('href="#source"');
    expect(html).toMatch(/and \d+ more/);
    expect(html.match(/<li>/g)?.length).toBeLessThan(30);
  });

  it("refuses a name that is used twice, but not in two places or inside a text", async () => {
    const cookie = await signInAs("admin");
    const twice = [
      body().replace('"total":', '"total":130,"total":'),
      body().replace('"total":', '"to\\u0074al" : 130, "total":'),
      body().replace('"min":', '"min":1,"min":'),
    ];
    for (const text of twice) {
      const res = await post("/admin/rules/2025", cookie, save({ body: text }));
      expect(res.status).toBe(422);
      const html = await res.text();
      expect(plain(html)).toMatch(/"(total|min)" is there twice/);
      expect(typed(html)).toBe(text);
    }
    expect(await contents()).toEqual(seeded());
    const once = body().replace('"Biology"', JSON.stringify('{"a": 1, "a": \\"'));
    expect(once).not.toBe(body());
    expect((await post("/admin/rules/2025", cookie, save({ body: once }))).status).toBe(303);
  });

  it("counts the size of the rules in bytes", async () => {
    const cookie = await signInAs("admin");
    const max = 64 * 1024;
    // Three bytes for one character: under the limit in characters, over it in bytes.
    const wide = body().replace('"Biology"', `"${"生".repeat(60)}"`);
    const bytes = new TextEncoder().encode(wide).length;
    const fits = wide + " ".repeat(max - bytes);
    withMajors(); // the page then looks for the typed rules' majors
    const parse = vi.spyOn(JSON, "parse");
    const over = await post("/admin/rules/2025", cookie, save({ body: `${fits} ` }));
    expect(parse.mock.calls.filter(([text]) => text === `${fits} `)).toEqual([]);
    parse.mockRestore();
    expect(over.status).toBe(422);
    const html = await over.text();
    expect(html).toContain("The rules can have at most 64 KB of text.");
    // The browser stops typing at the limit, so a form is not refused as a whole and lost.
    expect(html).toMatch(/<textarea[^>]* maxlength="65536"/);
    expect(html).toContain("Rules (JSON text, at most 64 KB)");
    expect(await contents()).toEqual(seeded());
    expect((await post("/admin/rules/2025", cookie, save({ body: fits }))).status).toBe(303);
    expect((await contents())[0]?.[1]).toBe(fits);
  });

  it("takes a form of 256 KB and refuses a larger one", async () => {
    const cookie = await signInAs("admin");
    const start = `${new URLSearchParams({ intent: "save", source: SOURCE })}&body=`;
    const size = 256 * 1024;
    const max = await post("/admin/rules/2025", cookie, start.padEnd(size, "1"));
    expect(max.status).toBe(422);
    const over = await post("/admin/rules/2025", cookie, start.padEnd(size + 1, "1"));
    expect(over.status).toBe(413);
    expect(await contents()).toEqual(seeded());
  });

  it("refuses an unknown, missing or repeated field and an unknown intent", async () => {
    const cookie = await signInAs("admin");
    const form = new URLSearchParams(save()).toString();
    const forms: (string | Record<string, string>)[] = [
      "",
      `${form}&year=2026`,
      `${form}&intent=delete`,
      `${form}&body=x`,
      { source: SOURCE, body: body() },
      { intent: "save", body: body() },
      { intent: "save", source: SOURCE },
      save({ intent: "reset" }),
      save({ intent: "constructor" }),
    ];
    for (const fields of forms) {
      const res = await post("/admin/rules/2025", cookie, fields);
      expect(res.status, JSON.stringify(fields).slice(-60)).toBe(400);
    }
    expect(await contents()).toEqual(seeded());
  });

  it("answers 404 for a bad year", async () => {
    const cookie = await signInAs("admin");
    for (const year of ["2007", "2101", "abc", "2025.5", "open"]) {
      expect((await post(`/admin/rules/${year}`, cookie, save())).status, year).toBe(404);
    }
    expect(await contents()).toEqual(seeded());
  });
});

describe("a session that ended while the page was open", () => {
  it("gives the typed text back with a way to sign in, and tells a visitor nothing", async () => {
    withMajors();
    const cookie = await signInAs("admin");
    await post("/auth/logout", cookie, "");
    for (const intent of ["save", "add-major"]) {
      const fields = save({ intent, body: '{"mine": "<b>"', major: "12", into: "biology" });
      const parse = vi.spyOn(JSON, "parse");
      const res = await post("/admin/rules/2025", cookie, fields);
      expect(parse.mock.calls.filter(([text]) => text === fields.body)).toEqual([]);
      parse.mockRestore();
      expect(res.status).toBe(401);
      const html = await res.text();
      expect(typed(html)).toBe(fields.body);
      expect(sourceOf(html)).toBe(SOURCE);
      expect(html).toMatch(/<a href="\/auth\/login" target="_blank"/);
      for (const secret of [String(seed[0]?.sourceUrl), "Biology", "Saved on", 'value="delete"'])
        expect(html).not.toContain(secret);
    }
    for (const fields of [{ intent: "delete", confirm: "yes" }, "junk=1"])
      expect((await post("/admin/rules/2025", cookie, fields)).status).toBe(401);
    expect((await post("/admin/rules/2007", cookie, save())).status).toBe(404);
    expect(await contents()).toEqual(seeded());
  });

  it("refuses a form that is too large before it looks at the session", async () => {
    const res = await post("/admin/rules/2025", "", `body=${"1".repeat(256 * 1024)}`);
    expect(res.status).toBe(413);
  });
});

describe("deleting", () => {
  it("removes one year and says so on the list", async () => {
    const cookie = await signInAs("admin");
    const res = await post("/admin/rules/2025", cookie, { intent: "delete", confirm: "yes" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/admin/rules?deleted=2025");
    expect(await contents()).toEqual([seeded()[1]]);
    const list = await call("/admin/rules?deleted=2025", { headers: { cookie } });
    expect(await list.text()).toMatch(/role="status"[^>]*>Rules for 2025 deleted\./);
    // The year is still there, or is not a year: no message.
    for (const other of ["2026", "%3Cb%3Ehello"]) {
      const page = await call(`/admin/rules?deleted=${other}`, { headers: { cookie } });
      const html = await page.text();
      expect(html).not.toContain('role="status"');
      expect(html).not.toContain("hello");
    }
  });

  it("needs the tick, and rules to delete", async () => {
    const cookie = await signInAs("admin");
    for (const fields of ["intent=delete", "intent=delete&confirm=no"]) {
      expect((await post("/admin/rules/2025", cookie, fields)).status).toBe(400);
    }
    const none = { intent: "delete", confirm: "yes" };
    expect((await post("/admin/rules/2027", cookie, none)).status).toBe(404);
    expect(await contents()).toEqual(seeded());
  });
});

describe("adding a major's courses", () => {
  const add = (over: Record<string, string> = {}) =>
    save({ intent: "add-major", major: "12", into: "biology", ...over });

  it("offers it only when the file can be used", async () => {
    const cookie = await signInAs("admin");
    const page = async () => (await call("/admin/rules/2025", { headers: { cookie } })).text();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await page()).not.toContain('value="add-major"');
    expect(log).not.toHaveBeenCalled(); // no file is normal, a broken one is not
    withMajors();
    const html = await page();
    expect(html).toContain('value="add-major"');
    expect(html).toContain("Biology (import)");
    expect(html).toContain('value="media-communication-culture"');
    for (const text of ["{}", "not json"]) {
      withMajors(text);
      expect(await page()).not.toContain('value="add-major"');
    }
    expect(log).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });

  it("puts 100-level codes in foundation and 200 and 300 in area, and does not save", async () => {
    withMajors();
    const rules = rulesOf(body());
    const biology = rules.majors.find((m) => m.id === "biology");
    if (!biology) throw new Error("no biology");
    biology.foundation = ["OWN100", "BIO102"];
    biology.area = ["OWN400", "BIO201"];
    const res = await post(
      "/admin/rules/2025",
      await signInAs("admin"),
      add({ body: JSON.stringify(rules), source: "typed" }),
    );
    expect(res.status).toBe(200);
    const html = await res.text();
    biology.foundation = ["OWN100", "BIO102", "BIO101"];
    biology.area = ["OWN400", "BIO201", "BIO301"];
    expect(rulesOf(typed(html))).toEqual(rules);
    expect(typed(html)).toContain('"foundation": ["OWN100","BIO102","BIO101"]');
    expect(sourceOf(html)).toBe("typed");
    expect(html).toMatch(/role="status"[^>]*>Added 2 courses to Biology\. Not saved yet/);
    expect(await contents()).toEqual(seeded());
  });

  it("leaves a code that is listed twice, and counts only what it added", async () => {
    withMajors();
    const rules = rulesOf(body());
    for (const m of rules.majors) m.foundation = ["OWN100", "OWN100", "OWN100", "PHY101"];
    const fields = add({ body: JSON.stringify(rules), major: "13" });
    const html = await (await post("/admin/rules/2025", await signInAs("admin"), fields)).text();
    expect(html).toContain("Added 1 course to Biology.");
    expect(typed(html)).toContain('["OWN100","OWN100","OWN100","PHY101","BIO102"]');
  });

  it("works on a year that is not saved yet", async () => {
    withMajors();
    const res = await post("/admin/rules/2027", await signInAs("admin"), add());
    expect(res.status).toBe(200);
    expect(await contents()).toEqual(seeded());
  });

  it("the save button still works while the two lists are in the form", async () => {
    withMajors();
    const res = await post(
      "/admin/rules/2025",
      await signInAs("admin"),
      save({ major: "", into: "" }),
    );
    expect(res.status).toBe(303);
    expect((await contents())[0]?.[1]).toBe(body());
  });

  it.each([
    ["an unknown major", { major: "99" }],
    ["no major", { major: "" }],
    ["an unknown major of the rules", { into: "nope" }],
    ["rules that cannot be read", { body: "{" }],
  ])("refuses %s and keeps what was typed", async (_, over) => {
    withMajors();
    const fields = add(over);
    const res = await post("/admin/rules/2025", await signInAs("admin"), fields);
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('role="alert"');
    expect(typed(html)).toBe(fields.body);
    expect(await contents()).toEqual(seeded());
  });

  it("refuses when there is no file", async () => {
    const res = await post("/admin/rules/2025", await signInAs("admin"), add());
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain("no imported course lists");
    expect(typed(html)).toBe(body());
  });
});

// Last: it drops the table.
describe("a database that cannot be read or written", () => {
  it("answers 500 on every route", async () => {
    const cookie = await signInAs("admin");
    await db.prepare("ALTER TABLE grad_rules RENAME TO gone").run();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const path of ["/admin/rules", "/admin/rules/2025"]) {
      expect((await call(path, { headers: { cookie } })).status).toBe(500);
    }
    for (const intent of ["save", "add-major"]) {
      const fields = save({ intent, major: "12", into: "biology" });
      const res = await post("/admin/rules/2025", cookie, fields);
      expect(res.status).toBe(500);
      const html = await res.text();
      expect(html).toMatch(/role="alert"[^>]* autofocus/);
      expect(html).toContain("Nothing was saved");
      expect(typed(html)).toBe(fields.body);
      expect(sourceOf(html)).toBe(SOURCE);
      expect(log.mock.lastCall?.[0]).toMatch(
        /^POST \/admin\/rules\/2025: rules not saved: .*grad_rules/,
      );
    }
    const gone = { intent: "delete", confirm: "yes" };
    expect((await post("/admin/rules/2025", cookie, gone)).status).toBe(500);
    expect(log.mock.calls.join("\n")).not.toContain("@");
    log.mockRestore();
    expect(await db.prepare("SELECT count(*) AS n FROM gone").first("n")).toBe(2);
  });
});
