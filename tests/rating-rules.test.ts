import { describe, expect, it } from "vitest";
import {
  band,
  type Criterion,
  cleanBody,
  instructorsOf,
  isKnownInCatalog,
  isPerson,
  MIN_RATINGS,
  parseScores,
  publish,
  roundScore,
} from "../src/ratings/rules";
import type { Course } from "../src/timetable/catalog";

const PERSON = "SAMPLE, Aiko";

const course = (over: Partial<Course> = {}): Course => ({
  id: "10001",
  code: "GEX001",
  section: "",
  title: "Sample course",
  titleJa: "",
  lang: "E",
  credits: 3,
  creditsCounted: true,
  creditsText: "3",
  instructors: [PERSON],
  slots: ["3/M"],
  room: "",
  mode: "Face to Face",
  note: "",
  ...over,
});

const courses = [
  course({ instructors: ["SAMPLE, Chie", PERSON] }),
  course({ id: "10002", section: "2", instructors: ["SAMPLE, Ben", PERSON] }),
  course({ id: "10003", code: "GEX002", instructors: ["EXAMPLE, Ken"] }),
  course({ id: "10004", code: "GEX003", instructors: ["STAFF"] }),
  course({ id: "10005", code: "GEX004", instructors: [] }),
];

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

describe("isPerson", () => {
  it.each(["STAFF", "TBA"])("%s is not a person", (name) => {
    expect(isPerson(name)).toBe(false);
  });

  it.each([PERSON, "STAFFORD, Ann", "TBATA, Ken"])("%s is a person", (name) => {
    expect(isPerson(name)).toBe(true);
  });
});

describe("isKnownInCatalog", () => {
  it.each([
    ["the first instructor of a co-taught course", "GEX001", "SAMPLE, Chie"],
    ["the second instructor of a co-taught course", "GEX001", PERSON],
    ["an instructor of another section only", "GEX001", "SAMPLE, Ben"],
    ["a course listed with STAFF", "GEX003", "STAFF"],
  ])("knows %s", (_, code, instructor) => {
    expect(isKnownInCatalog(courses, code, instructor)).toBe(true);
  });

  it.each([
    ["an instructor of another course", "GEX001", "EXAMPLE, Ken"],
    ["an instructor nobody listed", "GEX001", "SAMPLE, Dai"],
    ["a code nobody listed", "GEX999", PERSON],
    ["STAFF where a person is listed", "GEX001", "STAFF"],
    ["a course without instructors", "GEX004", ""],
    ["part of a name", "GEX001", "SAMPLE"],
    ["a name in another case", "GEX001", "Sample, Aiko"],
    ["a name with a space after it", "GEX001", `${PERSON} `],
    ["both names of a co-taught course at once", "GEX001", `SAMPLE, Chie,${PERSON}`],
  ])("does not know %s", (_, code, instructor) => {
    expect(isKnownInCatalog(courses, code, instructor)).toBe(false);
  });

  it("knows nothing in an empty catalog", () => {
    expect(isKnownInCatalog([], "GEX001", PERSON)).toBe(false);
  });
});

describe("instructorsOf", () => {
  it("lists each instructor of every section once, sorted", () => {
    expect(instructorsOf(courses, "GEX001")).toEqual([PERSON, "SAMPLE, Ben", "SAMPLE, Chie"]);
  });

  it("keeps STAFF, so its course can be rated", () => {
    expect(instructorsOf(courses, "GEX003")).toEqual(["STAFF"]);
  });

  it("is empty for an unknown code and for a course without instructors", () => {
    expect(instructorsOf(courses, "GEX999")).toEqual([]);
    expect(instructorsOf(courses, "GEX004")).toEqual([]);
  });

  it("leaves the catalog as it was", () => {
    const list = [course({ instructors: ["SAMPLE, Chie", PERSON] })];
    instructorsOf(list, "GEX001");
    expect(list[0]?.instructors).toEqual(["SAMPLE, Chie", PERSON]);
  });
});

