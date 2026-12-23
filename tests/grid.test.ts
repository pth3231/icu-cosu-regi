import { describe, expect, it } from "vitest";
import type { Course } from "../src/timetable/catalog";
import { blocksOf, gridShape, lanes, periodRows, refusalMessage } from "../src/timetable/grid";
import { canAdd } from "../src/timetable/plan";
import { type Day, OFFICIAL, type Times } from "../src/timetable/schedule";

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

const normal = (over: Times["normal"]): Times => ({
  ...OFFICIAL,
  normal: { ...OFFICIAL.normal, ...over },
});

describe("blocksOf", () => {
  it("makes one block per slot with real times, in minutes", () => {
    const bs = blocksOf([c("1", ["3/M", "5/TU"])], OFFICIAL);
    expect(bs).toEqual([
      { id: "1", code: "ABC1", day: "M", start: 695, end: 770, super: false, practice: false },
      { id: "1", code: "ABC1", day: "TU", start: 925, end: 1000, super: false, practice: false },
    ]);
  });

  it("draws a super block taller than a normal one", () => {
    const [sup] = blocksOf([c("1", ["*4/W"])], OFFICIAL);
    const [norm] = blocksOf([c("2", ["4/W"])], OFFICIAL);
    expect(sup?.super).toBe(true);
    expect((sup?.end ?? 0) - (sup?.start ?? 0)).toBeGreaterThan(
      (norm?.end ?? 0) - (norm?.start ?? 0),
    );
  });

  it("follows the times it is given", () => {
    const [b] = blocksOf([c("1", ["3/M"])], normal({ 3: [705, 780] }));
    expect(b).toMatchObject({ start: 705, end: 780 });
  });

  it("skips a course with no set time and a slot it cannot read", () => {
    expect(blocksOf([c("1", []), c("2", ["??"])], OFFICIAL)).toEqual([]);
  });
});

describe("gridShape", () => {
  it("shows Monday to Friday and up to period 7 by default", () => {
    expect(gridShape([], OFFICIAL)).toEqual({
      days: ["M", "TU", "W", "TH", "F", "SA"],
      start: 520,
      end: 1175,
    });
  });

  it("keeps Saturday when a block is on it", () => {
    expect(gridShape(blocksOf([c("1", ["2/SA"])], OFFICIAL), OFFICIAL).days).toEqual([
      "M",
      "TU",
      "W",
      "TH",
      "F",
      "SA",
    ]);
  });

  it("grows to period 8 only when a block needs it", () => {
    expect(gridShape(blocksOf([c("1", ["8/TH"])], OFFICIAL), OFFICIAL).end).toBe(1260);
    expect(gridShape(blocksOf([c("1", ["*7/M"])], OFFICIAL), OFFICIAL).end).toBe(1260);
  });

  it("starts before period 1, but never before midnight", () => {
    expect(gridShape([], normal({ 1: [540, 600] })).start).toBe(535);
    expect(gridShape([], normal({ 1: [3, 600] })).start).toBe(0);
  });

  it("starts at the earliest block when one is before period 1", () => {
    const times: Times = { ...OFFICIAL, super: { ...OFFICIAL.super, 4: [480, 600] } };
    expect(gridShape(blocksOf([c("1", ["*4/M"])], times), times).start).toBe(480);
  });

  it("ends after period 7, after period 8, or at a later block", () => {
    const moved = normal({ 7: [1100, 1180], 8: [1190, 1270] });
    expect(gridShape([], moved).end).toBe(1185);
    expect(gridShape(blocksOf([c("1", ["8/M"])], moved), moved).end).toBe(1275);
    const late: Times = { ...OFFICIAL, super: { ...OFFICIAL.super, 7: [1095, 1320] } };
    expect(gridShape(blocksOf([c("1", ["*7/M"])], late), late).end).toBe(1320);
  });
});

