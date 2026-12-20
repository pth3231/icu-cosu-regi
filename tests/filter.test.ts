import { describe, expect, it } from "vitest";
import type { Course } from "../src/timetable/catalog";
import { searchCourses } from "../src/timetable/filter";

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
