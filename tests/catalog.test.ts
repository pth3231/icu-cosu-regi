import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validateCatalog } from "../src/timetable/catalog";
import { validateMajors } from "../src/timetable/majors";

const course = (over: Record<string, unknown> = {}) => ({
  id: "30001",
  code: "GEX001",
  section: "",
  title: "X: Sample course",
  titleJa: "サンプル",
  lang: "J",
  credits: 3,
  creditsCounted: true,
  creditsText: "3",
  instructors: ["SAMPLE, Aiko"],
  slots: ["3/M", "3/W"],
  room: "",
  mode: "Face to Face",
  note: "",
  ...over,
});
const catalog = (courses: unknown[] = [course()], over: Record<string, unknown> = {}) => ({
  term: "2026A",
  season: "Autumn",
  updated: "2026-12-01",
  courses,
  ...over,
});
const errorsOf = (input: unknown) => {
  const r = validateCatalog(input);
  return r.ok ? [] : r.errors;
};

describe("validateCatalog", () => {
  it("accepts a good catalog", () => {
    expect(validateCatalog(catalog()).ok).toBe(true);
  });

  it("accepts a course with no slots, no language and no credits", () => {
    expect(validateCatalog(catalog([course({ slots: [], lang: "", credits: null })])).ok).toBe(
      true,
    );
  });

  it("accepts lab blocks as regular slots, and period 8", () => {
    const c = course({ slots: ["4/M", "5/M", "6/M", "7/M"] });
    expect(validateCatalog(catalog([c, course({ id: "30002", slots: ["8/TU", "8/W"] })])).ok).toBe(
      true,
    );
  });

  it("no longer has a separate optional slots field", () => {
    expect(validateCatalog(catalog([course({ optionalSlots: [] })])).ok).toBe(false);
  });

  it.each([
    ["not an object", null],
    ["a string", "x"],
    ["missing courses", { term: "2026A", season: "Autumn", updated: "2026-12-01" }],
  ])("rejects %s", (_n, input) => {
    expect(validateCatalog(input).ok).toBe(false);
  });

  it.each([
    ["bad term id", { term: "2026X" }],
    ["season that does not match the term letter", { season: "Winter" }],
    ["bad date", { updated: "1 Dec 2026" }],
    ["unknown top-level key", { owner: "someone" }],
  ])("rejects %s", (_n, over) => {
    expect(validateCatalog(catalog([course()], over)).ok).toBe(false);
  });

  it.each([
    ["unknown slot notation", { slots: ["3/X"] }],
    ["a slot still in parentheses", { slots: ["(5/M"] }],
    ["super period on Tuesday", { slots: ["*4/TU"] }],
    ["super period on Saturday", { slots: ["*5/SA"] }],
    ["empty id", { id: "" }],
    ["missing code", { code: undefined }],
    ["bad language", { lang: "X" }],
    ["negative credits", { credits: -1 }],
    ["credits as text", { credits: "3" }],
    ["instructors not a list", { instructors: "SAMPLE, Aiko" }],
    ["unknown key (could be personal data)", { loginId: "someone" }],
  ])("rejects a course with %s", (_n, over) => {
    expect(validateCatalog(catalog([course(over)])).ok).toBe(false);
  });

  it.each([
    ["an id that is not a number", { id: "300a1" }],
    ["an id with a line break", { id: "30001\n" }],
    ["an id of 11 digits", { id: "1".repeat(11) }],
    ["a text over 500 characters", { title: "x".repeat(501) }],
    ["a name over 500 characters", { instructors: ["x".repeat(501)] }],
    ["more than 50 instructors", { instructors: Array(51).fill("SAMPLE, Aiko") }],
    ["more than 50 slots", { slots: Array(51).fill("3/M") }],
    ["more than 50 practice slots", { practice: Array(51).fill("3/M") }],
  ])("rejects a course with %s", (_n, over) => {
    expect(validateCatalog(catalog([course(over)])).ok).toBe(false);
  });

  it("accepts ids, texts and lists up to their limits", () => {
    const c = course({
      id: "1".repeat(10),
      note: "x".repeat(500),
      instructors: Array(50).fill("x".repeat(500)),
    });
    expect(errorsOf(catalog([c]))).toEqual([]);
  });

  it("does not repeat an id it refuses", () => {
    expect(errorsOf(catalog([course({ id: "someone" })])).join("\n")).not.toContain("someone");
  });

  it("rejects duplicate ids and names the id", () => {
    const errors = errorsOf(catalog([course(), course()]));
    expect(errors.join("\n")).toContain("30001");
    expect(errors.join("\n")).toMatch(/duplicate/i);
  });

  it("reports every problem, not just the first", () => {
    expect(
      errorsOf(catalog([course({ slots: ["3/X"] }), course({ id: "2", lang: "X" })])).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("does not repeat free text values in its messages", () => {
    const msg = errorsOf(catalog([course({ title: 5, note: "secret-note" })])).join("\n");
    expect(msg).not.toContain("secret-note");
  });
});

describe("the sample catalog", () => {
  const dir = "public/catalog";
  const all = readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "index.json");
  const files = all.filter((f) => f !== "majors.json");

  it("exists", () => {
    expect(files).toContain("2026A.json");
  });

  it.each(files)("%s passes the validator", (f) => {
    const r = validateCatalog(JSON.parse(readFileSync(`${dir}/${f}`, "utf8")));
    expect(r.ok ? [] : r.errors).toEqual([]);
  });

  it("has an index that lists exactly the catalog files", () => {
    const index = JSON.parse(readFileSync(`${dir}/index.json`, "utf8"));
    expect(index.terms.map((t: { term: string }) => t.term)).toEqual(
      files.map((f) => f.replace(".json", "")).sort(),
    );
    for (const t of index.terms) {
      const c = JSON.parse(readFileSync(`${dir}/${t.term}.json`, "utf8"));
      expect(t).toEqual({ term: c.term, season: c.season, updated: c.updated });
    }
  });

  it("has a valid majors file whose date is in the index, or neither", () => {
    const index = JSON.parse(readFileSync(`${dir}/index.json`, "utf8"));
    if (!all.includes("majors.json")) {
      expect(index).not.toHaveProperty("majors");
      return;
    }
    const r = validateMajors(JSON.parse(readFileSync(`${dir}/majors.json`, "utf8")));
    if (!r.ok) throw new Error(r.errors.join("\n"));
    expect(index.majors).toBe(r.data.updated);
  });

  it("covers every day, every period, super periods and the odd cases", () => {
    const r = validateCatalog(
      JSON.parse(readFileSync("tests/fixtures/catalog/2026A.json", "utf8")),
    );
    if (!r.ok) throw new Error("invalid");
    const cs = r.catalog.courses;
    const slots = cs.flatMap((c) => c.slots);
    for (const d of ["M", "TU", "W", "TH", "F", "SA"])
      expect(slots.some((s) => s.endsWith(`/${d}`))).toBe(true);
    for (let p = 1; p <= 8; p++)
      expect(slots.some((s) => s.replace("*", "").startsWith(`${p}/`))).toBe(true);
    expect(slots.some((s) => s.startsWith("*"))).toBe(true);
    expect(cs.length).toBeGreaterThanOrEqual(28);
    expect(new Set(cs.map((c) => c.lang))).toEqual(new Set(["J", "E", "O", ""]));
    expect(cs.some((c) => c.slots.length === 0)).toBe(true);
    expect(cs.some((c) => !c.creditsCounted)).toBe(true);
    expect(cs.some((c) => c.slots.length >= 4)).toBe(true);
    expect(cs.some((c) => c.credits !== null && !Number.isInteger(c.credits))).toBe(true);
    expect(cs.some((c) => c.slots.length === 3)).toBe(true);
  });
});

describe("practice slots", () => {
  const base = {
    id: "1",
    code: "ABC100",
    section: "",
    title: "T",
    titleJa: "",
    lang: "E",
    credits: 3,
    creditsCounted: true,
    creditsText: "3",
    instructors: [],
    slots: ["4/M", "5/M"],
    room: "",
    mode: "",
    note: "",
  };
  const check = (practice: unknown) =>
    validateCatalog({
      term: "2026A",
      season: "Autumn",
      updated: "2026-01-01",
      courses: [{ ...base, practice }],
    }).ok;

  it("are optional and must be some of the course's slots", () => {
    expect(check(["5/M"])).toBe(true);
    expect(check(["6/M"])).toBe(false);
    expect(check("5/M")).toBe(false);
  });
});
