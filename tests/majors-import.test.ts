import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSelects } from "../scripts/catalog/html";
import { readMajors, readPrev, SEARCH, search, searchForm } from "../scripts/catalog/job";
import { buildMajors, findMajors } from "../scripts/catalog/majors";
import { ParseError, parseCatalogs } from "../scripts/catalog/parse";
import { type Majors, validateMajors } from "../src/timetable/majors";

// Guesses: the form, the control name, the ids, the names and the courses are made up.
const form = readFileSync("tests/fixtures/majors-form-sample.html", "utf8");
const result = readFileSync("tests/fixtures/majors-result-sample.html", "utf8");
const MAJOR = "ctl00$ContentPlaceHolder1$ddl_major";
const DATE = "2026-12-20";
const ALL = ["BIO101", "BIO201", "HST101", "HST210", "GEX001", "LNG101"];

/** The result page with only these courses, or with no grid at all. */
const page = (codes: string[]) =>
  codes.length === 0
    ? form
    : result.replace(/<tr><td>.*<\/tr>\n/g, (row) =>
        codes.some((c) => row.includes(`>${c}<`)) ? row : "",
      );

type Answers = Record<number, Record<string, string[]>>;
const YEAR: Answers[number] = {
  "": ALL,
  12: ["BIO101", "BIO201"],
  13: ["HST101", "HST210"],
  "ge_A-1": ["GEX001", "BIO101"],
};
const catalogs = parseCatalogs(result, "2026-11-01");

function run(
  over: { answers?: Answers; form?: string; prev?: Majors; html?: (id: string) => string } = {},
) {
  const { answers = { 2026: YEAR, 2027: { "": [] } } } = over;
  const asked: string[] = [];
  const done = buildMajors({
    form: over.form ?? form,
    prev: over.prev,
    catalogs,
    date: DATE,
    search: async (year, fields) => {
      const id = fields[MAJOR] ?? "";
      asked.push(`${year} ${id}`.trim());
      return over.html?.(id) ?? page(answers[year]?.[id] ?? []);
    },
  });
  return { asked, done };
}
const failure = async (r: ReturnType<typeof run>) => {
  const e = await r.done.then(
    () => null,
    (x: unknown) => x,
  );
  if (!(e instanceof ParseError)) throw new Error(`expected a ParseError, got ${e}`);
  return e;
};
const written = async (r: ReturnType<typeof run>) => {
  const { files } = await r.done;
  return JSON.parse(files.find((f) => f.path.endsWith("majors.json"))?.content ?? "null") as Majors;
};

describe("searchForm", () => {
  const get = (page: { url: string; status: number }) => ({
    get: async () => ({ html: "<form></form>", ...page }),
  });

  it("returns the search page", async () => {
    await expect(searchForm(get({ url: SEARCH, status: 200 }))).resolves.toBe("<form></form>");
  });

  it.each([
    ["an error page", { url: SEARCH, status: 503 }],
    ["another site", { url: "https://login.example.com/", status: 200 }],
  ])("refuses %s", async (_, page) => {
    await expect(searchForm(get(page))).rejects.toThrow(ParseError);
  });
});

describe("readSelects", () => {
  it("reads names, values and decoded labels", () => {
    expect(readSelects(form)[1]).toEqual({
      name: MAJOR,
      options: [
        { value: "", label: "" },
        { value: "12", label: "Sample Biology" },
        { value: "13", label: "Sample History & Society" },
        { value: "ge_A-1", label: "Sample Category" },
      ],
    });
  });

  it("reads options in groups, without end tags and without a value", () => {
    const html = `<SELECT name=a><optgroup label="x"><option value='1'>One<option>Two</optgroup></SELECT>`;
    expect(readSelects(html)).toEqual([
      {
        name: "a",
        options: [
          { value: "1", label: "One" },
          { value: "Two", label: "Two" },
        ],
      },
    ]);
  });
});

