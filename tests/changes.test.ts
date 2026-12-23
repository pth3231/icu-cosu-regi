import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type ChangeEntry,
  ChangeListError,
  crossCheck,
  parseChangeList,
  renderCrossCheck,
} from "../scripts/catalog/changes";
import { buildUpdate } from "../scripts/catalog/run";
import type { Catalog, Course } from "../src/timetable/catalog";

const fixture = readFileSync("tests/fixtures/changes-sample.html", "utf8");
const courses = readFileSync("tests/fixtures/courses-sample.html", "utf8");

const entry = (over: Partial<ChangeEntry> = {}): ChangeEntry => ({
  date: "2026-12-01",
  regNo: "100",
  code: "ABC100",
  section: "",
  title: "Course",
  item: "STAFF",
  before: "A, X",
  after: "B, Y/C, Z",
  comment: "",
  ...over,
});
const course = (id: string, over: Partial<Course> = {}): Course => ({
  id,
  code: `ABC${id}`,
  section: "",
  title: `Course ${id}`,
  titleJa: "",
  lang: "E",
  credits: 3,
  creditsCounted: true,
  creditsText: "3",
  instructors: ["B, Y", "C, Z"],
  slots: ["3/M"],
  room: "H-101",
  mode: "Face to Face",
  note: "",
  ...over,
});
const cat = (...cs: Course[]): Catalog => ({
  term: "2026A",
  season: "Autumn",
  updated: "2026-11-01",
  courses: cs,
});

describe("parseChangeList", () => {
  const entries = parseChangeList(fixture);

  it("reads every entry of the grid and skips the pager", () => {
    expect(entries).toHaveLength(20);
  });

  it("reads the fields and turns the date into YYYY-MM-DD", () => {
    expect(entries[0]).toMatchObject({
      date: "2026-10-30",
      regNo: "30201",
      code: "JLP012",
      item: "STAFF",
    });
    expect(entries[0]?.after).toMatch(/^SAMPLE, N\d+/);
    expect(entries.every((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.date))).toBe(true);
    expect(entries.find((e) => e.item === "CANCEL")?.regNo).toBe("30304");
  });

  it("fails on a page without the grid, and accepts an empty grid", () => {
    expect(() => parseChangeList("")).toThrow(ChangeListError);
    expect(
      parseChangeList(
        '<table id="ctl00_ContentPlaceHolder1_grv_course"><tr><th>x</th></tr></table>',
      ),
    ).toEqual([]);
  });

  it("fails on a row that lost a field and on a date it does not know", () => {
    expect(() => parseChangeList(fixture.replace("_lbl_item_name", "_lbl_what"))).toThrow(
      ChangeListError,
    );
    expect(() => parseChangeList(fixture.replace("2026/10/30", "30 Oct"))).toThrow(ChangeListError);
  });

  it("holds no personal data", () => {
    expect(fixture).not.toMatch(/Login ID|lbl_login|VIEWSTATE|@icu\.ac\.jp|\bc\d{6}[a-z]\b/i);
  });
});

