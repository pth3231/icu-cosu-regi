import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Course } from "../src/timetable/catalog";
import {
  canAdd,
  clashes,
  formatCredits,
  MAX_COURSES,
  planClashes,
  sheetRows,
  totalCredits,
  validatePlan,
} from "../src/timetable/plan";
import { OFFICIAL, type Times } from "../src/timetable/schedule";

let n = 0;
const course = (slots: string[], over: Partial<Course> = {}): Course => {
  n++;
  return {
    id: `c${n}`,
    code: `GEX${String(n).padStart(3, "0")}`,
    section: "",
    title: `Course ${n}`,
    titleJa: "",
    lang: "E",
    credits: 3,
    creditsCounted: true,
    creditsText: "3",
    instructors: ["SAMPLE, Aiko"],
    slots,
    room: "",
    mode: "Face to Face",
    note: "",
    ...over,
  };
};
const ids = (cs: Course[]) => cs.map((c) => c.id);

/** Period 3 runs to 13:30, into super period 4 (13:20). Period 4 moves to 14:10 to keep a lunch. */
const lateThird: Times = {
  ...OFFICIAL,
  normal: { ...OFFICIAL.normal, 3: [720, 810], 4: [850, 915] },
};

describe("clashes", () => {
  it("finds a course in the same slot", () => {
    const a = course(["3/M", "3/W"]);
    expect(ids(clashes([a], course(["3/W"]), OFFICIAL))).toEqual([a.id]);
  });

  it("does not clash on another day or an adjacent period", () => {
    const a = course(["3/M"]);
    expect(clashes([a], course(["3/TU"]), OFFICIAL)).toEqual([]);
    expect(clashes([a], course(["4/M"]), OFFICIAL)).toEqual([]);
    expect(clashes([a], course(["2/M"]), OFFICIAL)).toEqual([]);
  });

  it("catches a super period against its neighbours but not the free period", () => {
    const super5 = course(["*5/M"]);
    expect(ids(clashes([super5], course(["5/M"]), OFFICIAL))).toEqual([super5.id]);
    expect(ids(clashes([super5], course(["6/M"]), OFFICIAL))).toEqual([super5.id]);
    expect(clashes([super5], course(["4/M"]), OFFICIAL)).toEqual([]);
    const super4 = course(["*4/W"]);
    expect(ids(clashes([super4], course(["4/W"]), OFFICIAL))).toEqual([super4.id]);
    expect(clashes([super4], course(["3/W"]), OFFICIAL)).toEqual([]);
  });

  it("catches a lab block in regular slots and period 8 against a super 7", () => {
    const lab = course(["4/M", "5/M", "6/M", "7/M"]);
    expect(ids(clashes([lab], course(["6/M"]), OFFICIAL))).toEqual([lab.id]);
    const super7 = course(["*7/F"]);
    expect(ids(clashes([super7], course(["8/F"]), OFFICIAL))).toEqual([super7.id]);
    expect(clashes([course(["7/F"])], course(["8/F"]), OFFICIAL)).toEqual([]);
  });

  it("lists each clashing course once, in plan order", () => {
    const a = course(["3/M", "3/W"]);
    const b = course(["3/W"]);
    const c = course(["5/F"]);
    expect(ids(clashes([a, b, c], course(["3/M", "3/W"]), OFFICIAL))).toEqual([a.id, b.id]);
  });

  it("follows a moved period 3", () => {
    const third = course(["3/W"]);
    const super4 = course(["*4/W"]);
    expect(clashes([third], super4, OFFICIAL)).toEqual([]);
    expect(ids(clashes([third], super4, lateThird))).toEqual([third.id]);
  });

  it("never clashes a course with no slots", () => {
    expect(clashes([course(["3/M"])], course([]), OFFICIAL)).toEqual([]);
  });
});

describe("planClashes", () => {
  it("is empty for a plan with no clash, and for an empty plan", () => {
    expect(planClashes([course(["3/M"]), course(["*4/M"])], OFFICIAL)).toEqual([]);
    expect(planClashes([], OFFICIAL)).toEqual([]);
  });

  it("names a pair that only the given times bring together, in plan order", () => {
    const super4 = course(["*4/M", "*4/W"]);
    const third = course(["3/M", "3/W"]);
    expect(planClashes([super4, third], OFFICIAL)).toEqual([]);
    expect(planClashes([super4, third], lateThird)).toEqual([[super4, third]]);
  });

  it("lists each pair once when three courses overlap", () => {
    const [a, b, c] = [course(["3/M"]), course(["3/M"]), course(["3/M"])];
    expect(planClashes([a, b, c], OFFICIAL)).toEqual([
      [a, b],
      [a, c],
      [b, c],
    ]);
  });

  it("does not pair a course with itself", () => {
    expect(planClashes([course(["3/W", "*4/W"])], lateThird)).toEqual([]);
  });
});

