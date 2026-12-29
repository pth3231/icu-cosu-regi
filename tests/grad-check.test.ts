import { describe, expect, it } from "vitest";
import {
  type Completed,
  check,
  entryYearOf,
  type Profile,
  parseProfile,
  type Report,
  repeatedCodes,
} from "../src/grad/check";
import type { Pattern, Rules } from "../src/grad/rules";

/** Codes in a row: series("BIO", 201, 3) is BIO201, BIO202, BIO203. */
const series = (prefix: string, from: number, n: number) =>
  Array.from({ length: n }, (_, i) => `${prefix}${from + i}`);

// The numbers of the seeded rules, with made-up course lists.
const RULES: Rules = {
  total: 130,
  required: ["GEX001"],
  thesis: ["STH391"],
  lines: [{ id: "pe", label: "Health", min: 2, match: { codes: [], prefixes: ["HPE"] } }],
  tracks: [
    {
      id: "ela3",
      name: "English, Stream 3",
      lines: [
        { id: "ela", label: "English", min: 22, match: { codes: [], prefixes: ["ELA"] } },
        { id: "ge", label: "General", min: 18, match: { codes: [], prefixes: ["GEN", "GEX"] } },
      ],
    },
    { id: "other", name: "Another stream", lines: [] },
  ],
  foundation: { min: 18, codes: ["NSF101"] },
  patterns: {
    single: [{ foundation: 6, area: 21, thesis: 9 }],
    majorMinor: [
      { foundation: 6, area: 21, thesis: 9 },
      { foundation: 6, area: 15, thesis: 0 },
    ],
    double: [
      { foundation: 6, area: 21, thesis: 9 },
      { foundation: 6, area: 30, thesis: 0 },
    ],
  },
  majors: [
    { id: "bio", name: "Biology", foundation: series("BIO", 101, 2), area: series("BIO", 201, 7) },
    {
      id: "chem",
      name: "Chemistry",
      foundation: series("CHM", 101, 2),
      area: series("CHM", 201, 10),
    },
    { id: "hist", name: "History", foundation: series("HST", 101, 2), area: ["HST201"] },
  ],
};

/** The rules with other lists for Biology and Chemistry. */
const withLists = (
  bio: Partial<Rules["majors"][number]>,
  chem: Partial<Rules["majors"][number]> = {},
): Rules => ({
  ...RULES,
  majors: RULES.majors.map((m) => ({
    ...m,
    ...(m.id === "bio" ? bio : m.id === "chem" ? chem : {}),
  })),
});

const took = (code: string, credits = 3, over: Partial<Completed> = {}): Completed => ({
  code,
  title: `Sample ${code}`,
  term: "2025S",
  credits,
  counted: true,
  ...over,
});
const profile = (over: Partial<Profile> = {}): Profile => ({
  entryYear: 2025,
  track: "other",
  pattern: "single",
  majors: ["bio"],
  ...over,
});
const BOTH = { pattern: "majorMinor", majors: ["bio", "chem"] } as const;
const both = (over: Partial<Profile> = {}) =>
  profile({ ...BOTH, majors: [...BOTH.majors], ...over });

// The spec gives no ids for the lines that do not come from the rules' own lines: these are them.
const THESIS = "thesis";
const FOUNDATION = "foundation";
const foundationOf = (major: string) => `foundation:${major}`;
const areaOf = (major: string) => `area:${major}`;

const line = (report: Report, id: string) => {
  const found = report.lines.filter((l) => l.id === id);
  expect(found, `lines with the id ${id}`).toHaveLength(1);
  return found[0];
};
const codesIn = (report: Report, id: string) =>
  line(report, id)
    ?.courses.map((c) => c.code)
    .sort();
const ids = (report: Report) => report.lines.map((l) => l.id).sort();
const earned = (report: Report) => Object.fromEntries(report.lines.map((l) => [l.id, l.earned]));

