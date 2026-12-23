// Plan rules. Pure functions, shared by the browser and the Worker (no imports from either).
import type { Course } from "./catalog";
import { parseSlot, type Range, slotRange, type Times } from "./schedule";
import { formatSlots } from "./terms";

export const MAX_COURSES = 20;

export type AddFailure = "duplicate" | "no_time" | "full" | "clash";
export type AddResult = { ok: true } | { ok: false; reason: AddFailure; with: string[] };
export type PlanError = {
  id?: string;
  reason: AddFailure | "unknown" | "too_many";
  with?: string[];
};

const ranges = (c: Course, times: Times): Range[] =>
  c.slots.flatMap((s) => {
    const slot = parseSlot(s);
    return slot ? [slotRange(slot, times)] : [];
  });

const overlap = (a: Range, b: Range) => a.day === b.day && a.start < b.end && b.start < a.end;

/** The plan's courses whose time overlaps `course` on the same day, in plan order. */
export function clashes(plan: Course[], course: Course, times: Times): Course[] {
  const mine = ranges(course, times);
  return plan.filter((p) => ranges(p, times).some((r) => mine.some((m) => overlap(r, m))));
}

/** Every pair of the plan's courses that overlaps: each pair once, in plan order. */
export function planClashes(plan: Course[], times: Times): [Course, Course][] {
  return plan.flatMap((a, i) =>
    clashes(plan.slice(i + 1), a, times).map((b): [Course, Course] => [a, b]),
  );
}

/**
 * Whether `course` may join `plan`. Another section of a course already in the plan counts as a
 * duplicate, because a student cannot take the same course twice in a term.
 */
export function canAdd(plan: Course[], course: Course, times: Times): AddResult {
  const same = plan.filter((p) => p.id === course.id || p.code === course.code);
  if (same.length) return { ok: false, reason: "duplicate", with: same.map((p) => p.id) };
  if (course.slots.length === 0) return { ok: false, reason: "no_time", with: [] };
  if (plan.length >= MAX_COURSES) return { ok: false, reason: "full", with: [] };
  const hit = clashes(plan, course, times);
  if (hit.length) return { ok: false, reason: "clash", with: hit.map((p) => p.id) };
  return { ok: true };
}

/** Credits that count toward the total, rounded to 2 decimals (so three thirds make 1). */
export function totalCredits(plan: Pick<Course, "credits" | "creditsCounted">[]): number {
  const sum = plan.reduce(
    (t, c) => (c.creditsCounted && c.credits !== null ? t + c.credits : t),
    0,
  );
  return Math.round(sum * 100) / 100;
}

/** Credits for display. Thirds, the only fraction ICUMap uses, read as "1/3" or "3 1/3". */
export function formatCredits(credits: number): string {
  const thirds = Math.round(credits * 3);
  // The tolerance covers totals, which are rounded to 2 decimals.
  if (thirds % 3 === 0 || Math.abs(credits * 3 - thirds) > 0.02) return String(credits);
  const whole = Math.floor(thirds / 3);
  return `${whole ? `${whole} ` : ""}${thirds % 3}/3`;
}

/** What the Worker runs on Save. Errors name ids and reasons only. */
export function validatePlan(
  courseIds: string[],
  catalog: Course[],
  times: Times,
): { ok: true; plan: Course[] } | { ok: false; errors: PlanError[] } {
  if (courseIds.length > MAX_COURSES) return { ok: false, errors: [{ reason: "too_many" }] };
  const byId = new Map(catalog.map((c) => [c.id, c]));
  const plan: Course[] = [];
  const errors: PlanError[] = [];
  for (const id of courseIds) {
    const course = byId.get(id);
    if (!course) {
      errors.push({ id, reason: "unknown" });
      continue;
    }
    const r = canAdd(plan, course, times);
    if (r.ok) plan.push(course);
    else errors.push({ id, reason: r.reason, with: r.with });
  }
  return errors.length ? { ok: false, errors } : { ok: true, plan };
}

export type SheetRow = {
  id: string;
  code: string;
  title: string;
  periods: string;
  credits: string;
};

/** The registration sheet: the plan's courses in code order, then unknown ids with their number. */
export function sheetRows(courseIds: string[], catalog: Course[]): SheetRow[] {
  const byId = new Map(catalog.map((c) => [c.id, c]));
  const known = courseIds
    .flatMap((id) => byId.get(id) ?? [])
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((c) => ({
      id: c.id,
      code: c.section ? `${c.code} ${c.section}` : c.code,
      title: c.title,
      periods: formatSlots(c.slots, c.practice),
      credits: c.creditsText,
    }));
  const unknown = courseIds
    .filter((id) => !byId.has(id))
    .map((id) => ({ id, code: "", title: "Not in the course list", periods: "", credits: "" }));
  return [...known, ...unknown];
}