describe("canAdd", () => {
  it("refuses a clash that only the given times cause", () => {
    const third = course(["3/W"]);
    const super4 = course(["*4/W"]);
    expect(canAdd([third], super4, OFFICIAL)).toEqual({ ok: true });
    expect(canAdd([third], super4, lateThird)).toEqual({
      ok: false,
      reason: "clash",
      with: [third.id],
    });
  });

  it("accepts a course that fits", () => {
    expect(canAdd([course(["3/M"])], course(["4/M"]), OFFICIAL)).toEqual({ ok: true });
  });

  it("refuses the same course twice", () => {
    const a = course(["3/M"]);
    expect(canAdd([a], a, OFFICIAL)).toEqual({ ok: false, reason: "duplicate", with: [a.id] });
  });

  it("refuses another section of a course already in the plan", () => {
    const a = course(["3/M"], { code: "MAT101", section: "A" });
    const b = course(["5/TH"], { code: "MAT101", section: "B" });
    expect(canAdd([a], b, OFFICIAL)).toMatchObject({ ok: false, reason: "duplicate" });
  });

  it("refuses the same course in another language and at another time", () => {
    const english = course(["3/M", "3/W"], { code: "HPE001", lang: "E", section: "A" });
    const japanese = course(["6/F"], { code: "HPE001", lang: "J", section: "C" });
    expect(canAdd([english], japanese, OFFICIAL)).toEqual({
      ok: false,
      reason: "duplicate",
      with: [english.id],
    });
    expect(validatePlan([english.id, japanese.id], [english, japanese], OFFICIAL)).toMatchObject({
      ok: false,
    });
  });

  it("does not block different codes that share a title (cross-listed or per-program courses)", () => {
    const undergrad = course(["3/M"], { code: "MCC273", title: "Intercultural Communication" });
    const grad = course(["5/TU"], { code: "QPFD404", title: "Intercultural Communication" });
    expect(canAdd([undergrad], grad, OFFICIAL)).toEqual({ ok: true });
  });

  it("refuses a course with no fixed time", () => {
    expect(canAdd([], course([]), OFFICIAL)).toEqual({ ok: false, reason: "no_time", with: [] });
  });

  it("refuses a clash and names what it clashes with", () => {
    const a = course(["3/M"]);
    expect(canAdd([a], course(["3/M"]), OFFICIAL)).toEqual({
      ok: false,
      reason: "clash",
      with: [a.id],
    });
  });

  it("refuses the 21st course", () => {
    const plan = Array.from({ length: MAX_COURSES }, (_, i) =>
      course([`${(i % 7) + 1}/${["M", "TU", "W"][Math.floor(i / 7)]}`]),
    );
    expect(plan).toHaveLength(20);
    expect(canAdd(plan, course(["1/SA"]), OFFICIAL)).toMatchObject({ ok: false, reason: "full" });
  });

  it("reports a duplicate before a clash", () => {
    const a = course(["3/M"]);
    expect(canAdd([a], a, OFFICIAL)).toMatchObject({ reason: "duplicate" });
  });
});

describe("totalCredits", () => {
  it("adds counted credits", () => {
    expect(totalCredits([course(["1/M"]), course(["2/M"], { credits: 2 })])).toBe(5);
  });

  it("skips uncounted credits and courses with no credits", () => {
    const ela = course(["1/TU"], { credits: 9, creditsCounted: false, creditsText: "(9)" });
    const none = course(["1/W"], { credits: null, creditsText: "" });
    expect(totalCredits([ela, none, course(["1/F"])])).toBe(3);
  });

  it("adds thirds of a credit without drifting", () => {
    const pe = () => course(["1/M"], { credits: 1 / 3, creditsText: "1/3" });
    expect(totalCredits([pe(), pe(), pe()])).toBe(1);
    expect(totalCredits([pe(), course(["2/M"])])).toBe(3.33);
  });

  it("is 0 for an empty plan", () => {
    expect(totalCredits([])).toBe(0);
  });
});

