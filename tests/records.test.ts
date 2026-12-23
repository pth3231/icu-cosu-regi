import { describe, expect, it } from "vitest";
import {
  checkRows,
  type Entry,
  MAX_ROWS,
  MAX_TERMS,
  parseCredits,
  parsePost,
  type Row,
  rowsFromPlan,
  summarize,
  termsToRecord,
} from "../src/records/rules";
import type { Course } from "../src/timetable/catalog";
import { formatCredits } from "../src/timetable/plan";

const row = (over: Partial<Row> = {}): Row => ({
  code: "GEX001",
  title: "Sample course",
  credits: "3",
  counted: true,
  result: "passed",
  remove: false,
  ...over,
});
const blank = row({ code: "", title: "", credits: "" });

const entry = (over: Partial<Entry> = {}): Entry => ({
  code: "GEX001",
  title: "Sample course",
  credits: 3,
  creditsCounted: true,
  result: "passed",
  ...over,
});

const course = (over: Partial<Course> = {}): Course => ({
  id: "10001",
  code: "GEX001",
  section: "",
  title: "Sample course",
  titleJa: "",
  lang: "E",
  credits: 3,
  creditsCounted: true,
  creditsText: "3",
  instructors: ["SAMPLE, Aiko"],
  slots: ["3/M"],
  room: "",
  mode: "Face to Face",
  note: "",
  ...over,
});

const errorsOf = (rows: Row[]) => {
  const r = checkRows(rows);
  return r.ok ? [] : r.errors;
};

describe("limits", () => {
  it("allows 30 courses in a term and 40 terms", () => {
    expect(MAX_ROWS).toBe(30);
    expect(MAX_TERMS).toBe(40);
  });
});

describe("parsePost", () => {
  const head = { user: "7", base: "2026-12-01T00:00:00.000Z", intent: "save" };
  const fields = (n: number | string, over: Record<string, unknown> = {}) => ({
    [`code.${n}`]: "GEX001",
    [`title.${n}`]: "Sample course",
    [`credits.${n}`]: "3",
    [`result.${n}`]: "passed",
    ...over,
  });

  it("reads the rows, with the check boxes on or absent", () => {
    expect(
      parsePost({
        ...head,
        ...fields(0, { "counted.0": "on" }),
        ...fields(1, { "result.1": "not_passed", "remove.1": "on" }),
      }),
    ).toEqual({
      ...head,
      rows: [row(), row({ counted: false, result: "not_passed", remove: true })],
    });
  });

  it("keeps typed text as it is, so the form can show it again", () => {
    const typed = { "code.0": " ela 030 ", "title.0": " A ", "credits.0": "abc" };
    expect(parsePost({ ...head, ...fields(0, typed) })?.rows).toEqual([
      row({ code: " ela 030 ", title: " A ", credits: "abc", counted: false }),
    ]);
  });

  it("reads a delete without rows and an empty base", () => {
    const post = { user: "7", base: "", intent: "delete" };
    expect(parsePost(post)).toEqual({ ...post, rows: [] });
  });

  it("orders 30 rows by number, not as text", () => {
    const all = Array.from({ length: MAX_ROWS }, (_, n) => fields(n, { [`code.${n}`]: `C${n}` }));
    const post = parsePost(Object.assign({}, head, ...all.reverse()));
    expect(post?.rows.map((r) => r.code)).toEqual(
      Array.from({ length: MAX_ROWS }, (_, n) => `C${n}`),
    );
  });

  it.each([
    ["an unknown field", { note: "x" }],
    ["an unknown row field", { "grade.0": "A" }],
    ["row 30", fields(30)],
    ["a negative row", fields(-1)],
    ["a row that is not a number", fields("x")],
    ["a row field without a number", { code: "GEX001" }],
    ["an unknown intent", { intent: "purge" }],
    ["no intent", { intent: undefined }],
    ["an unknown result", fields(0, { "result.0": "A" })],
    ["an empty result", fields(0, { "result.0": "" })],
    ["a value that is not text", fields(0, { "title.0": new Blob(["x"]) })],
  ])("refuses %s", (_, over) => {
    expect(parsePost({ ...head, ...over })).toBeNull();
  });
});

