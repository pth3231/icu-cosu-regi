import { describe, expect, it } from "vitest";
import { codesOfMajor, validateMajors } from "../src/timetable/majors";

// Guesses: the ids, names and course codes are made up, not read from ICUMap.
const majors = (over: Record<string, unknown> = {}) => ({
  updated: "2027-01-10",
  majors: [
    { id: "12", name: "Sample Biology" },
    { id: "ge_A-1", name: "Sample Category" },
  ],
  courses: { BIO101: ["12"], GEX001: ["ge_A-1"], HST210: ["12", "ge_A-1"] },
  ...over,
});
const errorsOf = (input: unknown) => {
  const r = validateMajors(input);
  return r.ok ? [] : r.errors;
};
const many = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `m${i}`, name: `Sample ${i}` }));

describe("validateMajors", () => {
  it("accepts a good file and gives its data back", () => {
    expect(validateMajors(majors())).toEqual({ ok: true, data: majors() });
  });

  it.each([
    ["an id of 32 characters", { majors: [{ id: "a".repeat(32), name: "S" }], courses: {} }],
    ["a name of 80 characters", { majors: [{ id: "1", name: "S".repeat(80) }], courses: {} }],
    ["80 majors", { majors: many(80), courses: {} }],
    ["codes with 2 and 5 letters", { courses: { AB100: ["12"], ABCDE100: ["12"] } }],
  ])("accepts %s", (_n, over) => {
    expect(errorsOf(majors(over))).toEqual([]);
  });

  it.each([
    ["null", null],
    ["a list", []],
    ["a string", "x"],
  ])("rejects %s", (_n, input) => {
    expect(errorsOf(input)).not.toEqual([]);
  });

  it.each([
    ["an unknown top-level key", { owner: "someone" }],
    ["an unknown key in a major", { majors: [{ id: "12", name: "S", x: 1 }], courses: {} }],
    ["a bad date", { updated: "10 Jan 2027" }],
    ["no date", { updated: undefined }],
    ["majors that are not a list", { majors: {}, courses: {} }],
    ["a major that is not an object", { majors: [null], courses: {} }],
    ["an empty id", { majors: [{ id: "", name: "S" }], courses: {} }],
    ["an id of 33 characters", { majors: [{ id: "a".repeat(33), name: "S" }], courses: {} }],
    ["an id with another character", { majors: [{ id: "1 2", name: "S" }], courses: {} }],
    ["an id that is a number", { majors: [{ id: 12, name: "S" }], courses: {} }],
    ["an empty name", { majors: [{ id: "12", name: "" }], courses: {} }],
    ["a name of 81 characters", { majors: [{ id: "12", name: "S".repeat(81) }], courses: {} }],
    ["81 majors", { majors: many(81), courses: {} }],
    ["a repeated major id", { majors: [...many(1), ...many(1)], courses: {} }],
    ["courses that are a list", { courses: [] }],
    ["no courses key", { courses: undefined }],
    ["a code in lower case", { courses: { bio101: ["12"] } }],
    ["a code with 1 letter", { courses: { B101: ["12"] } }],
    ["a code with 6 letters", { courses: { ABCDEF101: ["12"] } }],
    ["a code with 4 digits", { courses: { BIO1010: ["12"] } }],
    ["a course with an unknown id", { courses: { BIO101: ["99"] } }],
    ["a course with a repeated id", { courses: { BIO101: ["12", "12"] } }],
    ["a course with no id", { courses: { BIO101: [] } }],
    ["a course whose ids are not a list", { courses: { BIO101: "12" } }],
  ])("rejects %s", (_n, over) => {
    expect(errorsOf(majors(over))).not.toEqual([]);
  });

  it("does not repeat a code of an unknown shape in its errors", () => {
    const errors = errorsOf(majors({ courses: { "some text": ["12", "12", "99"], other: [] } }));
    expect(errors).toHaveLength(2);
    expect(errors.join()).not.toMatch(/some text|other/);
  });

  it("reports every problem, not just the first", () => {
    expect(
      errorsOf(majors({ updated: "x", courses: { BIO101: ["99"] } })).length,
    ).toBeGreaterThanOrEqual(2);
  });
});

describe("codesOfMajor", () => {
  const data = {
    updated: "2027-01-10",
    majors: [
      { id: "12", name: "Sample Biology" },
      { id: "13", name: "Sample History" },
    ],
    courses: {
      BIO001: ["12"],
      BIO101: ["12"],
      BIO102: ["12", "13"],
      BIO201: ["12"],
      BIO301: ["12"],
      BIO401: ["12"],
      HST101: ["13"],
      HST201: ["13"],
    },
  };

  it("splits a major's codes by first digit: 1 is foundation, 2 and 3 are area", () => {
    expect(codesOfMajor(data, "12")).toEqual({
      foundation: ["BIO101", "BIO102"],
      area: ["BIO201", "BIO301"],
    });
    expect(codesOfMajor(data, "13")).toEqual({
      foundation: ["BIO102", "HST101"],
      area: ["HST201"],
    });
  });

  it("gives empty lists for a major the file does not have", () => {
    expect(codesOfMajor(data, "99")).toEqual({ foundation: [], area: [] });
  });
});