describe("validatePlan", () => {
  const a = course(["3/M", "3/W"]);
  const b = course(["4/M"]);
  const clashWithA = course(["3/W"]);
  const noTime = course([]);
  const catalog = [a, b, clashWithA, noTime];

  it("accepts a good plan and returns its courses in the given order", () => {
    const r = validatePlan([b.id, a.id], catalog, OFFICIAL);
    expect(r.ok && ids(r.plan)).toEqual([b.id, a.id]);
  });

  it("accepts an empty plan", () => {
    expect(validatePlan([], catalog, OFFICIAL)).toEqual({ ok: true, plan: [] });
  });

  it("rejects an unknown id", () => {
    expect(validatePlan(["nope"], catalog, OFFICIAL)).toEqual({
      ok: false,
      errors: [{ id: "nope", reason: "unknown" }],
    });
  });

  it("rejects the same id twice", () => {
    expect(validatePlan([a.id, a.id], catalog, OFFICIAL)).toEqual({
      ok: false,
      errors: [{ id: a.id, reason: "duplicate", with: [a.id] }],
    });
  });

  it("rejects a clash, a course with no time, and reports every problem", () => {
    const r = validatePlan([a.id, clashWithA.id, noTime.id, "nope"], catalog, OFFICIAL);
    expect(r).toEqual({
      ok: false,
      errors: [
        { id: clashWithA.id, reason: "clash", with: [a.id] },
        { id: noTime.id, reason: "no_time", with: [] },
        { id: "nope", reason: "unknown" },
      ],
    });
  });

  it("rejects more than 20 courses without looking further", () => {
    const many = Array.from({ length: 21 }, (_, i) => `x${i}`);
    expect(validatePlan(many, catalog, OFFICIAL)).toEqual({
      ok: false,
      errors: [{ reason: "too_many" }],
    });
  });

  it("checks clashes with the times it is given", () => {
    const third = course(["3/W"]);
    const super4 = course(["*4/W"]);
    const both = [third, super4];
    expect(validatePlan(ids(both), both, OFFICIAL).ok).toBe(true);
    expect(validatePlan(ids(both), both, lateThird)).toEqual({
      ok: false,
      errors: [{ id: super4.id, reason: "clash", with: [third.id] }],
    });
  });

  it("accepts exactly 20 courses", () => {
    const cs = Array.from({ length: 20 }, (_, i) =>
      course([`${(i % 7) + 1}/${["M", "TU", "W"][Math.floor(i / 7)]}`]),
    );
    expect(
      validatePlan(
        cs.map((c) => c.id),
        cs,
        OFFICIAL,
      ).ok,
    ).toBe(true);
  });

  it("puts only ids and reasons in the errors", () => {
    const r = validatePlan([a.id, clashWithA.id], catalog, OFFICIAL);
    expect(JSON.stringify(r)).not.toContain(a.title);
  });
});

describe("the timetable rules stay pure", () => {
  it("import only from their own folder, so the browser and the Worker can both use them", () => {
    for (const f of readdirSync("src/timetable").filter((n) => n.endsWith(".ts"))) {
      const imports = [
        ...readFileSync(`src/timetable/${f}`, "utf8").matchAll(/from\s+"([^"]+)"/g),
      ].map((m) => m[1]);
      for (const i of imports) expect(i, f).toMatch(/^\.\//);
    }
  });
});

describe("formatCredits", () => {
  const pe = course(["1/M"], { credits: 1 / 3, creditsText: "1/3" });

  it.each([
    [0, "0"],
    [3, "3"],
    [1 / 3, "1/3"],
    [2 / 3, "2/3"],
    [0.5, "0.5"],
  ])("shows %d as %s", (credits, text) => {
    expect(formatCredits(credits)).toBe(text);
  });

  it("shows a total with thirds as a fraction", () => {
    const three = course(["2/M"]);
    expect(formatCredits(totalCredits([three, pe]))).toBe("3 1/3");
    expect(formatCredits(totalCredits([three, pe, pe]))).toBe("3 2/3");
    expect(formatCredits(totalCredits([pe, pe, pe]))).toBe("1");
    expect(formatCredits(totalCredits(Array(20).fill(pe)))).toBe("6 2/3");
  });
});

describe("sheetRows", () => {
  const lab = course(["3/M", "*4/W", "5/F"], {
    id: "30102",
    code: "PHY201",
    section: "B",
    title: "Physics",
    practice: ["5/F"],
  });
  const art = course([], {
    id: "30205",
    code: "ART101",
    title: "Drawing",
    credits: 9,
    creditsCounted: false,
    creditsText: "(9)",
  });
  const math = course(["1/TU"], { id: "30001", code: "MTH101", title: "Algebra" });

  it("lists the plan's courses in code order and leaves the plan's own order alone", () => {
    const planned = [lab.id, art.id, math.id];
    const rows = sheetRows(planned, [math, course(["2/M"]), lab, art]);
    expect(rows.map((r) => r.id)).toEqual([art.id, math.id, lab.id]);
    expect(planned).toEqual([lab.id, art.id, math.id]);
  });

  it("writes the section, the periods and the credits as the rest of the app does", () => {
    expect(sheetRows([lab.id, art.id], [lab, art])).toEqual([
      { id: "30205", code: "ART101", title: "Drawing", periods: "No set time", credits: "(9)" },
      { id: "30102", code: "PHY201 B", title: "Physics", periods: "3/M,*4/W,(5/F)", credits: "3" },
    ]);
  });

  it("keeps a course the list does not know, last, with its number", () => {
    const rows = sheetRows(["10001", lab.id, math.id], [math, lab]);
    expect(rows.map((r) => r.id)).toEqual([math.id, lab.id, "10001"]);
    expect(rows[2]).toMatchObject({ code: "", periods: "", credits: "" });
    expect(rows[2]?.title).toBe("Not in the course list");
  });
});
