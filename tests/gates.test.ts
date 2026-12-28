import { describe, expect, it } from "vitest";
import { diffCatalogs } from "../scripts/catalog/diff";
import { checkRun, LIMITS } from "../scripts/catalog/gates";
import { renderReport } from "../scripts/catalog/report";
import type { Catalog, Course } from "../src/timetable/catalog";

const course = (id: number, over: Partial<Course> = {}): Course => ({
  id: String(id),
  code: `GEX${String(id).padStart(3, "0")}`,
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
const cat = (n: number, term = "2026A", season = "Autumn"): Catalog => ({
  term,
  season,
  updated: "2026-12-01",
  courses: Array.from({ length: n }, (_, i) => course(i + 1)),
});
/** `cat(n)` with the first `k` courses changed and the next `r` removed. */
const edited = (n: number, k: number, r: number): Catalog => {
  const c = cat(n);
  c.courses = c.courses
    .slice(0, n - r)
    .map((x, i) => (i < k ? { ...x, instructors: ["SAMPLE, Other"] } : x));
  return c;
};
/** In the Winter term of 2026, so 2027S has not started. */
const DATE = "2027-01-15";
const verdictOf = (prev: Catalog[], next: Catalog[]) => checkRun(prev, next, DATE).verdict;
const gate = (prev: Catalog[], next: Catalog[], name: string) =>
  checkRun(prev, next, DATE).results.find((r) => r.gate === name);

describe("limits", () => {
  it("are the documented constants", () => {
    expect(LIMITS).toEqual({
      minKeepRatio: 0.7,
      maxChangedRatio: 0.4,
      maxRemoved: 25,
      maxTimesLost: 10,
    });
  });
});

describe("checkRun verdicts", () => {
  it("publishes a normal update", () => {
    expect(verdictOf([cat(100)], [edited(100, 5, 1)])).toBe("publish");
  });

  it("says unchanged when nothing differs", () => {
    expect(verdictOf([cat(100)], [cat(100)])).toBe("unchanged");
  });

  it("says unchanged when only a kept older term is not in the run", () => {
    expect(verdictOf([cat(100, "2025A"), cat(100)], [cat(100)])).toBe("unchanged");
  });

  it("publishes a first run (nothing to compare with) that is valid", () => {
    expect(verdictOf([], [cat(100)])).toBe("publish");
  });

  it("publishes a brand new term next to an existing one", () => {
    expect(verdictOf([cat(100)], [cat(100), cat(80, "2026W", "Winter")])).toBe("publish");
  });
});

describe("gate: not empty and terms kept", () => {
  it("rejects an empty term", () => {
    expect(verdictOf([cat(100)], [cat(0)])).toBe("reject");
    expect(gate([cat(100)], [cat(0)], "not-empty")?.level).toBe("fail");
  });

  it("rejects a run where a known term vanished", () => {
    const prev = [cat(100), cat(80, "2026W", "Winter")];
    expect(verdictOf(prev, [cat(100)])).toBe("reject");
    expect(gate(prev, [cat(100)], "terms-kept")?.level).toBe("fail");
  });

  it("does not require a term older than every year in the run", () => {
    const prev = [cat(100, "2025A", "Autumn"), cat(100)];
    expect(gate(prev, [cat(100)], "terms-kept")).toBeUndefined();
    expect(verdictOf(prev, [cat(100)])).toBe("unchanged");
  });

  it("rejects a run with no terms at all", () => {
    expect(verdictOf([cat(100)], [])).toBe("reject");
  });
});

describe("gate: size (at least 70 percent of the last good count)", () => {
  it("passes at exactly 70", () => expect(gate([cat(100)], [cat(70)], "size")?.level).toBe("pass"));
  it("fails at 69", () => {
    expect(gate([cat(100)], [cat(69)], "size")?.level).toBe("fail");
    expect(verdictOf([cat(100)], [cat(69)])).toBe("reject");
  });
  it("passes when the catalog grows", () =>
    expect(gate([cat(100)], [cat(150)], "size")?.level).toBe("pass"));
});

describe("a term that has not started yet", () => {
  const early = (n: number) => cat(n, "2027S", "Spring");
  it("asks for review, not a reject, when it shrinks", () => {
    const next = [cat(100), early(2)];
    expect(gate([early(3)], [early(2)], "size")?.level).toBe("review");
    expect(verdictOf([cat(100), early(3)], next)).toBe("review");
  });
  it("asks for review, not a reject, when it is gone from the page", () => {
    const prev = [cat(100), early(3)];
    expect(gate(prev, [cat(100)], "terms-kept")?.level).toBe("review");
    expect(verdictOf(prev, [cat(100)])).toBe("review");
  });
  it("is rejected again once it has started", () => {
    const prev = [cat(100), early(3)];
    expect(checkRun(prev, [cat(100), early(2)], "2027-04-06").verdict).toBe("reject");
    expect(checkRun(prev, [cat(100)], "2027-04-06").verdict).toBe("reject");
  });
});

describe("gate: times kept (review, never auto-merged)", () => {
  const without = (k: number) => {
    const c = cat(100);
    c.courses = c.courses.map((x, i) => (i < k ? { ...x, slots: [] } : x));
    return c;
  };
  it("passes when 10 courses lose their times and asks for review at 11", () => {
    expect(gate([cat(100)], [without(10)], "times-kept")?.level).toBe("pass");
    expect(gate([cat(100)], [without(11)], "times-kept")?.level).toBe("review");
    expect(verdictOf([cat(100)], [without(11)])).toBe("review");
  });
  it("does not count courses that had no times before", () => {
    expect(gate([without(30)], [without(40)], "times-kept")?.level).toBe("pass");
  });
});

describe("gate: churn (review, never auto-merged)", () => {
  it("passes at 40 changed or removed out of 100", () => {
    expect(gate([cat(100)], [edited(100, 40, 0)], "churn")?.level).toBe("pass");
    expect(gate([cat(100)], [edited(100, 30, 10)], "churn")?.level).toBe("pass");
  });
  it("asks for review at 41 out of 100", () => {
    expect(gate([cat(100)], [edited(100, 41, 0)], "churn")?.level).toBe("review");
    expect(verdictOf([cat(100)], [edited(100, 41, 0)])).toBe("review");
  });
  it("passes with 25 removed and asks for review with 26", () => {
    expect(gate([cat(1000)], [edited(1000, 0, 25)], "churn")?.level).toBe("pass");
    expect(gate([cat(1000)], [edited(1000, 0, 26)], "churn")?.level).toBe("review");
  });
  it("a reject beats a review", () => {
    expect(verdictOf([cat(100)], [edited(100, 41, 40)])).toBe("reject");
  });
});

describe("gate: unique ids and known notation", () => {
  it("rejects duplicate ids", () => {
    const bad = cat(100);
    bad.courses[1] = { ...course(2), id: "1" };
    expect(gate([cat(100)], [bad], "unique-ids")?.level).toBe("fail");
    expect(verdictOf([cat(100)], [bad])).toBe("reject");
  });
  it("rejects an unknown slot and a super period on Tuesday", () => {
    for (const s of ["3/X", "*4/TU"]) {
      const bad = cat(100);
      bad.courses[0] = course(1, { slots: [s] });
      expect(gate([cat(100)], [bad], "known-notation")?.level).toBe("fail");
      expect(gate([cat(100)], [bad], "format")?.level).toBe("fail");
      expect(verdictOf([cat(100)], [bad])).toBe("reject");
    }
  });
});

describe("gate: no personal data", () => {
  it.each([
    ["a login line", { note: "Login ID: someone" }],
    ["a login line with a full-width colon", { note: "Login ID：someone" }],
    ["the page header's two labels", { note: "Login ID someone Name：Some One" }],
    [
      "the page header's two labels, the other way round",
      { note: "Name：Some One Login ID someone" },
    ],
    ["a login line in the instructors, in capitals", { instructors: ["LOGIN ID: someone"] }],
    ["a login line in the room, in lower case", { room: "login id: someone" }],
    ["a login line in the title, in mixed case", { title: "Login Id: someone" }],
    ["the name line in the room", { room: "Name：someone" }],
    ["a student id", { note: "see c123456x" }],
    ["an email address", { instructors: ["a.person@example.org"] }],
    ["a markup leftover", { title: "lbl_login_id" }],
  ])("rejects %s", (_n, over) => {
    const bad = cat(100);
    bad.courses[0] = course(1, over as Partial<Course>);
    expect(gate([cat(100)], [bad], "no-personal-data")?.level).toBe("fail");
    expect(verdictOf([cat(100)], [bad])).toBe("reject");
  });

  it("names the course but not the match", () => {
    const bad = cat(100);
    bad.courses[41] = course(42, { instructors: ["a.person@example.org"] });
    const detail = gate([cat(100)], [bad], "no-personal-data")?.detail;
    expect(detail).toBe("found: email address (course 42)");
  });

  it.each([
    "Zoom login ID is on Moodle",
    "Zoom Login ID is on Moodle",
    "Zoom Meeting Name：GEN101",
  ])("accepts the ordinary comment %j", (note) => {
    const next = cat(100);
    next.courses[0] = course(1, { note });
    expect(verdictOf([cat(100)], [next])).toBe("publish");
  });
});

describe("diffCatalogs", () => {
  it("lists added, removed and changed with before and after", () => {
    const prev = cat(5);
    const next = cat(5);
    next.courses.splice(0, 1); // removes 1
    next.courses.push(course(9)); // adds 9
    next.courses[0] = course(2, { slots: ["4/W"], instructors: ["SAMPLE, Ben"] }); // changes 2
    const d = diffCatalogs(prev, next);
    expect(d.added.map((c) => c.id)).toEqual(["9"]);
    expect(d.removed.map((c) => c.id)).toEqual(["1"]);
    expect(d.changed).toHaveLength(1);
    expect(d.changed[0]).toMatchObject({ id: "2" });
    expect(d.changed[0]?.changes).toEqual([
      { field: "instructors", before: ["SAMPLE, Aiko"], after: ["SAMPLE, Ben"] },
      { field: "slots", before: ["3/M"], after: ["4/W"] },
    ]);
    expect(d.unchanged).toBe(3);
  });

  it("treats a first run as everything added", () => {
    const d = diffCatalogs(null, cat(3));
    expect(d.added).toHaveLength(3);
    expect(d.removed).toHaveLength(0);
  });

  it("reports a field that the new course dropped", () => {
    const prev = cat(1);
    prev.courses[0] = course(1, { practice: ["3/M"] });
    const d = diffCatalogs(prev, cat(1));
    expect(d.changed).toHaveLength(1);
    expect(d.changed[0]?.changes).toEqual([
      { field: "practice", before: ["3/M"], after: undefined },
    ]);
  });
});

describe("renderReport", () => {
  const run = (prev: Catalog[], next: Catalog[]) => ({
    date: "2026-12-20",
    ...checkRun(prev, next, DATE),
    prev,
    next,
  });

  it("starts with the verdict, then the gate results, then the changes", () => {
    const text = renderReport(run([cat(100)], [edited(100, 3, 1)]));
    const lines = text.split("\n");
    expect(lines[0]).toMatch(/^# Catalog update 2026-12-20: publish/i);
    expect(text.indexOf("| Gate")).toBeGreaterThan(-1);
    expect(text.indexOf("| Gate")).toBeLessThan(text.indexOf("## 2026A"));
    expect(text).toContain("Removed");
    expect(text).toContain("instructors:");
  });

  it("says needs review at the top and rejected for a reject", () => {
    expect(renderReport(run([cat(100)], [edited(100, 41, 0)])).split("\n")[0]).toMatch(
      /needs review/i,
    );
    expect(renderReport(run([cat(100)], [cat(10)])).split("\n")[0]).toMatch(/rejected/i);
  });

  it("cuts long lists and long values", () => {
    const prev = cat(200);
    const next = cat(200);
    next.courses = next.courses.map((c) => ({ ...c, note: "x".repeat(500) }));
    const text = renderReport(run([prev], [next]));
    expect(text).toMatch(/and \d+ more/);
    expect(text).not.toContain("x".repeat(200));
    expect(text.length).toBeLessThan(30_000);
  });

  it("prints (none) for a field that a course does not have", () => {
    const prev = cat(1);
    const next = cat(1);
    next.courses[0] = course(1, { practice: ["3/M"] });
    const text = renderReport(run([prev], [next]));
    expect(text).toContain('practice: `(none)` → `["3/M"]`');
  });
});
