import { describe, expect, it } from "vitest";
import type { Course } from "../src/timetable/catalog";
import { searchCourses } from "../src/timetable/filter";
import { slotRange } from "../src/timetable/schedule";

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
    expect(ids(searchCourses(list, {}))).toEqual(["2", "3", "4", "1"]);
  });

  it("matches code, title, Japanese title and instructors, ignoring case and width", () => {
    expect(ids(searchCourses(list, { text: "gex" }))).toEqual(["1"]);
    expect(ids(searchCourses(list, { text: "CELL" }))).toEqual(["2", "3"]);
    expect(ids(searchCourses(list, { text: "倫理" }))).toEqual(["1"]);
    expect(ids(searchCourses(list, { text: "ｂｅｎ" }))).toEqual(["1"]);
  });

  it("needs every word to match, in any order", () => {
    expect(ids(searchCourses(list, { text: "bio dai" }))).toEqual(["3"]);
    expect(ids(searchCourses(list, { text: "dai bio" }))).toEqual(["3"]);
    expect(ids(searchCourses(list, { text: "bio zzz" }))).toEqual([]);
  });

  it("filters by language", () => {
    expect(ids(searchCourses(list, { lang: "J" }))).toEqual(["3", "1"]);
    expect(ids(searchCourses(list, { lang: "J", text: "bio" }))).toEqual(["3"]);
  });

  it("treats blank text as no text", () => {
    expect(searchCourses(list, { text: "   " })).toHaveLength(4);
  });
});

describe("searchCourses with a time slot", () => {
  const cell = (period: number, day: "M" | "TU" | "W") => slotRange({ day, period, super: false });
  const pool = [
    c("1", { code: "AAA100", slots: ["3/M", "3/W"] }),
    c("2", { code: "BBB100", slots: ["3/M"] }),
    c("3", { code: "CCC100", slots: ["4/M"] }),
    c("4", { code: "DDD100", slots: ["*4/W"] }),
    c("5", { code: "EEE100", slots: [] }),
  ];

  it("keeps only super classes when the super strip is picked", () => {
    const slot = { ...slotRange({ day: "W", period: 4, super: true }), super: true };
    const all = [c("1", { slots: ["*4/W"] }), c("2", { slots: ["4/W"] })];
    expect(searchCourses(all, { slot }).map((x) => x.id)).toEqual(["1"]);
  });

  it("keeps the courses that meet the slot", () => {
    expect(ids(searchCourses(pool, { slot: cell(3, "M") }))).toEqual(["1", "2"]);
    expect(ids(searchCourses(pool, { slot: cell(3, "TU") }))).toEqual([]);
  });

  it("counts a super block that overlaps the period", () => {
    expect(ids(searchCourses(pool, { slot: cell(4, "W") }))).toEqual(["4"]);
  });

  it("drops courses that would clash with the plan, or that are already in it", () => {
    const plan = [c("9", { code: "ZZZ900", slots: ["3/M"] })];
    expect(ids(searchCourses(pool, { slot: cell(3, "M"), plan }))).toEqual([]);
    const planW = [c("8", { code: "YYY800", slots: ["3/W"] })];
    expect(ids(searchCourses(pool, { slot: cell(3, "M"), plan: planW }))).toEqual(["2"]);
    // Course 2 is in the plan, so it is not offered again, and course 1 clashes with it on Monday 3rd period.
    expect(ids(searchCourses(pool, { slot: cell(3, "M"), plan: [pool[1] as Course] }))).toEqual([]);
  });

  it("combines with text and language", () => {
    expect(ids(searchCourses(pool, { slot: cell(3, "M"), text: "bbb" }))).toEqual(["2"]);
  });
});