describe("periodRows", () => {
  const rowsOf = (plan: Course[], times: Times) =>
    periodRows(times, gridShape(blocksOf(plan, times), times));

  it("keeps today's rows with the official times", () => {
    const today = [
      { label: "1", start: 520, end: 605 },
      { label: "2", start: 605, end: 690 },
      { label: "3", start: 690, end: 775 },
      { label: "Lunch", start: 775, end: 835 },
      { label: "4", start: 835, end: 920 },
      { label: "5", start: 920, end: 1005 },
      { label: "6", start: 1005, end: 1090 },
      { label: "7", start: 1090, end: 1175 },
    ];
    expect(rowsOf([], OFFICIAL)).toEqual(today);
    expect(rowsOf([c("1", ["8/M"])], OFFICIAL)).toEqual([
      ...today,
      { label: "8", start: 1175, end: 1260 },
    ]);
  });

  it("moves the lines around period 3 when period 3 moves", () => {
    const rows = rowsOf([], normal({ 3: [705, 780] }));
    expect(rows.slice(1, 5)).toEqual([
      { label: "2", start: 605, end: 695 },
      { label: "3", start: 695, end: 785 },
      { label: "Lunch", start: 785, end: 835 },
      { label: "4", start: 835, end: 920 },
    ]);
  });

  it("turns over halfway through unequal breaks, rounded down, with no gap", () => {
    // Breaks of 15, 20 and none, then a block that ends after period 8.
    const times: Times = {
      normal: { ...OFFICIAL.normal, 2: [615, 675], 5: [935, 1010], 6: [1010, 1085] },
      super: { ...OFFICIAL.super, 7: [1095, 1320] },
    };
    const rows = rowsOf([c("1", ["*7/M"])], times);
    expect(rows.map((r) => r.start)).toEqual([520, 607, 685, 775, 835, 925, 1010, 1090, 1175]);
    for (let i = 1; i < rows.length; i++) expect(rows[i]?.start).toBe(rows[i - 1]?.end);
    expect(rows.at(-1)).toEqual({ label: "8", start: 1175, end: 1320 });
  });

  it("shows period 8 only when the day runs past period 7", () => {
    const times = normal({ 7: [1100, 1180], 8: [1190, 1270] });
    expect(rowsOf([c("1", ["7/M"])], times).at(-1)).toMatchObject({ label: "7", end: 1185 });
    expect(rowsOf([c("1", ["8/M"])], times).at(-1)).toMatchObject({ label: "8", end: 1275 });
  });

  it("covers the day without gaps: each row runs to the next row's start, with lunch between 3 and 4", () => {
    const rows = periodRows(OFFICIAL, { start: 520, end: 1175 });
    expect(rows.map((r) => r.label)).toEqual(["1", "2", "3", "Lunch", "4", "5", "6", "7"]);
    for (let i = 1; i < rows.length; i++) expect(rows[i]?.start).toBe(rows[i - 1]?.end);
    expect(rows[0]?.start).toBe(520);
    expect(rows.at(-1)?.end).toBe(1175);
  });

  it("adds period 8 when asked", () => {
    expect(periodRows(OFFICIAL, { start: 520, end: 1260 }).at(-1)?.label).toBe("8");
  });
});

describe("lanes", () => {
  const b = (day: Day, start: number, end: number) => ({ day, start, end });

  it("gives a block that overlaps nothing the whole column", () => {
    expect(lanes([])).toEqual([]);
    expect(lanes([b("M", 0, 60), b("M", 60, 120), b("TU", 0, 60)])).toEqual([
      { lane: 0, of: 1 },
      { lane: 0, of: 1 },
      { lane: 0, of: 1 },
    ]);
  });

  it("puts overlapping blocks side by side, answering in the order given", () => {
    expect(lanes([b("M", 50, 120), b("TU", 0, 60), b("M", 0, 60)])).toEqual([
      { lane: 1, of: 2 },
      { lane: 0, of: 1 },
      { lane: 0, of: 2 },
    ]);
  });

  it("reuses a lane once it is free, and shares one width through a chain of overlaps", () => {
    expect(lanes([b("M", 0, 60), b("M", 50, 120), b("M", 110, 180), b("M", 180, 240)])).toEqual([
      { lane: 0, of: 2 },
      { lane: 1, of: 2 },
      { lane: 0, of: 2 },
      { lane: 0, of: 1 },
    ]);
  });

  it("never hides a block behind another with the same time", () => {
    expect(lanes([b("F", 0, 60), b("F", 0, 60), b("F", 0, 60)])).toEqual([
      { lane: 0, of: 3 },
      { lane: 1, of: 3 },
      { lane: 2, of: 3 },
    ]);
  });
});

describe("refusalMessage", () => {
  const plan = [c("1", ["4/W"], { code: "GEX039" })];
  const say = (course: Course, p: Course[] = plan) =>
    refusalMessage(course, canAdd(p, course, OFFICIAL), p, OFFICIAL);

  it("names the clashing course, the day and the time", () => {
    expect(say(c("2", ["*4/W"]))).toBe("Clashes with GEX039 on Wednesday, 14:00 to 15:15.");
  });

  it("names the clash at the times it is given", () => {
    const times = normal({ 4: [850, 915] });
    const course = c("2", ["*4/W"]);
    expect(refusalMessage(course, canAdd(plan, course, times), plan, times)).toBe(
      "Clashes with GEX039 on Wednesday, 14:10 to 15:15.",
    );
  });

  it("explains a duplicate by code", () => {
    expect(say(c("9", ["1/F"], { code: "GEX039", lang: "J" }))).toBe(
      "GEX039 is already in this plan.",
    );
  });

  it("explains no time and a full plan", () => {
    expect(say(c("3", []))).toBe("ABC3 has no set time, so it cannot go on the timetable.");
    const full = Array.from({ length: 20 }, (_, i) => c(`f${i}`, []));
    expect(
      refusalMessage(c("x", ["1/M"]), { ok: false, reason: "full", with: [] }, full, OFFICIAL),
    ).toBe("A plan holds at most 20 courses.");
  });

  it("says nothing for a course that can be added", () => {
    expect(say(c("4", ["1/F"]))).toBe("");
  });
});