describe("the three patterns", () => {
  // Shared by all: ELA 9 + 6 + 4 + 3 = 22, General Education 6 x 3 = 18, HPE 1 + 1 = 2,
  // foundation 6 x 3 = 18 (6 from each of three majors), area 7 x 3 = 21, thesis 3 x 3 = 9.
  // 22 + 18 + 2 + 18 + 21 + 9 = 90.
  const base = [
    took("ELA030", 9),
    took("ELA031", 6),
    took("ELA032", 4),
    took("ELA060"),
    took("GEX001"),
    ...series("GEN", 101, 5).map((c) => took(c)),
    took("HPE001", 1),
    took("HPE003", 1),
    ...["BIO", "CHM", "HST"].flatMap((p) => series(p, 101, 2)).map((c) => took(c)),
    ...series("BIO", 201, 7).map((c) => took(c)),
    ...["2028S", "2028A", "2028W"].map((term) => took("STH391", 3, { term })),
  ];
  const common = { ela: 22, ge: 18, pe: 2, [FOUNDATION]: 18, [THESIS]: 9 };
  const first = { [foundationOf("bio")]: 6, [areaOf("bio")]: 21 };
  const second = (area: number) => ({ [foundationOf("chem")]: 6, [areaOf("chem")]: area });

  const cases: [Pattern, Completed[], Record<string, number>][] = [
    // 90 + 40 electives = 130.
    ["single", [...base, took("ELC101", 40)], { ...common, ...first }],
    // 90 + minor area 5 x 3 = 15 + 25 electives = 130.
    [
      "majorMinor",
      [...base, ...series("CHM", 201, 5).map((c) => took(c)), took("ELC101", 25)],
      { ...common, ...first, ...second(15) },
    ],
    // 90 + second area 10 x 3 = 30 + 10 electives = 130.
    [
      "double",
      [...base, ...series("CHM", 201, 10).map((c) => took(c)), took("ELC101", 10)],
      { ...common, ...first, ...second(30) },
    ],
  ];
  const student = (pattern: Pattern) =>
    profile({ track: "ela3", pattern, majors: pattern === "single" ? ["bio"] : ["bio", "chem"] });

  it.each(cases)("meets %s at exactly the minimum", (pattern, passed, minimums) => {
    const report = check(passed, RULES, student(pattern));
    expect(report.total).toMatchObject({ min: 130, earned: 130, status: "met" });
    expect(earned(report)).toEqual(minimums);
    for (const l of report.lines) expect(l).toMatchObject({ min: l.earned, status: "met" });
    expect(report.missingRequired).toEqual([]);
    expect(report.leftOut).toBe(0);
  });

  it.each(cases)("is short in %s with one credit less in a line", (pattern, passed, minimums) => {
    // The course that loses a credit, and every line it counts toward.
    const losses: [string, string[]][] = [
      ["ELA060", ["ela"]],
      ["GEN101", ["ge"]],
      ["HPE001", ["pe"]],
      ["BIO101", [foundationOf("bio"), FOUNDATION]],
      ["HST101", [FOUNDATION]],
      ["BIO201", [areaOf("bio")]],
      ["STH391", [THESIS]],
      ["ELC101", []],
    ];
    if (pattern !== "single")
      losses.push(["CHM101", [foundationOf("chem"), FOUNDATION]], ["CHM201", [areaOf("chem")]]);
    for (const [code, short] of losses) {
      const at = passed.findIndex((c) => c.code === code);
      const less = passed.map((c, i) => (i === at ? { ...c, credits: c.credits - 1 } : c));
      const report = check(less, RULES, student(pattern));
      expect(report.total, code).toMatchObject({ earned: 129, status: "short" });
      for (const [id, min] of Object.entries(minimums))
        expect(line(report, id), `${id} after ${code}`).toMatchObject(
          short.includes(id)
            ? { min, earned: min - 1, status: "short" }
            : { min, earned: min, status: "met" },
        );
    }
  });
});

