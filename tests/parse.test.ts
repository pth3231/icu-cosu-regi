import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ParseError, parseCatalogs, parseOfferings } from "../scripts/catalog/parse";
import { validateCatalog } from "../src/timetable/catalog";

const fixture = readFileSync("tests/fixtures/courses-sample.html", "utf8");
const byId = (id: string) => {
  const c = parseOfferings(fixture).find((x) => x.course.id === id);
  if (!c) throw new Error(`no course ${id}`);
  return c.course;
};
const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof ParseError ? e.code : "other";
  }
  return "none";
};
const change = (from: string, to: string) => {
  if (!fixture.includes(from)) throw new Error(`fixture has no ${from}`);
  return fixture.replace(from, to);
};

describe("parseOfferings on the real-shaped fixture", () => {
  it("reads every row and puts each in its term", () => {
    const all = parseOfferings(fixture);
    expect(all).toHaveLength(33);
    const terms = new Map<string, number>();
    for (const a of all) terms.set(a.term, (terms.get(a.term) ?? 0) + 1);
    expect(Object.fromEntries(terms)).toEqual({ "2026S": 29, "2026A": 3, "2026W": 1 });
  });

  it("reads a plain course", () => {
    expect(byId("10301")).toMatchObject({
      code: "GEX001",
      title: "X: Introduction to Christianity",
      titleJa: "Ｘ：キリスト教概論",
      lang: "J",
      section: "",
      credits: 3,
      creditsCounted: true,
      creditsText: "3",
      slots: ["3/M", "3/W", "3/F"],
      room: "H-323",
      mode: "Face to Face",
    });
  });

  it("reads sections, instructors and several rooms", () => {
    expect(byId("10110")).toMatchObject({
      section: "A",
      slots: ["3/M", "5/TU", "3/W", "3/F"],
      instructors: ["STAFF"],
    });
    expect(byId("10208").instructors).toHaveLength(3);
    expect(byId("10208").room).toBe("I-209,I-231,I-232");
  });

  it("reads super periods", () => {
    expect(byId("10309").slots).toEqual(["*4/M", "*4/TH"]);
    expect(byId("10507").slots).toEqual(["*4/W", "*5/W", "*4/F", "*5/F"]);
  });

  it("reads parenthesised slots (lab blocks) as regular slots", () => {
    expect(byId("10616").slots).toEqual(["2/TH", "3/TH", "5/SA", "6/SA"]);
    expect(byId("11135").slots).toEqual(["4/M", "5/M", "6/M", "7/M"]);
    expect(byId("11156").slots).toEqual(["4/F", "5/F", "6/F", "7/F"]);
    expect(byId("11208").slots).toEqual(["5/F", "6/F", "7/F"]);
  });

  it("keeps which slots were written in parentheses (practice)", () => {
    expect(byId("10616").practice).toEqual(["5/SA", "6/SA"]);
    expect(byId("11135").practice).toEqual(["5/M", "6/M", "7/M"]);
    expect(byId("12118")).not.toHaveProperty("practice");
  });

  it("reads period 8, no schedule and no language", () => {
    expect(byId("12118")).toMatchObject({ slots: ["8/TU", "8/W"], lang: "" });
    expect(byId("12001")).toMatchObject({ slots: [], lang: "", credits: 0, creditsCounted: true });
    expect(byId("10507").lang).toBe("O");
  });

  it("reads each credits shape and keeps the text as written", () => {
    expect(byId("10104")).toMatchObject({ credits: 9, creditsCounted: false, creditsText: "(9)" });
    expect(byId("10103")).toMatchObject({ credits: 1, creditsCounted: false, creditsText: "(1)" });
    expect(byId("10409")).toMatchObject({
      credits: 1 / 3,
      creditsCounted: true,
      creditsText: "1/3",
    });
    expect(byId("11001")).toMatchObject({ credits: 3, creditsCounted: true, creditsText: "3/(9)" });
  });

  it("reads mode and notes", () => {
    expect(byId("11263").mode).toBe("Online");
    expect(byId("11314").mode).toBe("");
    expect(byId("10111").note).toMatch(/^\(For Sophomore/);
  });

  it("replaces an email address in a comment and keeps the rest", () => {
    const html = change(
      "(For Sophomore SEA Program students)",
      "Contact sample.teacher@example.ac.jp or b@example.org before registering",
    );
    const note = parseOfferings(html).find((x) => x.course.id === "10111")?.course.note;
    expect(note).toBe("Contact (address on ICUMap) or (address on ICUMap) before registering");
  });

  it("leaves out everything the catalog does not hold", () => {
    expect(Object.keys(byId("10301")).sort()).toEqual(
      [
        "code",
        "creditsCounted",
        "credits",
        "creditsText",
        "id",
        "instructors",
        "lang",
        "mode",
        "note",
        "room",
        "section",
        "slots",
        "title",
        "titleJa",
      ].sort(),
    );
  });
});

describe("parseCatalogs", () => {
  it("builds one valid catalog per term, in order", () => {
    const cats = parseCatalogs(fixture, "2026-12-20");
    expect(cats.map((c) => c.term)).toEqual(["2026A", "2026S", "2026W"]);
    expect(cats.map((c) => c.season)).toEqual(["Autumn", "Spring", "Winter"]);
    for (const c of cats) {
      expect(c.updated).toBe("2026-12-20");
      expect(validateCatalog(c).ok).toBe(true);
    }
  });

  it("fails the run when the result is not a valid catalog", () => {
    const dup = fixture.replace(/(lbl_rgno"[^>]*>)10103</, "$110101<");
    expect(codeOf(() => parseCatalogs(dup, "2026-12-20"))).toBe("invalid-catalog");
  });
});

describe("parseOfferings fails instead of guessing", () => {
  it.each([
    ["an empty page", "", "no-grid"],
    ["a changed layout", fixture.replace("grv_course", "grv_other"), "no-grid"],
    [
      "a table with no rows",
      '<table id="ctl00_ContentPlaceHolder1_grv_course"><tr><th>x</th></tr></table>',
      "no-rows",
    ],
    ["an unknown slot notation", change("3/M,3/W,3/F", "3/M,3/X,3/F"), "unknown-slot"],
    ["a super period on Tuesday", change("*4/M,*4/TH", "*4/TU,*4/TH"), "unknown-slot"],
    [
      "a group that never closes",
      change("4/M,(5/M,6/M,7/M)", "4/M,(5/M,6/M,7/M"),
      "unbalanced-slots",
    ],
    ["a group that never opens", change("5/F,(6/F,7/F)", "5/F,6/F,7/F)"), "unbalanced-slots"],
    ["a credits format it has not seen", change(">3/(9)<", ">3 pts<"), "unknown-credits"],
    ["a fraction with zero below", change(">1/3<", ">1/0<"), "unknown-credits"],
    ["a fraction of three numbers", change(">1/3<", ">1/3/4<"), "unknown-credits"],
    ["an unknown term", change(">Winter<", ">Summer<"), "unknown-season"],
    ["a row that lost a field", change("_lbl_schedule", "_lbl_timing"), "bad-row"],
  ])("%s", (_name, html, code) => {
    expect(codeOf(() => parseOfferings(html))).toBe(code);
  });

  it("never puts page text in an error", () => {
    try {
      parseOfferings(change("3/M,3/W,3/F", "3/M,SECRET-TEXT,3/F"));
    } catch (e) {
      expect(`${e} ${(e as Error).stack}`).not.toContain("SECRET-TEXT");
      return;
    }
    throw new Error("did not fail");
  });
});

describe("the fixture holds no personal data", () => {
  it("has none of the login page items, student ids or form state", () => {
    expect(fixture).not.toMatch(/Login ID|lbl_login|VIEWSTATE|EVENTVALIDATION|@icu\.ac\.jp/i);
    expect(fixture).not.toMatch(/\bc\d{6}[a-z]\b/i);
    expect(fixture).not.toMatch(/Name：|lbl_name/);
  });
});
