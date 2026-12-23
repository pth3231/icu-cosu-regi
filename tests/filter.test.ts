import { describe, expect, it } from "vitest";
import type { Course } from "../src/timetable/catalog";
import { searchCourses } from "../src/timetable/filter";
import { OFFICIAL, slotRange, type Times } from "../src/timetable/schedule";

const c = (id: string, over: Partial<Course> = {}): Course => ({
  id,
  code: `ABC${id}`,
  section: "",
  title: `Course ${id}`,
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

const list = [
  c("1", {
    code: "GEX001",
    title: "Introduction to Ethics",
    titleJa: "倫理入門",
    lang: "J",
    instructors: ["SAMPLE, Aiko", "SAMPLE, Ben"],
  }),
  c("2", { code: "BIO210", title: "Cell Biology", lang: "E", instructors: ["SAMPLE, Chie"] }),
  c("3", {
    code: "BIO210",
    section: "B",
    title: "Cell Biology",
    lang: "J",
    instructors: ["SAMPLE, Dai"],
  }),
  c("4", { code: "ELA101", title: "English Lab", lang: "O", instructors: [] }),
];
const ids = (xs: Course[]) => xs.map((x) => x.id);

describe("searchCourses", () => {
  it("returns everything, sorted by code then section, when nothing is asked", () => {
    expect(ids(searchCourses(list, {}, OFFICIAL))).toEqual(["2", "3", "4", "1"]);
  });

  it("matches code, title, Japanese title and instructors, ignoring case and width", () => {
    expect(ids(searchCourses(list, { text: "gex" }, OFFICIAL))).toEqual(["1"]);
    expect(ids(searchCourses(list, { text: "CELL" }, OFFICIAL))).toEqual(["2", "3"]);
    expect(ids(searchCourses(list, { text: "倫理" }, OFFICIAL))).toEqual(["1"]);
    expect(ids(searchCourses(list, { text: "ｂｅｎ" }, OFFICIAL))).toEqual(["1"]);
  });

  it("needs every word to match, in any order", () => {
    expect(ids(searchCourses(list, { text: "bio dai" }, OFFICIAL))).toEqual(["3"]);
    expect(ids(searchCourses(list, { text: "dai bio" }, OFFICIAL))).toEqual(["3"]);
    expect(ids(searchCourses(list, { text: "bio zzz" }, OFFICIAL))).toEqual([]);
  });

  it("filters by language", () => {
    expect(ids(searchCourses(list, { lang: "J" }, OFFICIAL))).toEqual(["3", "1"]);
    expect(ids(searchCourses(list, { lang: "J", text: "bio" }, OFFICIAL))).toEqual(["3"]);
  });

  it("treats blank text as no text", () => {
    expect(searchCourses(list, { text: "   " }, OFFICIAL)).toHaveLength(4);
  });
});

describe("searchCourses with a time slot", () => {
  const cell = (period: number, day: "M" | "TU" | "W") =>
    slotRange({ day, period, super: false }, OFFICIAL);
  const pool = [
    c("1", { code: "AAA100", slots: ["3/M", "3/W"] }),
    c("2", { code: "BBB100", slots: ["3/M"] }),
    c("3", { code: "CCC100", slots: ["4/M"] }),
    c("4", { code: "DDD100", slots: ["*4/W"] }),
    c("5", { code: "EEE100", slots: [] }),
  ];

  it("keeps only super classes when the super strip is picked", () => {
    const slot = { ...slotRange({ day: "W", period: 4, super: true }, OFFICIAL), super: true };
    const all = [c("1", { slots: ["*4/W"] }), c("2", { slots: ["4/W"] })];
    expect(searchCourses(all, { slot }, OFFICIAL).map((x) => x.id)).toEqual(["1"]);
  });

  it("keeps the courses that meet the slot", () => {
    expect(ids(searchCourses(pool, { slot: cell(3, "M") }, OFFICIAL))).toEqual(["1", "2"]);
    expect(ids(searchCourses(pool, { slot: cell(3, "TU") }, OFFICIAL))).toEqual([]);
  });

  it("counts a super block that overlaps the period", () => {
    expect(ids(searchCourses(pool, { slot: cell(4, "W") }, OFFICIAL))).toEqual(["4"]);
  });

  it("drops courses that would clash with the plan, or that are already in it", () => {
    const plan = [c("9", { code: "ZZZ900", slots: ["3/M"] })];
    expect(ids(searchCourses(pool, { slot: cell(3, "M"), plan }, OFFICIAL))).toEqual([]);
    const planW = [c("8", { code: "YYY800", slots: ["3/W"] })];
    expect(ids(searchCourses(pool, { slot: cell(3, "M"), plan: planW }, OFFICIAL))).toEqual(["2"]);
    // Course 2 is in the plan, so it is not offered again, and course 1 clashes with it on Monday 3rd period.
    expect(
      ids(searchCourses(pool, { slot: cell(3, "M"), plan: [pool[1] as Course] }, OFFICIAL)),
    ).toEqual([]);
  });

  it("meets the slot and checks the plan at the times it is given", () => {
    // Period 3 runs into super period 4 (13:20), so course 4 meets it and then clashes with it.
    const times: Times = {
      ...OFFICIAL,
      normal: { ...OFFICIAL.normal, 3: [720, 810], 4: [850, 915] },
    };
    const third = slotRange({ day: "W", period: 3, super: false }, times);
    expect(ids(searchCourses(pool, { slot: third }, times))).toEqual(["1", "4"]);
    const fourth = slotRange({ day: "W", period: 4, super: false }, times);
    const plan = [c("9", { code: "ZZZ900", slots: ["3/W"] })];
    expect(ids(searchCourses(pool, { slot: fourth }, times))).toEqual(["4"]);
    expect(ids(searchCourses(pool, { slot: fourth, plan }, times))).toEqual([]);
  });

  it("combines with text and language", () => {
    expect(ids(searchCourses(pool, { slot: cell(3, "M"), text: "bbb" }, OFFICIAL))).toEqual(["2"]);
  });
});

describe("searchCourses with majors", () => {
  // Guesses: the major ids are made up. ELA101 has no major.
  const majorsOf = { GEX001: ["ge"], BIO210: ["bio", "env"] };

  it("keeps everything when no major is picked", () => {
    expect(ids(searchCourses(list, { majorsOf }, OFFICIAL))).toEqual(["2", "3", "4", "1"]);
    expect(ids(searchCourses(list, { majors: [], majorsOf }, OFFICIAL))).toEqual([
      "2",
      "3",
      "4",
      "1",
    ]);
  });

  it("keeps the courses of one major and drops a course that has none", () => {
    expect(ids(searchCourses(list, { majors: ["env"], majorsOf }, OFFICIAL))).toEqual(["2", "3"]);
  });

  it("keeps a course that has any of two majors", () => {
    expect(ids(searchCourses(list, { majors: ["ge", "bio"], majorsOf }, OFFICIAL))).toEqual([
      "2",
      "3",
      "1",
    ]);
  });

  it("combines with text, language and slot", () => {
    const majors = ["ge", "bio"];
    expect(ids(searchCourses(list, { majors, majorsOf, text: "cell" }, OFFICIAL))).toEqual([
      "2",
      "3",
    ]);
    expect(ids(searchCourses(list, { majors, majorsOf, lang: "J" }, OFFICIAL))).toEqual(["3", "1"]);
    const pool = [c("1", { code: "BIO210" }), c("2", { code: "GEX001", slots: ["4/M"] }), c("3")];
    const slot = slotRange({ day: "M", period: 3, super: false }, OFFICIAL);
    expect(ids(searchCourses(pool, { majors, majorsOf, slot }, OFFICIAL))).toEqual(["1"]);
  });
});