describe("crossCheck", () => {
  const run = (entries: ChangeEntry[], next: Catalog[], prev: Catalog[] = next) =>
    crossCheck(entries, prev, next);

  it("agrees when the latest instructor change is what the catalog shows", () => {
    const r = run([entry()], [cat(course("100"))]);
    expect(r).toMatchObject({ entries: 1, checked: 1, agree: 1, flags: [] });
  });

  it("compares instructors without caring about order, spaces or case", () => {
    const r = run([entry({ after: "c,z/ B,Y" })], [cat(course("100"))]);
    expect(r.flags).toEqual([]);
  });

  it("uses only the latest change of a course, so an older one that was superseded is fine", () => {
    const older = entry({ date: "2026-03-01", after: "Old, One" });
    expect(run([older, entry()], [cat(course("100"))]).flags).toEqual([]);
    const r = run([entry(), older], [cat(course("100"))]);
    expect(r.flags).toEqual([]);
  });

  it("flags instructors that differ from the change list", () => {
    const r = run([entry()], [cat(course("100", { instructors: ["Other, Person"] }))]);
    expect(r.flags).toMatchObject([{ kind: "staff-differs", regNo: "100", code: "ABC100" }]);
  });

  it("accepts a room change when every new room is among the catalog rooms", () => {
    expect(
      run(
        [entry({ item: "ROOM", after: "I-231 I-232" })],
        [cat(course("100", { room: "I-231,I-232" }))],
      ).flags,
    ).toEqual([]);
    expect(
      run(
        [entry({ item: "SUBCLSROOM", before: "", after: "H-356" })],
        [cat(course("100", { room: "H-355,H-356" }))],
      ).flags,
    ).toEqual([]);
    expect(
      run(
        [entry({ item: "ROOM SUBCLSROOM", after: "H-104B" })],
        [cat(course("100", { room: "H-104B" }))],
      ).flags,
    ).toEqual([]);
  });

  it("flags a room the catalog does not show", () => {
    const r = run(
      [entry({ item: "ROOM", after: "H-999" })],
      [cat(course("100", { room: "H-101" }))],
    );
    expect(r.flags).toMatchObject([{ kind: "room-differs", regNo: "100" }]);
  });

  it("flags a cancelled course that is still in the catalog, and not one that is gone", () => {
    const e = entry({ item: "CANCEL", before: "", after: "" });
    expect(run([e], [cat(course("100"))]).flags).toMatchObject([
      { kind: "cancelled-listed", regNo: "100" },
    ]);
    expect(run([e], [cat(course("200"))]).flags).toEqual([]);
  });

  it("flags a course in the change list that the catalog does not have", () => {
    const r = run([entry()], [cat(course("200"))]);
    expect(r.flags).toMatchObject([{ kind: "missing", regNo: "100" }]);
  });

  it("counts change kinds it does not check instead of guessing", () => {
    const r = run(
      [entry({ item: "SCHEDULE" }), entry({ item: "SCHEDULE", regNo: "101" })],
      [cat(course("100"), course("101"))],
    );
    expect(r.flags).toEqual([]);
    expect(r.notChecked).toEqual({ SCHEDULE: 2 });
    expect(r.checked).toBe(0);
  });

  it("lists catalog changes the change list does not mention", () => {
    const prev = [
      cat(course("100", { instructors: ["Old, One"] }), course("101", { room: "A-1" })),
    ];
    const next = [
      cat(
        course("100", { instructors: ["New, One"] }),
        course("101", { room: "B-2" }),
        course("102"),
      ),
    ];
    const r = crossCheck([entry({ regNo: "100", after: "New, One" })], prev, next);
    expect(r.unlisted).toEqual([{ regNo: "101", code: "ABC101" }]);
  });

  it("agrees on the whole real-shaped fixture except the cancelled course", () => {
    const all = parseChangeList(fixture);
    const latest = new Map<string, ChangeEntry>();
    for (const e of all) if (e.item === "STAFF") latest.set(e.regNo, e);
    const rooms = new Map<string, Set<string>>();
    for (const e of all)
      if (e.item !== "STAFF" && e.item !== "CANCEL")
        for (const r of e.after.split(/[\s,]+/).filter(Boolean))
          rooms.set(e.regNo, (rooms.get(e.regNo) ?? new Set()).add(r));
    const list = [...new Set(all.map((e) => e.regNo))].map((id) =>
      course(id, {
        instructors: (latest.get(id)?.after ?? "STAFF").split("/").map((s) => s.trim()),
        room: [...(rooms.get(id) ?? [])].join(","),
      }),
    );
    const r = run(all, [cat(...list)]);
    expect(r.flags.map((f) => f.kind)).toEqual(["cancelled-listed"]);
    expect(r.flags[0]?.regNo).toBe("30304");
    expect(r.agree).toBe(r.checked - 1);
  });
});

describe("renderCrossCheck", () => {
  it("says when everything agrees", () => {
    const text = renderCrossCheck(
      crossCheck([entry()], [cat(course("100"))], [cat(course("100"))]),
    );
    expect(text).toMatch(/^## Change list cross-check/);
    expect(text).toMatch(/1 of 1 .*agree/i);
  });

  it("lists flags with code spans and cuts long lists", () => {
    const many = Array.from({ length: 80 }, (_, i) =>
      entry({ regNo: String(i), code: `ABC${i}`, item: "CANCEL", before: "", after: "" }),
    );
    const next = [cat(...many.map((e) => course(e.regNo)))];
    const text = renderCrossCheck(crossCheck(many, next, next));
    expect(text).toContain("`ABC0`");
    expect(text).toMatch(/and \d+ more/);
    expect(text.length).toBeLessThan(10_000);
  });

  it("keeps all page text inside code spans", () => {
    const hostile = "X` outside `";
    const text = renderCrossCheck({
      entries: 1,
      checked: 1,
      agree: 0,
      notChecked: { [hostile]: 1 },
      flags: [{ kind: "missing", regNo: hostile, code: hostile }],
      unlisted: [{ regNo: hostile, code: hostile }],
    });
    expect(text.match(/outside/g)).toHaveLength(5);
    expect(text.replace(/`[^`\n]*`/g, "")).not.toContain("outside");
  });
});

describe("in the update report", () => {
  const base = {
    prev: [] as Catalog[],
    pages: [{ year: 2026, html: courses, optional: false }],
    date: "2026-12-20",
  };

  it("adds the cross-check section and leaves the verdict alone", () => {
    const plain = buildUpdate(base);
    const withList = buildUpdate({ ...base, changeListHtml: fixture });
    expect(withList.verdict).toBe(plain.verdict);
    expect(withList.report).toContain("## Change list cross-check");
  });

  it("says so when the change list cannot be read, and still publishes", () => {
    const r = buildUpdate({ ...base, changeListHtml: "<html></html>" });
    expect(r.verdict).toBe("publish");
    expect(r.report).toMatch(/change list .*could not be read/i);
  });

  it("leaves the section out when no change list was fetched", () => {
    expect(buildUpdate(base).report).not.toContain("Change list");
  });
});