describe("parseScores", () => {
  const full = { teaching: "1", attitude: "10", difficulty: "5" };

  it("reads all three scores for a person", () => {
    expect(parseScores(PERSON, full)).toEqual({ teaching: 1, attitude: 10, difficulty: 5 });
  });

  it.each(Array.from({ length: 10 }, (_, i) => i + 1))("accepts %i", (n) => {
    expect(parseScores("STAFF", { difficulty: String(n) })?.difficulty).toBe(n);
  });

  it.each(["teaching", "attitude", "difficulty"])("needs %s for a person", (field) => {
    const { [field]: _, ...rest } = full as Record<string, string>;
    expect(parseScores(PERSON, rest)).toBeNull();
  });

  it.each(["STAFF", "TBA"])("reads only difficulty for %s", (name) => {
    expect(parseScores(name, { difficulty: "5" })).toEqual({
      teaching: null,
      attitude: null,
      difficulty: 5,
    });
    expect(parseScores(name, { teaching: "5", difficulty: "5" })).toBeNull();
    expect(parseScores(name, { attitude: "5", difficulty: "5" })).toBeNull();
    expect(parseScores(name, { teaching: "", difficulty: "5" })).toBeNull();
    expect(parseScores(name, full)).toBeNull();
    expect(parseScores(name, {})).toBeNull();
  });

  const bad = ["0", "11", "-1", "1.5", "5.0", "05", "+5", "1e1", "0x5", "", " ", " 5", "5 ", "5\n"];
  const notText = [5, null, true, ["5"], {}, new File(["5"], "5")];
  it.each([...bad, "５", "five", ...notText].map((value) => [value]))(
    "refuses %j in any field",
    (value) => {
      for (const field of ["teaching", "attitude", "difficulty"]) {
        expect(parseScores(PERSON, { ...full, [field]: value })).toBeNull();
      }
      expect(parseScores("STAFF", { difficulty: value })).toBeNull();
    },
  );
});

describe("roundScore", () => {
  it.each([
    [1, 1],
    [2.4, 2],
    [2.45, 2],
    [2.4999, 2],
    [2.5, 3],
    [2.6, 3],
    [3.5, 4],
    [9.4, 9],
    [9.5, 10],
    [10, 10],
  ])("%d gives %i", (value, score) => {
    expect(roundScore(value)).toBe(score);
  });

  // One list per student. Each exact mean is a half, but adding up the averages lands just under it.
  it.each([
    [2, [[2, 3], [2], [3, 3, 2], [3, 2, 3], [3, 2, 3]]],
    [
      5,
      [
        [6, 5, 5],
        [5, 5, 6],
        [6, 5],
        [6, 6],
        [5, 6, 5],
      ],
    ],
    [9, [[10, 10, 9], [9, 10], [10, 9, 10], [9], [10, 9, 10]]],
  ])("rounds a computed half above %i up despite float error", (below, students) => {
    const value = mean(students.map(mean));
    expect(value).toBeLessThan(below + 0.5);
    expect(roundScore(value)).toBe(below + 1);
  });
});

describe("band", () => {
  const quality = [
    [1, "Bad"],
    [3, "Bad"],
    [4, "Average"],
    [5, "Average"],
    [6, "Good"],
    [7, "Good"],
    [8, "Excellent"],
    [10, "Excellent"],
  ] as const;
  const difficulty = [
    [1, "Easy"],
    [2, "Easy"],
    [3, "Normal"],
    [4, "Normal"],
    [5, "Hard"],
    [6, "Hard"],
    [7, "Very Hard"],
    [8, "Very Hard"],
    [9, "Extremely Difficult"],
    [10, "Extremely Difficult"],
  ] as const;
  const rows: [Criterion, number, string][] = [
    ...quality.map(([score, name]): [Criterion, number, string] => ["teaching", score, name]),
    ...quality.map(([score, name]): [Criterion, number, string] => ["attitude", score, name]),
    ...difficulty.map(([score, name]): [Criterion, number, string] => ["difficulty", score, name]),
  ];

  it.each(rows)("%s %i is %s", (criterion, score, name) => {
    expect(band(criterion, score)).toBe(name);
  });
});