describe("where a course counts", () => {
  it("shows every target at 0 with no records", () => {
    const report = check([], RULES, profile({ track: "ela3" }));
    expect(report.total).toMatchObject({ min: 130, earned: 0, status: "short", courses: [] });
    expect(earned(report)).toEqual({
      pe: 0,
      ela: 0,
      ge: 0,
      [THESIS]: 0,
      [FOUNDATION]: 0,
      [foundationOf("bio")]: 0,
      [areaOf("bio")]: 0,
    });
    for (const l of report.lines) expect(l).toMatchObject({ status: "short", courses: [] });
    expect(report).toMatchObject({ missingRequired: ["GEX001"], leftOut: 0 });
  });

  it("gives a line the label of the rules and the courses it took", () => {
    const course = took("HPE001", 1);
    const report = check([course], RULES, profile());
    expect(line(report, "pe")).toEqual({
      id: "pe",
      label: "Health",
      min: 2,
      earned: 1,
      status: "short",
      courses: [course],
    });
  });

  it("matches a prefix only with all the letters before the digits", () => {
    const passed = [took("GEN001"), took("GENX001"), took("XGEN001"), took("GE001")];
    const report = check(passed, RULES, profile({ track: "ela3" }));
    expect(codesIn(report, "ge")).toEqual(["GEN001"]);
    expect(report.total.earned).toBe(12);
  });

  it("does not match a prefix when no digits follow the letters", () => {
    const passed = [took("HPE"), took("HPE-X001"), took("HPEé01")];
    expect(line(check(passed, RULES, profile()), "pe")).toMatchObject({ earned: 0 });
  });

  it("matches a line by code as well as by prefix", () => {
    const match = { codes: ["SPT101"], prefixes: ["HPE"] };
    const rules = { ...RULES, lines: [{ id: "pe", label: "Health", min: 2, match }] };
    const report = check([took("SPT101", 1), took("HPE001", 1), took("SPT102")], rules, profile());
    expect(codesIn(report, "pe")).toEqual(["HPE001", "SPT101"]);
  });

  it("takes the first matching common line, then a track line, then a major", () => {
    const at = (id: string, codes: string[]) => ({
      id,
      label: id,
      min: 9,
      match: { codes, prefixes: [] },
    });
    const rules: Rules = {
      ...withLists({ foundation: ["AAA101"], area: ["AAA101", "BBB101", "CCC201"] }),
      lines: [at("one", ["AAA101"]), at("two", ["AAA101"])],
      tracks: [{ id: "t", name: "T", lines: [at("three", ["AAA101", "BBB101"])] }],
    };
    const passed = [took("AAA101"), took("BBB101"), took("CCC201")];
    const report = check(passed, rules, profile({ track: "t" }));
    expect(codesIn(report, "one")).toEqual(["AAA101"]);
    expect(codesIn(report, "two")).toEqual([]);
    expect(codesIn(report, "three")).toEqual(["BBB101"]);
    expect(codesIn(report, foundationOf("bio"))).toEqual([]);
    expect(codesIn(report, areaOf("bio"))).toEqual(["CCC201"]);
    expect(report.total.earned).toBe(9);
  });

  it("puts a thesis over 3 terms in the thesis, even when a major lists it", () => {
    const rules = withLists({ area: ["BIO201", "STH391"] });
    const terms = ["2028S", "2028A", "2028W"].map((term) => took("STH391", 3, { term }));
    const done = check(terms, rules, profile());
    // 3 x 3 = 9.
    expect(line(done, THESIS)).toMatchObject({ min: 9, earned: 9, status: "met" });
    expect(line(done, THESIS)?.courses).toEqual(terms);
    expect(line(done, areaOf("bio"))).toMatchObject({ earned: 0 });
    expect(line(check(terms.slice(0, 2), rules, profile()), THESIS)).toMatchObject({
      earned: 6,
      status: "short",
    });
  });

  it("has one thesis line with two majors, as the second asks for 0", () => {
    expect(line(check([], RULES, both()), THESIS)).toMatchObject({ min: 9 });
  });

  it("counts a course in no list, or of a major not chosen, toward the total only", () => {
    const report = check([took("XYZ101"), took("HST201"), took("CHM201")], RULES, profile());
    expect(report.total.earned).toBe(9);
    for (const l of report.lines) expect(l.earned).toBe(0);
  });
});