describe("buildMajors", () => {
  it("writes the majors of each code and the index date, and always asks for a review", async () => {
    const r = run();
    const { files, verdict } = await r.done;
    expect(verdict).toBe("review");
    expect(files.map((f) => f.path)).toEqual([
      "public/catalog/majors.json",
      "public/catalog/index.json",
    ]);
    const data = await written(r);
    expect(validateMajors(data).ok).toBe(true);
    expect(data).toEqual({
      updated: DATE,
      majors: [
        { id: "12", name: "Sample Biology" },
        { id: "13", name: "Sample History & Society" },
        { id: "ge_A-1", name: "Sample Category" },
      ],
      courses: {
        BIO101: ["12", "ge_A-1"],
        BIO201: ["12"],
        GEX001: ["ge_A-1"],
        HST101: ["13"],
        HST210: ["13"],
      },
    });
    expect(JSON.parse(files[1]?.content ?? "")).toEqual({
      terms: [{ term: "2026S", season: "Spring", updated: "2026-11-01" }],
      majors: DATE,
    });
  });

  it("asks once without a major and once per major, and stops at a next year with no courses", async () => {
    const r = run();
    await r.done;
    expect(r.asked).toEqual(["2026", "2026 12", "2026 13", "2026 ge_A-1", "2027"]);
  });

  it("joins the codes of both years", async () => {
    const next = { "": ["LNG101", "HST101", "GEX001"], 12: [], 13: ["LNG101", "HST101"] };
    const r = run({ answers: { 2026: YEAR, 2027: next } });
    const { courses } = await written(r);
    expect(r.asked).toHaveLength(8);
    expect(courses.LNG101).toEqual(["13"]);
    expect(courses.HST101).toEqual(["13"]);
    expect(courses.BIO201).toEqual(["12"]);
  });

  it("reports major names and counts, never a course", async () => {
    const { report } = await run().done;
    expect(report.split("\n")[0]).toMatch(/^# Major list update 2026-12-20: needs review/);
    expect(report).toContain("- `Sample Biology`: 2 courses\n");
    for (const secret of [...ALL, "Sample course", "SAMPLE,"]) expect(report).not.toContain(secret);
  });

  it("shows the last count beside each major, and first the majors that lost every course", async () => {
    const last = await written(run());
    const prev = { ...last, majors: [...last.majors, { id: "9", name: "Sample Gone" }] };
    prev.courses = { ...last.courses, BIO101: ["12", "ge_A-1", "9"] };
    const biology = ["BIO101", "BIO201", "LNG101"];
    const answers = { 2026: { ...YEAR, 12: biology, 13: [] }, 2027: { "": [] } };
    const { report } = await run({ answers, prev }).done;
    expect(report.split("\n").filter((l) => l.startsWith("- "))).toEqual([
      "- `Sample History & Society`: 0 courses (was 2)",
      "- `Sample Gone`: 0 courses (was 1)",
      "- `Sample Biology`: 3 courses (was 2)",
      "- `Sample Category`: 2 courses (was 2)",
    ]);
  });

  it("writes nothing when only the date would change", async () => {
    const prev = { ...(await written(run())), updated: "2026-10-01" };
    const r = await run({ prev }).done;
    expect(r.verdict).toBe("unchanged");
    expect(r.files).toEqual([]);
  });
});

describe("buildMajors fails instead of guessing", () => {
  it("without a major control: asks nothing and names the controls only", async () => {
    const r = run({ form: form.replace("ddl_major", "ddl_field") });
    const e = await failure(r);
    expect(e.code).toBe("no-major-control");
    expect(e.details).toEqual([
      "ctl00$ContentPlaceHolder1$ddl_year",
      "ctl00$ContentPlaceHolder1$ddl_field",
      "ctl00$ContentPlaceHolder1$txt_title",
      "ctl00$ContentPlaceHolder1$btn_search",
    ]);
    expect(r.asked).toEqual([]);
  });

  it("never names a control that looks personal or could be read as a log command", () => {
    const html = `<input name="c123456x"><input name="a&#10;::error::b"><input name="ok">`;
    try {
      findMajors(html);
      throw new Error("no failure");
    } catch (e) {
      expect(e instanceof ParseError && e.details).toEqual(["ok"]);
    }
  });

  it.each([
    ["two major controls", form.replace("ddl_year", "ddl_major2")],
    ["a major control with no options", form.replace(/<option value="[^2"][^"]*">.*\n/g, "")],
  ])("with %s", async (_n, html) => {
    expect((await failure(run({ form: html }))).code).toBe("no-major-control");
  });

  it("when a result is not the search page", async () => {
    const r = run({ html: (id) => (id === "12" ? "<html>Sign in</html>" : page(ALL)) });
    expect((await failure(r)).code).toBe("not-search-page");
    expect(r.asked).toEqual(["2026", "2026 12"]);
  });

  it("when the current year has no courses", async () => {
    expect((await failure(run({ answers: {} }))).code).toBe("no-rows");
  });

  it("when a row has no course number", async () => {
    const html = page(ALL).replace("_lbl_course_no", "_lbl_other");
    expect((await failure(run({ html: () => html }))).code).toBe("bad-row");
  });

  it("when one major matches over 90% of all courses, at the first such major", async () => {
    const r = run({ answers: { 2026: { ...YEAR, 12: ALL } } });
    expect((await failure(r)).code).toBe("filter-ignored");
    expect(r.asked).toEqual(["2026", "2026 12"]);
  });

  it("when over half the majors are empty", async () => {
    const answers = { 2026: { "": ALL, 12: ["BIO101"] } };
    expect((await failure(run({ answers }))).code).toBe("majors-empty");
  });

  it("when fewer than 70% of the last file's courses have a major", async () => {
    const last = (n: number): Majors => ({
      updated: "2026-10-01",
      majors: [{ id: "12", name: "Sample Biology" }],
      courses: Object.fromEntries(Array.from({ length: n }, (_, i) => [`OLD${100 + i}`, ["12"]])),
    });
    expect((await run({ prev: last(7) }).done).verdict).toBe("review"); // 5 of 7 is 71%
    expect((await failure(run({ prev: last(8) }))).code).toBe("too-few-courses");
  });

  it("when a name looks personal, without showing it", async () => {
    const e = await failure(run({ form: form.replace("Sample Biology", "someone@example.com") }));
    expect(e.code).toBe("personal-data");
    expect(e.details.join()).not.toContain("someone");
  });

  it("when an id or a code has an unknown shape, without showing the id", async () => {
    const odd = await failure(run({ form: form.replace('value="12"', 'value="1 2 odd"') }));
    expect(odd.code).toBe("invalid-majors");
    expect(odd.details.join()).not.toContain("odd");
    const html = (id: string) => page(YEAR[id] ?? []).replace(">BIO101<", ">BIO-101<");
    expect((await failure(run({ html }))).code).toBe("invalid-majors");
  });
});

describe("buildMajors checks the options before it searches", () => {
  const options = (n: number) =>
    Array.from({ length: n }, (_, i) => `<option value="x${i}">Sample ${i}</option>`).join("");
  const named = (name: string) => form.replace("Sample Biology", name);
  it.each([
    ["a repeated value", form.replace('value="13"', 'value="12"'), "invalid-majors"],
    ["a value of an unknown shape", form.replace('value="12"', 'value="1 2"'), "invalid-majors"],
    [
      "more than 80 majors",
      form.replace('<option value="12">', `${options(80)}$&`),
      "invalid-majors",
    ],
    ["an option without a name", named(""), "invalid-majors"],
    ["a personal name", named("someone@example.com"), "personal-data"],
    ["a personal name behind a control character", named("&#27;c123456x"), "personal-data"],
    ["a personal name with a hidden character", named("c123&#x200b;456x"), "personal-data"],
  ])("with %s", async (_n, html, code) => {
    const r = run({ form: html });
    expect((await failure(r)).code).toBe(code);
    expect(r.asked).toEqual([]);
  });

  it("never repeats page text in the error", async () => {
    const html = (id: string) =>
      page(YEAR[id] ?? []).replace(">BIO101<", ">taro c123 &lt;b&gt; private<");
    const e = await failure(run({ form: form.replace('value="13"', 'value="12"'), html }));
    expect(e.details.join()).not.toContain("private");
  });
});

describe("what both catalog jobs share", () => {
  it.each([
    ["a form page from another host", { page: "https://other.example/x" }, 0],
    ["a form that posts to another host", { action: "https://other.example/x" }, 0],
    ["a result from another host", { result: "https://other.example/x" }, 1],
  ])("stops at %s", async (_n, to: { page?: string; action?: string; result?: string }, posts) => {
    let posted = 0;
    const html = form.replace("./SearchCO.aspx", to.action ?? "./SearchCO.aspx");
    const session = {
      get: async (url: string) => ({ url: to.page ?? url, status: 200, html }),
      post: async (url: string) => {
        posted++;
        return { url: to.result ?? url, status: 200, html: result };
      },
    };
    await expect(search(session, 2026)).rejects.toMatchObject({ code: "not-search-page" });
    expect(posted).toBe(posts);
  });

  it("fetches the form before each search and sends the same fields, plus the major", async () => {
    const calls: unknown[] = [];
    const session = {
      get: async (url: string) => {
        calls.push(url);
        return { url, status: 200, html: form };
      },
      post: async (url: string, fields: Record<string, string>) => {
        calls.push(fields);
        return { url, status: 200, html: "result" };
      },
    };
    const weekly = {
      __VIEWSTATE: "c2FtcGxl",
      ctl00$ContentPlaceHolder1$txt_title: "",
      ctl00$ContentPlaceHolder1$ddl_year: "2026",
      ctl00$ContentPlaceHolder1$ddl_term: "",
      ctl00$ContentPlaceHolder1$ddlPageSize: "ALL",
      ctl00$ContentPlaceHolder1$btn_search: "Search",
    };
    const url = "https://campus.icu.ac.jp/icumap/ehb/SearchCO.aspx";
    expect(await search(session, 2026)).toBe("result");
    expect(calls).toEqual([url, weekly]);
    await search(session, 2026, { [MAJOR]: "12" });
    expect(calls.slice(2)).toEqual([url, { ...weekly, [MAJOR]: "12" }]);
  });

  it("reads the terms with majors.json beside them, and its date", async () => {
    const dir = mkdtempSync(join(tmpdir(), "catalog-"));
    cpSync("tests/fixtures/catalog/2026A.json", join(dir, "2026A.json"));
    writeFileSync(join(dir, "index.json"), "{}");
    expect(readMajors(dir)).toBeUndefined();
    writeFileSync(join(dir, "majors.json"), JSON.stringify(await written(run())));
    expect(readPrev(dir).map((c) => c.term)).toEqual(["2026A"]);
    expect(readMajors(dir)?.updated).toBe(DATE);
  });
});
