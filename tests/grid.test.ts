import { describe, expect, it } from "vitest";
import type { Course } from "../src/timetable/catalog";
import { blocksOf, gridShape, periodRows, refusalMessage } from "../src/timetable/grid";
import { canAdd } from "../src/timetable/plan";

const c = (id: string, slots: string[], over: Partial<Course> = {}): Course => ({
  id,
  code: `ABC${id}`,
  section: "",
  title: `Course ${id}`,
  titleJa: "",
  lang: "E",
  credits: 3,
  creditsCounted: true,
  creditsText: "3",
  instructors: [],
  slots,
  room: "",
  mode: "Face to Face",
  note: "",
  ...over,
});

describe("blocksOf", () => {
  it("makes one block per slot with real times, in minutes", () => {
    const bs = blocksOf([c("1", ["3/M", "5/TU"])]);
    expect(bs).toEqual([
      { id: "1", code: "ABC1", day: "M", start: 695, end: 770, super: false, practice: false },
      { id: "1", code: "ABC1", day: "TU", start: 925, end: 1000, super: false, practice: false },
    ]);
  });

  it("draws a super block taller than a normal one", () => {
    const [sup] = blocksOf([c("1", ["*4/W"])]);
    const [norm] = blocksOf([c("2", ["4/W"])]);
    expect(sup?.super).toBe(true);
    expect((sup?.end ?? 0) - (sup?.start ?? 0)).toBeGreaterThan(
      (norm?.end ?? 0) - (norm?.start ?? 0),
    );
  });

  it("skips a course with no set time and a slot it cannot read", () => {
    expect(blocksOf([c("1", []), c("2", ["??"])])).toEqual([]);
  });
});

describe("gridShape", () => {
  it("shows Monday to Friday and up to period 7 by default", () => {
    expect(gridShape([])).toEqual({
      days: ["M", "TU", "W", "TH", "F", "SA"],
      start: 520,
      end: 1175,
    });
  });

  it("keeps Saturday when a block is on it", () => {
    expect(gridShape(blocksOf([c("1", ["2/SA"])])).days).toEqual(["M", "TU", "W", "TH", "F", "SA"]);
  });

  it("grows to period 8 only when a block needs it", () => {
    expect(gridShape(blocksOf([c("1", ["8/TH"])])).end).toBe(1260);
    expect(gridShape(blocksOf([c("1", ["*7/M"])])).end).toBe(1260);
  });
});

describe("periodRows", () => {
  it("covers the day without gaps: each row runs to the next row's start, with lunch between 3 and 4", () => {
    const rows = periodRows(1175);
    expect(rows.map((r) => r.label)).toEqual(["1", "2", "3", "Lunch", "4", "5", "6", "7"]);
    for (let i = 1; i < rows.length; i++) expect(rows[i]?.start).toBe(rows[i - 1]?.end);
    expect(rows[0]?.start).toBe(520);
    expect(rows.at(-1)?.end).toBe(1175);
  });

  it("adds period 8 when asked", () => {
    expect(periodRows(1260).at(-1)?.label).toBe("8");
  });
});

describe("refusalMessage", () => {
  const plan = [c("1", ["4/W"], { code: "GEX039" })];
  const say = (course: Course, p: Course[] = plan) => refusalMessage(course, canAdd(p, course), p);

  it("names the clashing course, the day and the time", () => {
    expect(say(c("2", ["*4/W"]))).toBe("Clashes with GEX039 on Wednesday, 14:00 to 15:15.");
  });

  it("explains a duplicate by code", () => {
    expect(say(c("9", ["1/F"], { code: "GEX039", lang: "J" }))).toBe(
      "GEX039 is already in this plan.",
    );
  });

  it("explains no time and a full plan", () => {
    expect(say(c("3", []))).toBe("ABC3 has no set time, so it cannot go on the timetable.");
    const full = Array.from({ length: 20 }, (_, i) => c(`f${i}`, []));
    expect(refusalMessage(c("x", ["1/M"]), { ok: false, reason: "full", with: [] }, full)).toBe(
      "A plan holds at most 20 courses.",
    );
  });

  it("says nothing for a course that can be added", () => {
    expect(say(c("4", ["1/F"]))).toBe("");
  });
});