describe("a course in both majors", () => {
  it("goes to the larger gap", () => {
    const rules = withLists({ area: ["SHR201"] }, { area: ["SHR201"] });
    // Major and minor: gaps 21 and 15. Double major: 21 and 30.
    const minor = check([took("SHR201")], rules, both());
    expect(line(minor, areaOf("bio"))).toMatchObject({ earned: 3 });
    expect(line(minor, areaOf("chem"))).toMatchObject({ earned: 0 });
    const double = check([took("SHR201")], rules, both({ pattern: "double" }));
    expect(line(double, areaOf("bio"))).toMatchObject({ earned: 0 });
    expect(line(double, areaOf("chem"))).toMatchObject({ earned: 3 });
    // It counts once in the total either way.
    expect(minor.total.earned).toBe(3);
    expect(double.total.earned).toBe(3);
  });

  it("goes to the first major on a tie, and the gap shrinks as courses are placed", () => {
    const shared = ["SHR101", "SHR102", "SHR103"];
    const rules = withLists({ foundation: shared }, { foundation: shared });
    // Gaps 6 and 6: first major. Then 3 and 6: second. Then 3 and 3: first.
    const passed = shared.map((c) => took(c));
    const report = check(passed, rules, both());
    expect(codesIn(report, foundationOf("bio"))).toEqual(["SHR101", "SHR103"]);
    expect(codesIn(report, foundationOf("chem"))).toEqual(["SHR102"]);
    // The first major is the one the student put first.
    const swapped = check(passed, rules, both({ majors: ["chem", "bio"] }));
    expect(codesIn(swapped, foundationOf("chem"))).toEqual(["SHR101", "SHR103"]);
    // Overall foundation sees each of them once: 3 x 3 = 9.
    expect(line(report, FOUNDATION)).toMatchObject({ earned: 9 });
  });

  it("ends in the major that needs it when it is listed before the courses of one major", () => {
    const bio = series("BIO", 201, 7);
    const chem = series("CHM", 201, 4);
    const rules = withLists({ area: ["SHR201", ...bio] }, { area: ["SHR201", ...chem] });
    // Alone: 7 x 3 = 21 of 21 and 4 x 3 = 12 of 15, so the minor needs the shared one: 15.
    // Placed in the order given it would go to the major (24) and leave the minor at 12.
    const report = check(
      ["SHR201", ...bio, ...chem].map((c) => took(c)),
      rules,
      both(),
    );
    expect(line(report, areaOf("bio"))).toMatchObject({ earned: 21, status: "met" });
    expect(line(report, areaOf("chem"))).toMatchObject({ earned: 15, status: "met" });
  });

  it("keeps a tie with the first major when thirds are added up", () => {
    const thirds = series("CHM", 101, 6);
    const rules: Rules = {
      ...withLists({ foundation: ["BIO101", "SHR101"] }, { foundation: [...thirds, "SHR101"] }),
      patterns: {
        ...RULES.patterns,
        majorMinor: [
          { foundation: 3, area: 21, thesis: 9 },
          { foundation: 3, area: 15, thesis: 0 },
        ],
      },
    };
    // Both have 2 of 3, but six thirds add up to 1.9999999999999998.
    const passed = [took("BIO101", 2), ...thirds.map((c) => took(c, 1 / 3)), took("SHR101", 1)];
    const report = check(passed, rules, both());
    expect(line(report, foundationOf("bio"))).toMatchObject({ earned: 3, status: "met" });
    expect(line(report, foundationOf("chem"))).toMatchObject({ earned: 2, status: "short" });
  });

  it("places a course in both lists of one major after the courses in one list", () => {
    const rules = withLists({ foundation: ["BIO101", "BIO102", "BIO103"], area: ["BIO101"] });
    const single: Rules = {
      ...rules,
      patterns: { ...RULES.patterns, single: [{ foundation: 6, area: 3, thesis: 9 }] },
    };
    const passed = ["BIO101", "BIO102", "BIO103"].map((c) => took(c));
    const report = check(passed, single, profile());
    expect(codesIn(report, foundationOf("bio"))).toEqual(["BIO102", "BIO103"]);
    expect(codesIn(report, areaOf("bio"))).toEqual(["BIO101"]);
  });

  it("compares the area of one major with the foundation of the other", () => {
    const rules = withLists({ area: ["SHR101"] }, { foundation: ["SHR101"] });
    // Area gap 21, foundation gap 6. A course used for an area is not overall foundation.
    const report = check([took("SHR101")], rules, both());
    expect(line(report, areaOf("bio"))).toMatchObject({ earned: 3 });
    expect(line(report, foundationOf("chem"))).toMatchObject({ earned: 0 });
    expect(line(report, FOUNDATION)).toMatchObject({ earned: 0 });
  });
});