describe("parseCredits", () => {
  it.each([
    ["3", 3],
    ["0", 0],
    ["30", 30],
    ["1.5", 1.5],
    ["1/3", 1 / 3],
    ["2/3", 2 / 3],
    ["3 1/3", 10 / 3],
  ])("reads %s", (text, credits) => {
    expect(parseCredits(text)).toBeCloseTo(credits, 10);
  });

  it.each([0, 1, 1.5, 9, 1 / 3, 2 / 3, 10 / 3])("reads back what formatCredits prints: %d", (n) => {
    expect(parseCredits(formatCredits(n))).toBeCloseTo(n, 10);
  });

  it.each([
    ["0.33", 1 / 3],
    ["2.67", 8 / 3],
    ["3.33", 10 / 3],
  ])("reads %s as the third it is shown as, so that three of them add up", (text, credits) => {
    expect(parseCredits(text)).toBeCloseTo(credits, 10);
  });

  it("reads back every number of 2 decimals it accepts", () => {
    for (let n = 0; n <= 3000; n++) {
      const credits = parseCredits(String(n / 100)) ?? Number.NaN;
      expect(parseCredits(formatCredits(credits)), String(n / 100)).toBe(credits);
    }
  });

  it.each(["0.0000001", "1.234"])("refuses more than 2 decimals: %s", (text) => {
    expect(parseCredits(text)).toBeNull();
  });

  it.each(["", "-1", "31", "30.5", "30 1/3", "abc", "2/3 1", "1/0", "(9)", "1e1", "0x3", "NaN"])(
    "refuses %j",
    (text) => {
      expect(parseCredits(text)).toBeNull();
    },
  );
});

describe("checkRows", () => {
  it("turns rows into entries", () => {
    expect(
      checkRows([row(), row({ code: "GEX002", counted: false, result: "not_passed" })]),
    ).toEqual({
      ok: true,
      entries: [entry(), entry({ code: "GEX002", creditsCounted: false, result: "not_passed" })],
    });
  });

  it("skips blank rows, whatever their other fields say", () => {
    expect(checkRows([blank, row(), { ...blank, counted: false, result: "not_passed" }])).toEqual({
      ok: true,
      entries: [entry()],
    });
    expect(checkRows([])).toEqual({ ok: true, entries: [] });
  });

  it("drops a removed row without checking it", () => {
    const rows = [
      row({ remove: true }),
      row({ code: "", title: "x".repeat(201), credits: "abc", remove: true }),
      row(),
    ];
    expect(checkRows(rows)).toEqual({ ok: true, entries: [entry()] });
  });

  it.each([
    "ELA030",
    "ela 030",
    " Ela030 ",
    "ＥＬＡ０３０",
    "ｅｌａ　０３０",
    "\u200bELA\u200d030\ufeff",
  ])("cleans the code %j", (code) => {
    expect(checkRows([row({ code })])).toEqual({
      ok: true,
      entries: [entry({ code: "ELA030" })],
    });
  });

  it("trims the title and leaves the rest of it alone", () => {
    expect(checkRows([row({ title: "  Ｗorld  history " })])).toEqual({
      ok: true,
      entries: [entry({ title: "Ｗorld  history" })],
    });
  });

  it("finds a code used twice after cleaning", () => {
    const rows = [row({ code: "GEX001" }), row({ code: "GEX002" }), row({ code: "gex001" })];
    expect(errorsOf(rows)).toEqual([{ row: 2, field: "code", reason: "duplicate" }]);
    expect(errorsOf([row({ code: "ELA030" }), row({ code: "ＥＬＡ 030" })])).toEqual([
      { row: 1, field: "code", reason: "duplicate" },
    ]);
  });

  it("asks for every field of a row that is not blank", () => {
    expect(errorsOf([row({ title: " ", credits: "" })])).toEqual([
      { row: 0, field: "title", reason: "required" },
      { row: 0, field: "credits", reason: "required" },
    ]);
    expect(errorsOf([row({ code: " " })])).toEqual([{ row: 0, field: "code", reason: "required" }]);
  });

  it("measures the code after cleaning", () => {
    expect(checkRows([row({ code: "ABCDEFGH 12345678" })]).ok).toBe(true);
    expect(errorsOf([row({ code: "ABCDEFGH123456789" })])).toEqual([
      { row: 0, field: "code", reason: "too_long" },
    ]);
  });

  it("measures the title in characters, as the database does", () => {
    expect(checkRows([row({ title: ` ${"𠮷".repeat(200)} ` })]).ok).toBe(true);
    expect(errorsOf([row({ title: "𠮷".repeat(201) })])).toEqual([
      { row: 0, field: "title", reason: "too_long" },
    ]);
  });

  it("refuses control characters", () => {
    expect(errorsOf([row({ code: "GEX\u0000001", title: "Sample\u0007course" })])).toEqual([
      { row: 0, field: "code", reason: "invalid" },
      { row: 0, field: "title", reason: "invalid" },
    ]);
  });

  it("reports every error, counting blank and removed rows", () => {
    const rows = [
      row({ credits: "31" }),
      blank,
      row({ remove: true }),
      row({ code: "", title: "" }),
    ];
    expect(errorsOf(rows)).toEqual([
      { row: 0, field: "credits", reason: "invalid" },
      { row: 3, field: "code", reason: "required" },
      { row: 3, field: "title", reason: "required" },
    ]);
  });
});

