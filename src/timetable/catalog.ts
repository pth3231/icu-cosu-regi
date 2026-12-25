import { parseSlot } from "./schedule.ts";
import { type Letter, SEASON } from "./terms.ts";

export type Lang = "J" | "E" | "O" | "";

export type Course = {
  id: string;
  code: string;
  section: string;
  title: string;
  titleJa: string;
  lang: Lang;
  credits: number | null;
  creditsCounted: boolean;
  /** The credits exactly as ICUMap writes them, such as "3", "(9)" or "1/3". */
  creditsText: string;
  instructors: string[];
  slots: string[];
  /** The slots ICUMap writes in parentheses (practice or lab classes). Absent when there are none. */
  practice?: string[];
  room: string;
  mode: string;
  note: string;
};

export type Catalog = { term: string; season: string; updated: string; courses: Course[] };

export type Validation = { ok: true; catalog: Catalog } | { ok: false; errors: string[] };

// Far above anything ICUMap lists today, so only a broken page reaches them.
const MAX_TEXT = 500;
const MAX_LIST = 50;

export const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const matches = (re: RegExp) => (v: unknown) => typeof v === "string" && re.test(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.length <= MAX_TEXT;
export const isStrings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length <= MAX_LIST && v.every(isText);

/** Per field what it must be: the check and its words. It also gets the object the field is in. */
type Rules<T> = Record<keyof T, [(v: unknown, of: Partial<T>) => boolean, string]>;
const TEXT: [typeof isText, string] = [isText, `text of at most ${MAX_TEXT} characters`];

const TOP: Rules<Catalog> = {
  term: [matches(/^\d{4}[SAW]$/), "like 2026A"],
  season: [(v, { term }) => v === SEASON[String(term).slice(4) as Letter], "that of the term"],
  updated: [matches(/^\d{4}-\d{2}-\d{2}$/), "YYYY-MM-DD"],
  courses: [Array.isArray, "a list"],
};
const COURSE: Rules<Course> = {
  id: [matches(/^\d{1,10}$/), "1 to 10 digits"],
  code: [(v) => isText(v) && v !== "", `${TEXT[1]}, not empty`],
  section: TEXT,
  title: TEXT,
  titleJa: TEXT,
  lang: [(v) => ["J", "E", "O", ""].includes(v as string), "J, E, O or empty"],
  credits: [(v) => v === null || (typeof v === "number" && v >= 0), "0 or more, or null"],
  creditsCounted: [(v) => typeof v === "boolean", "true or false"],
  creditsText: TEXT,
  instructors: [isStrings, `a list of at most ${MAX_LIST} texts`],
  slots: [(v) => isStrings(v) && v.every(parseSlot), `a list of at most ${MAX_LIST} known slots`],
  practice: [
    (v, { slots }) => v === undefined || (isStrings(v) && v.every((s) => slots?.includes?.(s))),
    "some of the slots",
  ],
  room: TEXT,
  mode: TEXT,
  note: TEXT,
};

function problems<T>(v: unknown, rules: Rules<T>): string[] {
  if (!isObject(v)) return ["is not an object"];
  const checks = Object.entries(rules) as [string, Rules<T>[keyof T]][];
  return [
    ...Object.keys(v).flatMap((k) => (Object.hasOwn(rules, k) ? [] : `unknown key "${k}"`)),
    ...checks.flatMap(([k, [ok, what]]) =>
      ok(v[k], v as Partial<T>) ? [] : `${k} must be ${what}`,
    ),
  ];
}

/**
 * Checks a catalog. Unknown keys are refused, so nothing unexpected (such as a name) can ride along.
 * Messages name the course id and the field, never the field's text.
 */
export function validateCatalog(input: unknown): Validation {
  const errors = problems(input, TOP);
  const { courses } = (input ?? {}) as Partial<Catalog>;
  const seen = new Set<string>();
  for (const [i, c] of Array.isArray(courses) ? courses.entries() : []) {
    const id = COURSE.id[0](c?.id, c) ? c.id : `#${i}`;
    if (seen.has(id)) errors.push(`course ${id}: duplicate id`);
    seen.add(id);
    errors.push(...problems(c, COURSE).map((e) => `course ${id}: ${e}`));
  }
  return errors.length ? { ok: false, errors } : { ok: true, catalog: input as Catalog };
}