describe("overall foundation", () => {
  it("counts the foundation of every major and the extra codes", () => {
    // BIO101 is used by the major, HST101 is of a major not chosen, NSF101 is an extra code: 9.
    const passed = [took("BIO101"), took("HST101"), took("NSF101"), took("XYZ101")];
    const report = check(passed, RULES, profile());
    expect(line(report, FOUNDATION)).toMatchObject({ min: 18, earned: 9, status: "short" });
    expect(codesIn(report, FOUNDATION)).toEqual(["BIO101", "HST101", "NSF101"]);
    expect(line(report, foundationOf("bio"))).toMatchObject({ earned: 3 });
  });

  it("leaves out a course that another line used", () => {
    const rules = { ...RULES, foundation: { min: 18, codes: ["GEN101"] } };
    const passed = [took("GEN101")];
    const used = check(passed, rules, profile({ track: "ela3" }));
    expect(line(used, "ge")).toMatchObject({ earned: 3 });
    expect(line(used, FOUNDATION)).toMatchObject({ earned: 0 });
    // Without the General Education line the course is free.
    expect(line(check(passed, rules, profile()), FOUNDATION)).toMatchObject({ earned: 3 });
  });
});

describe("credits", () => {
  const third = (n: number) =>
    Array.from({ length: n }, (_, i) => took(`HPE${String(i + 10).padStart(3, "0")}`, 1 / 3));

  it.each([
    [1, 0.33, "short"],
    [3, 1, "short"],
    [5, 1.67, "short"],
    [6, 2, "met"],
  ])("adds %i thirds to %d", (n, sum, status) => {
    const report = check(third(n), RULES, profile());
    expect(line(report, "pe")).toMatchObject({ earned: sum, status });
    expect(report.total.earned).toBe(sum);
  });

  it("leaves out courses marked not counted and adds up their credits", () => {
    const passed = [
      took("BIO201"),
      took("BIO202", 3, { counted: false }),
      ...third(6).map((c) => ({ ...c, counted: false })),
    ];
    const report = check(passed, RULES, profile());
    // Left out: 3 + 6 thirds = 5. Unrounded, the thirds add up to a little less.
    expect(report.leftOut).toBe(5);
    expect(report.total).toMatchObject({ earned: 3, courses: [passed[0]] });
    expect(codesIn(report, areaOf("bio"))).toEqual(["BIO201"]);
    expect(line(report, "pe")).toMatchObject({ earned: 0, courses: [] });
  });

  // The terms are made up; the credits are those of the spec's Stream 3 list.
  const stream3 = (countLast: boolean) => [
    took("ELA030", 9, { term: "2025S", counted: false }),
    took("ELA031", 6, { term: "2025S", counted: false }),
    took("ELA032", 4, { term: "2025S", counted: false }),
    took("ELA030", 9, { term: "2025A", counted: countLast }),
    took("ELA031", 6, { term: "2025A", counted: countLast }),
    took("ELA032", 4, { term: "2025A", counted: countLast }),
    took("ELA060", 3, { term: "2025W" }),
  ];

  it("reaches 22 for Stream 3 when each course over several terms is counted once", () => {
    const report = check(stream3(true), RULES, profile({ track: "ela3" }));
    // 9 + 6 + 4 + 3 = 22, and 9 + 6 + 4 = 19 left out.
    expect(line(report, "ela")).toMatchObject({ min: 22, earned: 22, status: "met" });
    expect(report.leftOut).toBe(19);
  });

  it("shows 3 of 22 for Stream 3 when none of them is counted", () => {
    const report = check(stream3(false), RULES, profile({ track: "ela3" }));
    // Left out: 2 x (9 + 6 + 4) = 38.
    expect(line(report, "ela")).toMatchObject({ earned: 3, status: "short" });
    expect(report.leftOut).toBe(38);
  });

  it("counts the same code in several terms each time", () => {
    const passed = [took("BIO201"), took("BIO201", 3, { term: "2026S" })];
    expect(line(check(passed, RULES, profile()), areaOf("bio"))).toMatchObject({ earned: 6 });
  });
});