describe("rowsFromPlan", () => {
  it("fills passed rows in plan order and names the courses that are gone", () => {
    const catalog = [
      course(),
      course({ id: "10002", code: "GEX002", credits: 1 / 3, creditsText: "1/3" }),
      course({
        id: "10003",
        code: "ELA030",
        credits: 9,
        creditsCounted: false,
        creditsText: "(9)",
      }),
      course({ id: "10004", code: "GEX004", credits: null, creditsText: "" }),
    ];
    expect(rowsFromPlan(["10003", "99999", "10001", "10004", "10002"], catalog)).toEqual({
      rows: [
        row({ code: "ELA030", credits: "9", counted: false }),
        row(),
        row({ code: "GEX004", credits: "" }),
        row({ code: "GEX002", credits: "1/3" }),
      ],
      missing: ["99999"],
    });
  });

  it("gives nothing for an empty plan", () => {
    expect(rowsFromPlan([], [course()])).toEqual({ rows: [], missing: [] });
  });
});

describe("summarize", () => {
  it("is zero without entries", () => {
    expect(summarize([])).toEqual({ earned: 0, notCounted: 0, repeated: [] });
  });

  it("makes 1 of three thirds, counted or not", () => {
    const thirds = ["PEX001", "PEX002", "PEX003"].map((code) => entry({ code, credits: 1 / 3 }));
    expect(summarize(thirds)).toEqual({ earned: 1, notCounted: 0, repeated: [] });
    expect(summarize(thirds.map((e) => ({ ...e, creditsCounted: false })))).toEqual({
      earned: 0,
      notCounted: 1,
      repeated: [],
    });
  });

  it("gives 9 for a thesis passed three times", () => {
    const thesis = entry({ code: "THS401" });
    expect(summarize([thesis, thesis, thesis])).toEqual({
      earned: 9,
      notCounted: 0,
      repeated: ["THS401"],
    });
  });

  it("gives 9 for a (9) course passed in three terms and counted in the last", () => {
    const part = entry({ code: "ELA030", credits: 9, creditsCounted: false });
    expect(summarize([part, part, { ...part, creditsCounted: true }])).toEqual({
      earned: 9,
      notCounted: 18,
      repeated: ["ELA030"],
    });
  });

  it("adds nothing for a failed course and does not call a retake a repeat", () => {
    const failed = entry({ result: "not_passed" });
    expect(summarize([failed, { ...failed, creditsCounted: false }, entry()])).toEqual({
      earned: 3,
      notCounted: 0,
      repeated: [],
    });
  });

  it("sorts the repeated codes", () => {
    const [a, b] = [entry({ code: "GEX001" }), entry({ code: "GEX002" })];
    expect(summarize([b, a, b, a]).repeated).toEqual(["GEX001", "GEX002"]);
  });
});

describe("termsToRecord", () => {
  it("in January ends at the previous year's Winter, newest first, without recorded terms", () => {
    const plans = ["2026S", "2026W", "2025W", "2026A", "2027S", "2026W"];
    expect(termsToRecord(plans, ["2025W", "other"], "2027-01-10")).toEqual([
      "2026W",
      "2026A",
      "2026S",
    ]);
  });

  it("leaves out later terms of the current year", () => {
    expect(termsToRecord(["2026S", "2026A", "2026W"], [], "2026-10-01")).toEqual([
      "2026A",
      "2026S",
    ]);
  });

  it("is empty when every term is recorded", () => {
    expect(termsToRecord(["2026S"], ["2026S"], "2026-10-01")).toEqual([]);
  });
});
