import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ParseError, parseCatalogs } from "../scripts/catalog/parse";
import { academicYear, buildUpdate } from "../scripts/catalog/run";
import type { Catalog, Course } from "../src/timetable/catalog";
import { validateCatalog } from "../src/timetable/catalog";

const html = readFileSync("tests/fixtures/courses-sample.html", "utf8");
const DATE = "2026-12-20";
const base = () => parseCatalogs(html, "2026-11-01");
const page = (over: Partial<{ year: number; html: string; optional: boolean }> = {}) => ({
  year: 2026,
  html,
  optional: false,
  ...over,
});

describe("academicYear (ICU's year starts in April)", () => {
  it.each([
    ["2026-04-01", 2026],
    ["2026-12-20", 2026],
    ["2027-01-15", 2026],
    ["2027-03-31", 2026],
    ["2027-04-01", 2027],
  ])("%s is academic year %i", (date, year) => expect(academicYear(date)).toBe(year));
});

describe("buildUpdate", () => {
  it("publishes a first run and writes one file per term", () => {
    const r = buildUpdate({ prev: [], pages: [page()], date: DATE });
    expect(r.verdict).toBe("publish");
    expect(r.files.map((f) => f.path).sort()).toEqual([
      "public/catalog/2026A.json",
      "public/catalog/2026S.json",
      "public/catalog/2026W.json",
      "public/catalog/index.json",
    ]);
    for (const f of r.files.filter((f) => !f.path.endsWith("index.json"))) {
      const v = validateCatalog(JSON.parse(f.content));
      expect(v.ok).toBe(true);
      expect(f.content.endsWith("}\n")).toBe(true);
      expect(JSON.parse(f.content).updated).toBe(DATE);
    }
    expect(r.report.split("\n")[0]).toMatch(/^# Catalog update 2026-12-20: publish/);
  });

  it("writes nothing when nothing changed", () => {
    const r = buildUpdate({ prev: base(), pages: [page()], date: DATE });
    expect(r.verdict).toBe("unchanged");
    expect(r.files).toEqual([]);
  });

  it("writes only the terms that changed and keeps the others as they were", () => {
    const prev = base();
    const winter = prev.find((c) => c.term === "2026W") as Catalog;
    winter.courses = winter.courses.map((c) => ({ ...c, instructors: ["SAMPLE, Old"] }));
    const r = buildUpdate({ prev, pages: [page()], date: DATE });
    expect(r.files.map((f) => f.path)).toEqual([
      "public/catalog/2026W.json",
      "public/catalog/index.json",
    ]);
    const index = JSON.parse(r.files[1]?.content ?? "{}");
    // Each date is the one in the term's own file: the unchanged files are not written again.
    expect(index.terms.map((t: Catalog) => [t.term, t.updated])).toEqual([
      ["2026A", "2026-11-01"],
      ["2026S", "2026-11-01"],
      ["2026W", DATE],
    ]);
  });

  it("keeps an older term listed in the index when the run does not fetch it", () => {
    const prev = [
      ...base(),
      { term: "2025A", season: "Autumn", updated: "2025-10-01", courses: base()[0]?.courses ?? [] },
    ];
    const spring = prev.find((c) => c.term === "2026S") as Catalog;
    spring.courses[0] = { ...(spring.courses[0] as Course), instructors: ["SAMPLE, Old"] };
    const r = buildUpdate({ prev, pages: [page()], date: DATE });
    expect(r.verdict).toBe("publish");
    expect(r.files.map((f) => f.path)).toEqual([
      "public/catalog/2026S.json",
      "public/catalog/index.json",
    ]);
    const index = JSON.parse(r.files[1]?.content ?? "{}");
    expect(index.terms.map((t: { term: string }) => t.term)).toEqual([
      "2025A",
      "2026A",
      "2026S",
      "2026W",
    ]);
  });

  it("keeps the date of the major list in the index, and adds none without one", () => {
    const index = (majors?: string) => {
      const r = buildUpdate({ prev: [], pages: [page()], date: DATE, majors });
      return JSON.parse(r.files.find((f) => f.path.endsWith("index.json"))?.content ?? "{}");
    };
    expect(index("2026-11-05").majors).toBe("2026-11-05");
    expect(index()).not.toHaveProperty("majors");
  });

  it("keeps the past year's terms after April, and reports no change as unchanged", () => {
    const courses = base()[0]?.courses ?? [];
    const past: Catalog[] = base();
    const next: Catalog[] = buildUpdate({
      prev: [],
      pages: [page({ year: 2027 })],
      date: "2027-04-06",
    }).files.flatMap((f) => (f.path.endsWith("index.json") ? [] : [JSON.parse(f.content)]));
    expect(courses.length).toBeGreaterThan(0);
    const r = buildUpdate({
      prev: [...past, ...next],
      pages: [page({ year: 2027 })],
      date: "2027-04-06",
    });
    expect(r.verdict).toBe("unchanged");
    expect(r.files).toEqual([]);
  });

  it("rejects, and writes nothing, when the new page has far fewer courses", () => {
    const prev = base();
    const spring = prev.find((c) => c.term === "2026S") as Catalog;
    spring.courses = [...spring.courses, ...spring.courses.map((c) => ({ ...c, id: `x${c.id}` }))];
    const r = buildUpdate({ prev, pages: [page()], date: DATE });
    expect(r.verdict).toBe("reject");
    expect(r.files).toEqual([]);
    expect(r.report.split("\n")[0]).toMatch(/rejected/);
  });

  it("rejects when a known term of the run's years is missing from the page", () => {
    const prev = [
      ...base(),
      { term: "2027A", season: "Autumn", updated: "2027-10-01", courses: base()[0]?.courses ?? [] },
    ];
    expect(buildUpdate({ prev, pages: [page()], date: DATE }).verdict).toBe("reject");
  });

  it("skips an optional year that has no results yet, but says so", () => {
    const r = buildUpdate({
      prev: [],
      pages: [
        page(),
        page({ year: 2027, optional: true, html: "<html><body>No data</body></html>" }),
      ],
      date: DATE,
    });
    expect(r.verdict).toBe("publish");
    expect(r.skipped).toEqual([2027]);
    expect(r.report).toContain("2027");
  });

  it("fails the run when a required year cannot be read", () => {
    expect(() =>
      buildUpdate({ prev: [], pages: [page({ html: "<html></html>" })], date: DATE }),
    ).toThrow(ParseError);
  });

  it("still fails when an optional year has a real problem, not just no results", () => {
    const broken = html.replace("3/M,3/W,3/F", "3/M,3/X,3/F");
    expect(() =>
      buildUpdate({
        prev: [],
        pages: [page(), page({ year: 2027, optional: true, html: broken })],
        date: DATE,
      }),
    ).toThrow(ParseError);
  });

  it("refuses the same term on two pages", () => {
    expect(() =>
      buildUpdate({ prev: [], pages: [page(), page({ year: 2027, optional: true })], date: DATE }),
    ).toThrow(ParseError);
  });
});