describe("empty lists", () => {
  it("says a line, thesis or major with an empty list is unchecked, never met", () => {
    const rules: Rules = {
      ...withLists({ foundation: [], area: [] }),
      thesis: [],
      lines: [{ id: "pe", label: "Health", min: 2, match: { codes: [], prefixes: [] } }],
    };
    const report = check([took("BIO201"), took("STH391"), took("HPE001", 2)], rules, profile());
    for (const id of ["pe", THESIS, foundationOf("bio"), areaOf("bio"), FOUNDATION])
      expect(line(report, id)).toMatchObject({ earned: 0, status: "unchecked" });
    expect(report.total).toMatchObject({ earned: 8, status: "short" });
  });

  it("says only the lines of the major with empty lists are unchecked", () => {
    const report = check([], withLists({}, { area: [] }), both());
    expect(line(report, areaOf("chem"))).toMatchObject({ status: "unchecked" });
    expect(line(report, foundationOf("chem"))).toMatchObject({ status: "short" });
    expect(line(report, areaOf("bio"))).toMatchObject({ status: "short" });
    expect(line(report, FOUNDATION)).toMatchObject({ status: "short" });
  });

  it("says overall foundation is unchecked when there are no majors and no extra codes", () => {
    const rules: Rules = { ...RULES, majors: [], foundation: { min: 18, codes: [] } };
    expect(line(check([], rules, profile()), FOUNDATION)).toMatchObject({ status: "unchecked" });
  });

  it("says overall foundation is unchecked while any major has no list, unless it is met", () => {
    // Chemistry is not chosen, but its missing courses could be some of the student's.
    const rules = withLists({}, { foundation: [] });
    expect(line(check([took("BIO101")], rules, profile()), FOUNDATION)).toMatchObject({
      earned: 3,
      status: "unchecked",
    });
    // 6 + 6 + 6 = 18.
    const enough = [took("BIO101", 6), took("HST101", 6), took("NSF101", 6)];
    expect(line(check(enough, rules, profile()), FOUNDATION)).toMatchObject({
      earned: 18,
      status: "met",
    });
  });
});

describe("lines and choices left out", () => {
  it("omits lines with a minimum of 0", () => {
    const rules: Rules = {
      ...RULES,
      lines: RULES.lines.map((l) => ({ ...l, min: 0 })),
      foundation: { min: 0, codes: [] },
      patterns: { ...RULES.patterns, single: [{ foundation: 0, area: 21, thesis: 0 }] },
    };
    expect(ids(check([], rules, profile()))).toEqual([areaOf("bio")]);
  });

  it("gives no course to a line with a minimum of 0, so the next one can have it", () => {
    const rules: Rules = {
      ...withLists({ foundation: ["BIO101"], area: ["BIO101", "GEN101"] }),
      lines: [{ id: "ge0", label: "General", min: 0, match: { codes: [], prefixes: ["GEN"] } }],
      patterns: { ...RULES.patterns, single: [{ foundation: 0, area: 3, thesis: 9 }] },
    };
    expect(codesIn(check([took("GEN101")], rules, profile()), areaOf("bio"))).toEqual(["GEN101"]);
    // The area is full, so a foundation of 0 would have the larger gap.
    const both = check([took("GEN101", 6), took("BIO101")], rules, profile());
    expect(codesIn(both, areaOf("bio"))).toEqual(["BIO101", "GEN101"]);
  });

  it("adds no line for a track that has none", () => {
    const report = check([took("ELA060")], RULES, profile({ track: "other" }));
    expect(ids(report)).toEqual(
      ["pe", THESIS, FOUNDATION, foundationOf("bio"), areaOf("bio")].sort(),
    );
    expect(report.total.earned).toBe(3);
  });

  it("treats a track or major the rules do not have as not chosen", () => {
    const passed = [took("ELA060"), took("BIO201"), took("BIO101")];
    expect(check(passed, RULES, profile({ track: "gone" }))).toEqual(
      check(passed, RULES, profile({ track: "other" })),
    );
    expect(check(passed, RULES, both({ majors: ["bio", "gone"] }))).toEqual(
      check(passed, RULES, both({ majors: ["bio"] })),
    );
    const none = check(passed, RULES, profile({ majors: ["gone"] }));
    expect(none).toEqual(check(passed, RULES, profile({ majors: [] })));
    expect(ids(none).join()).not.toContain("gone");
    expect(none.total.earned).toBe(9);
  });

  it("holds the second major to its own minimum when the first is not chosen", () => {
    // 7 x 3 = 21: enough for the first major's area, not for the second's 30.
    const passed = series("CHM", 201, 7).map((c) => took(c));
    for (const first of ["gone", ""]) {
      const report = check(passed, RULES, both({ pattern: "double", majors: [first, "chem"] }));
      expect(line(report, areaOf("chem"))).toMatchObject({ min: 30, earned: 21, status: "short" });
    }
  });

  it("counts a major chosen twice once", () => {
    const passed = [took("BIO101"), took("BIO201")];
    expect(check(passed, RULES, both({ majors: ["bio", "bio"] }))).toEqual(
      check(passed, RULES, both({ majors: ["bio"] })),
    );
  });

  it("uses only the first major with the single pattern", () => {
    const passed = [took("CHM201"), took("BIO201")];
    expect(check(passed, RULES, profile({ majors: ["bio", "chem"] }))).toEqual(
      check(passed, RULES, profile()),
    );
  });
});

