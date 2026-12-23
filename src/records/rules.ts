// Past-term record rules. Pure functions, shared by the browser and the Worker (no imports from either).
import type { Course } from "../timetable/catalog";
import { formatCredits, totalCredits } from "../timetable/plan";
import { currentTerm, termOrder } from "../timetable/terms";

export const MAX_ROWS = 30;
export const MAX_TERMS = 40;

export type Result = "passed" | "not_passed";
export type Entry = {
  code: string;
  title: string;
  credits: number;
  creditsCounted: boolean;
  result: Result;
};
export type Row = {
  code: string;
  title: string;
  credits: string;
  counted: boolean;
  result: Result;
  remove: boolean;
};
export type RowError = {
  row: number;
  field: "code" | "title" | "credits";
  reason: "required" | "too_long" | "invalid" | "duplicate";
};
export type Post = { user: string; base: string; intent: "save" | "delete"; rows: Row[] };

const ROW_FIELD = /^(code|title|credits|counted|remove|result)\.(0|[1-9]\d*)$/;
const CONTROL = /\p{Cc}/u;
const isResult = (v: unknown): v is Result => v === "passed" || v === "not_passed";

const text = (v: unknown) => (typeof v === "string" ? v : null);

/** Reads a form post. Null for anything the route answers with 400. Typed text is kept as it is. */
export function parsePost(fields: Record<string, unknown>): Post | null {
  const { user, base, intent } = fields;
  if (typeof user !== "string" || typeof base !== "string") return null;
  if (intent !== "save" && intent !== "delete") return null;

  const byRow = new Map<number, Record<string, unknown>>();
  for (const [key, value] of Object.entries(fields)) {
    if (key === "user" || key === "base" || key === "intent") continue;
    const m = ROW_FIELD.exec(key);
    if (!m) return null;
    const [, field = "", digits = ""] = m;
    const n = Number(digits);
    if (n >= MAX_ROWS) return null;
    const row = byRow.get(n) ?? {};
    row[field] = value;
    byRow.set(n, row);
  }

  const rows: Row[] = [];
  for (const [, f] of [...byRow].sort(([a], [b]) => a - b)) {
    const code = text(f.code ?? "");
    const title = text(f.title ?? "");
    const credits = text(f.credits ?? "");
    const result = f.result;
    if (code === null || title === null || credits === null || !isResult(result)) return null;
    if (f.counted !== undefined && f.counted !== "on") return null;
    if (f.remove !== undefined && f.remove !== "on") return null;
    rows.push({
      code,
      title,
      credits,
      counted: f.counted === "on",
      result,
      remove: f.remove === "on",
    });
  }
  return { user, base, intent, rows };
}

const WHOLE_OR_THIRDS = /^(?:(\d+)\s+)?([12])\/3$|^(\d+(?:\.\d{1,2})?)$/;

/** Credits as typed: "3", "1.5", "1/3", "2/3" or "3 1/3". 0.33 is a third. Null for anything else, or over 30. */
export function parseCredits(input: string): number | null {
  const m = WHOLE_OR_THIRDS.exec(input.trim());
  if (!m) return null;
  const credits = m[3] !== undefined ? Number(m[3]) : Number(m[1] ?? 0) + Number(m[2]) / 3;
  if (credits > 30) return null;
  // formatCredits shows 0.33 as 1/3, so it must also add up as 1/3.
  const thirds = Math.round(credits * 3);
  return Math.abs(credits * 3 - thirds) < 0.025 ? thirds / 3 : credits;
}

/** Cleans a course code: NFKC, no spaces or invisible characters, upper case. */
const cleanCode = (code: string) =>
  code
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[\s\p{Cf}]/gu, "");

/**
 * Turns form rows into entries. Blank and removed rows are skipped. Errors name the row by its
 * 0-based index in `rows`, in row order, then code, title and credits.
 */
export function checkRows(
  rows: Row[],
): { ok: true; entries: Entry[] } | { ok: false; errors: RowError[] } {
  const entries: Entry[] = [];
  const errors: RowError[] = [];
  const codes = new Set<string>();

  rows.forEach((r, row) => {
    if (r.remove) return;
    if (!r.code.trim() && !r.title.trim() && !r.credits.trim()) return;

    const code = cleanCode(r.code);
    const title = r.title.trim();
    const credits = parseCredits(r.credits);

    let codeError: RowError["reason"] | null = null;
    if (!code) codeError = "required";
    else if ([...code].length > 16) codeError = "too_long";
    else if (CONTROL.test(code)) codeError = "invalid";
    else if (codes.has(code)) codeError = "duplicate";
    else codes.add(code);

    let titleError: RowError["reason"] | null = null;
    if (!title) titleError = "required";
    else if ([...title].length > 200) titleError = "too_long";
    else if (CONTROL.test(title)) titleError = "invalid";

    let creditsError: RowError["reason"] | null = null;
    if (!r.credits.trim()) creditsError = "required";
    else if (credits === null) creditsError = "invalid";

    if (codeError) errors.push({ row, field: "code", reason: codeError });
    if (titleError) errors.push({ row, field: "title", reason: titleError });
    if (creditsError) errors.push({ row, field: "credits", reason: creditsError });
    if (!codeError && !titleError && credits !== null) {
      entries.push({
        code,
        title,
        credits,
        creditsCounted: r.counted,
        result: r.result,
      });
    }
  });

  return errors.length ? { ok: false, errors } : { ok: true, entries };
}

/** Rows for the passed courses of a plan, in plan order. Unknown course ids are returned as `missing`. */
export function rowsFromPlan(
  courseIds: string[],
  catalog: Course[],
): { rows: Row[]; missing: string[] } {
  const byId = new Map(catalog.map((c) => [c.id, c]));
  const rows: Row[] = [];
  const missing: string[] = [];
  for (const id of courseIds) {
    const c = byId.get(id);
    if (!c) {
      missing.push(id);
      continue;
    }
    rows.push({
      code: c.code,
      title: c.title,
      credits: c.credits === null ? "" : formatCredits(c.credits),
      counted: c.creditsCounted,
      result: "passed",
      remove: false,
    });
  }
  return { rows, missing };
}

/**
 * Totals for the records page. Earned is passed and counted credits. A course that runs over
 * several terms counts once, in the term marked, so its unmarked passes go to `notCounted`.
 * `repeated` lists codes passed more than once.
 */
export function summarize(entries: Entry[]): {
  earned: number;
  notCounted: number;
  repeated: string[];
} {
  const passed = entries.filter((e) => e.result === "passed");
  const passes = new Map<string, number>();
  for (const e of passed) passes.set(e.code, (passes.get(e.code) ?? 0) + 1);
  const repeated = [...passes]
    .filter(([, n]) => n > 1)
    .map(([code]) => code)
    .sort();
  const notCounted = passed
    .filter((e) => !e.creditsCounted)
    .map((e) => ({ credits: e.credits, creditsCounted: true }));
  return {
    earned: totalCredits(passed),
    notCounted: totalCredits(notCounted),
    repeated,
  };
}

/** Finished or current plan terms that have no record yet, newest first. */
export function termsToRecord(planTerms: string[], recorded: string[], today: string): string[] {
  const current = termOrder(currentTerm(today));
  const done = new Set(recorded);
  return [...new Set(planTerms)]
    .filter((t) => !done.has(t) && termOrder(t) <= current)
    .sort((a, b) => termOrder(b) - termOrder(a));
}