describe("publish", () => {
  it("needs 5 ratings", () => {
    expect(MIN_RATINGS).toBe(5);
    expect(publish("teaching", 8, 0)).toBeNull();
    expect(publish("teaching", 8, 4)).toBeNull();
    expect(publish("teaching", 8, 5)).toEqual({ score: 8, band: "Excellent", count: "5+" });
  });

  it("gives nothing when the count is not a number", () => {
    expect(publish("teaching", 8, Number.NaN)).toBeNull();
  });

  it("gives nothing when the mean is not a number", () => {
    expect(publish("teaching", Number.NaN, 5)).toBeNull();
  });

  it("gives nothing without a mean", () => {
    expect(publish("teaching", null, 0)).toBeNull();
    expect(publish("teaching", null, 25)).toBeNull();
  });

  it.each([
    [9, "5+"],
    [10, "10+"],
    [24, "10+"],
    [25, "25+"],
    [1000, "25+"],
  ])("shows %i raters only as %s", (raters, count) => {
    expect(publish("difficulty", 5, raters)).toEqual({ score: 5, band: "Hard", count });
  });

  it("takes the band from the rounded score", () => {
    expect(publish("attitude", 7.5, 5)).toEqual({ score: 8, band: "Excellent", count: "5+" });
    expect(publish("attitude", 7.4, 5)).toEqual({ score: 7, band: "Good", count: "5+" });
    expect(publish("difficulty", 2.5, 5)).toEqual({ score: 3, band: "Normal", count: "5+" });
  });
});

describe("cleanBody", () => {
  it("trims, and keeps the space and blank lines inside", () => {
    expect(cleanBody("  \r\n one  two\r\n\r\nthree \n\u3000", 100)).toBe("one  two\n\nthree");
  });

  it("measures the length after cleaning", () => {
    expect(cleanBody("  a\r\nb  ", 3)).toBe("a\nb");
    expect(cleanBody("abc", 3)).toBe("abc");
    expect(cleanBody("abcd", 3)).toBeNull();
  });

  it("counts code points, not UTF-16 units", () => {
    expect(cleanBody("😀".repeat(3), 3)).toBe("😀😀😀");
    expect(cleanBody("😀".repeat(4), 3)).toBeNull();
  });

  it.each(["", " ", "\n", "\r\n \r\n", "\u3000"])("refuses %j as empty", (raw) => {
    expect(cleanBody(raw, 100)).toBeNull();
  });

  // Each value is wrapped, because it.each would spread the array.
  it.each([[undefined], [null], [5], [true], [{}], [["text"]], [new File(["text"], "text")]])(
    "refuses input that is not a string: %j",
    (raw) => {
      expect(cleanBody(raw, 100)).toBeNull();
    },
  );

  it.each(["\u0000", "\t", "\r", "\u001b", "\u007f", "\u0085"])(
    "refuses the control character %j",
    (char) => {
      expect(cleanBody(`a${char}b`, 100)).toBeNull();
    },
  );

  it.each([
    "\u202a",
    "\u202b",
    "\u202c",
    "\u202d",
    "\u202e",
    "\u2066",
    "\u2067",
    "\u2068",
    "\u2069",
  ])("refuses the direction override %j anywhere", (char) => {
    for (const raw of [`${char}ab`, `a${char}b`, `ab${char}`]) {
      expect(cleanBody(raw, 100)).toBeNull();
    }
  });

  it("refuses text with nothing to see", () => {
    for (const raw of ["\u200b", " \u200b\u2060 \ufeff"]) expect(cleanBody(raw, 100)).toBeNull();
  });

  it.each(["授業は良い", "👩‍🏫", "a\u200fb", "a\u202fb", "<b>&amp;"])(
    "keeps other text as it is: %j",
    (raw) => {
      expect(cleanBody(raw, 100)).toBe(raw);
    },
  );
});