describe("required courses", () => {
  const rules = { ...RULES, required: ["GEX001", "BIO101"] };

  it("lists the ones with no passed record", () => {
    expect(check([took("BIO101")], rules, profile()).missingRequired).toEqual(["GEX001"]);
    // Another code with the same letters is not enough.
    expect(check([took("GEX002")], rules, profile()).missingRequired).toEqual(["GEX001", "BIO101"]);
  });

  it("lets a required course count toward a line too", () => {
    const report = check([took("GEX001")], RULES, profile({ track: "ela3" }));
    expect(report.missingRequired).toEqual([]);
    expect(codesIn(report, "ge")).toEqual(["GEX001"]);
  });

  it("accepts a passed course that is marked not counted", () => {
    const passed = [took("GEX001", 3, { counted: false })];
    expect(check(passed, RULES, profile()).missingRequired).toEqual([]);
  });
});

describe("entryYearOf", () => {
  it("reads the academic year of the enrolled term", () => {
    expect(entryYearOf("2025S")).toBe(2025);
    expect(entryYearOf("2025A")).toBe(2025);
  });

  it.each([undefined, "", "S", "soon", "2025", "2025X", "2025SA", "12025S"])(
    "gives null for %j",
    (enrolled) => {
      expect(entryYearOf(enrolled)).toBeNull();
    },
  );
});

describe("parseProfile", () => {
  it.each([
    ["all choices", both({ track: "ela3" })],
    ["some choices", { entryYear: 2025, pattern: "double" }],
    ["no choices", {}],
  ])("gives back %s", (_n, choices) => {
    expect(parseProfile(JSON.stringify(choices))).toEqual(choices);
  });

  it.each([
    null,
    "",
    "{",
    "null",
    "[]",
    "5",
    '"single"',
    '{"entryYear":"2025"}',
    '{"entryYear":2025.5}',
    '{"track":5}',
    '{"pattern":"triple"}',
    '{"pattern":"toString"}',
    '{"majors":"bio"}',
    '{"majors":["bio",5]}',
  ])("gives {} for %j", (text) => {
    expect(parseProfile(text)).toEqual({});
  });
});

describe("repeatedCodes", () => {
  const c = (code: string, term: string, counted = true): Completed => ({
    code,
    title: code,
    term,
    credits: 3,
    counted,
  });

  it("names a code that counts more than once, except the thesis", () => {
    const passed = [
      c("STH391", "2025S"),
      c("BIO101", "2025S"),
      c("STH391", "2025A"),
      c("BIO101", "2025A"),
      c("BIO101", "2025W"),
      c("CHM101", "2025W"),
    ];
    expect(repeatedCodes(passed, ["STH391"])).toEqual(["BIO101"]);
    expect(repeatedCodes(passed, [])).toEqual(["BIO101", "STH391"]);
  });

  it("is silent once only one of the passes counts", () => {
    expect(repeatedCodes([c("ELA030", "2025S", false), c("ELA030", "2025A")], [])).toEqual([]);
  });
});
