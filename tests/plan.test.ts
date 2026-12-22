import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Course } from "../src/timetable/catalog";
import {
  canAdd,
  clashes,
  formatCredits,
  MAX_COURSES,
  totalCredits,
  validatePlan,
} from "../src/timetable/plan";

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

describe("clashes", () => {
  it("finds a course in the same slot", () => {
    const a = course(["3/M", "3/W"]);
    expect(ids(clashes([a], course(["3/W"])))).toEqual([a.id]);
  });

  it("does not clash on another day or an adjacent period", () => {
    const a = course(["3/M"]);
    expect(clashes([a], course(["3/TU"]))).toEqual([]);
    expect(clashes([a], course(["4/M"]))).toEqual([]);
    expect(clashes([a], course(["2/M"]))).toEqual([]);
  });

  it("catches a super period against its neighbours but not the free period", () => {
    const super5 = course(["*5/M"]);
    expect(ids(clashes([super5], course(["5/M"])))).toEqual([super5.id]);
    expect(ids(clashes([super5], course(["6/M"])))).toEqual([super5.id]);
    expect(clashes([super5], course(["4/M"]))).toEqual([]);
    const super4 = course(["*4/W"]);
    expect(ids(clashes([super4], course(["4/W"])))).toEqual([super4.id]);
    expect(clashes([super4], course(["3/W"]))).toEqual([]);
  });

  it("catches a lab block in regular slots and period 8 against a super 7", () => {
    const lab = course(["4/M", "5/M", "6/M", "7/M"]);
    expect(ids(clashes([lab], course(["6/M"])))).toEqual([lab.id]);
    const super7 = course(["*7/F"]);
    expect(ids(clashes([super7], course(["8/F"])))).toEqual([super7.id]);
    expect(clashes([course(["7/F"])], course(["8/F"]))).toEqual([]);
  });

  it("lists each clashing course once, in plan order", () => {
    const a = course(["3/M", "3/W"]);
    const b = course(["3/W"]);
    const c = course(["5/F"]);
    expect(ids(clashes([a, b, c], course(["3/M", "3/W"])))).toEqual([a.id, b.id]);
  });

  it("never clashes a course with no slots", () => {
    expect(clashes([course(["3/M"])], course([]))).toEqual([]);
  });
});

describe("canAdd", () => {
  it("accepts a course that fits", () => {
    expect(canAdd([course(["3/M"])], course(["4/M"]))).toEqual({ ok: true });
  });

  it("refuses the same course twice", () => {
    const a = course(["3/M"]);
    expect(canAdd([a], a)).toEqual({ ok: false, reason: "duplicate", with: [a.id] });
  });

  it("refuses another section of a course already in the plan", () => {
    const a = course(["3/M"], { code: "MAT101", section: "A" });
    const b = course(["5/TH"], { code: "MAT101", section: "B" });
    expect(canAdd([a], b)).toMatchObject({ ok: false, reason: "duplicate" });
  });

  it("refuses the same course in another language and at another time", () => {
    const english = course(["3/M", "3/W"], { code: "HPE001", lang: "E", section: "A" });
    const japanese = course(["6/F"], { code: "HPE001", lang: "J", section: "C" });
    expect(canAdd([english], japanese)).toEqual({
      ok: false,
      reason: "duplicate",
      with: [english.id],
    });
    expect(validatePlan([english.id, japanese.id], [english, japanese])).toMatchObject({
      ok: false,
    });
  });

  it("does not block different codes that share a title (cross-listed or per-program courses)", () => {
    const undergrad = course(["3/M"], { code: "MCC273", title: "Intercultural Communication" });
    const grad = course(["5/TU"], { code: "QPFD404", title: "Intercultural Communication" });
    expect(canAdd([undergrad], grad)).toEqual({ ok: true });
  });

  it("refuses a course with no fixed time", () => {
    expect(canAdd([], course([]))).toEqual({ ok: false, reason: "no_time", with: [] });
  });

  it("refuses a clash and names what it clashes with", () => {
    const a = course(["3/M"]);
    expect(canAdd([a], course(["3/M"]))).toEqual({ ok: false, reason: "clash", with: [a.id] });
  });

  it("refuses the 21st course", () => {
    const plan = Array.from({ length: MAX_COURSES }, (_, i) =>
      course([`${(i % 7) + 1}/${["M", "TU", "W"][Math.floor(i / 7)]}`]),
    );
    expect(plan).toHaveLength(20);
    expect(canAdd(plan, course(["1/SA"]))).toMatchObject({ ok: false, reason: "full" });
  });

  it("reports a duplicate before a clash", () => {
    const a = course(["3/M"]);
    expect(canAdd([a], a)).toMatchObject({ reason: "duplicate" });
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
    const r = validatePlan([b.id, a.id], catalog);
    expect(r.ok && ids(r.plan)).toEqual([b.id, a.id]);
  });

  it("accepts an empty plan", () => {
    expect(validatePlan([], catalog)).toEqual({ ok: true, plan: [] });
  });

  it("rejects an unknown id", () => {
    expect(validatePlan(["nope"], catalog)).toEqual({
      ok: false,
      errors: [{ id: "nope", reason: "unknown" }],
    });
  });

  it("rejects the same id twice", () => {
    expect(validatePlan([a.id, a.id], catalog)).toEqual({
      ok: false,
      errors: [{ id: a.id, reason: "duplicate", with: [a.id] }],
    });
  });

  it("rejects a clash, a course with no time, and reports every problem", () => {
    const r = validatePlan([a.id, clashWithA.id, noTime.id, "nope"], catalog);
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
    expect(validatePlan(many, catalog)).toEqual({ ok: false, errors: [{ reason: "too_many" }] });
  });

  it("accepts exactly 20 courses", () => {
    const cs = Array.from({ length: 20 }, (_, i) =>
      course([`${(i % 7) + 1}/${["M", "TU", "W"][Math.floor(i / 7)]}`]),
    );
    expect(
      validatePlan(
        cs.map((c) => c.id),
        cs,
      ).ok,
    ).toBe(true);
  });

  it("puts only ids and reasons in the errors", () => {
    const r = validatePlan([a.id, clashWithA.id], catalog);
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
