// Graduation rules for one entry year. Pure functions, shared by the browser and the Worker (no imports from either).
import { isObject } from "../timetable/catalog";

export type Match = { codes: string[]; prefixes: string[] };
export type Line = { id: string; label: string; min: number; match: Match };
export type Pattern = "single" | "majorMinor" | "double";
export type Part = { foundation: number; area: number; thesis: number };
export type MajorRule = { id: string; name: string; foundation: string[]; area: string[] };
export type Rules = {
  total: number;
  required: string[];
  thesis: string[];
  lines: Line[];
  tracks: { id: string; name: string; lines: Line[] }[];
  foundation: { min: number; codes: string[] };
  patterns: Record<Pattern, Part[]>;
  majors: MajorRule[];
};

type Check = (value: unknown, path: string, errors: string[]) => void;

const CODE = /^[A-Z]{2,5}\d{3}$/;
const PREFIX = /^[A-Z]{2,5}$/;
const MAX_CODES = 500;

const number =
  (lo: number, hi: number): Check =>
  (v, path, errors) => {
    if (typeof v !== "number" || !(v >= lo && v <= hi))
      errors.push(`${path} must be a number from ${lo} to ${hi}`);
  };

const str =
  (lo: number, hi: number): Check =>
  (v, path, errors) => {
    if (typeof v !== "string" || v.length < lo || v.length > hi)
      errors.push(`${path} must be text of ${lo} to ${hi} characters`);
  };

const matching =
  (re: RegExp, what: string): Check =>
  (v, path, errors) => {
    if (typeof v !== "string" || !re.test(v)) errors.push(`${path} must be ${what}`);
  };
const code = matching(CODE, "a course code such as BIO101");
const prefix = matching(PREFIX, "a letter prefix such as BIO");

/** A list with at most `max` items. With `unique`, the items' ids must differ. */
const list =
  (item: Check, max: number, unique = false): Check =>
  (v, path, errors) => {
    if (!Array.isArray(v)) return void errors.push(`${path} must be a list`);
    if (v.length > max) errors.push(`${path} has more than ${max} items`);
    for (const [i, x] of v.entries()) item(x, `${path}.${i}`, errors);
    if (unique) {
      const ids = v.map((x) => (isObject(x) ? x.id : undefined));
      // An id that is missing or not text has its own error.
      for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i)))
        if (typeof id === "string") errors.push(`${path} repeats the id ${id}`);
    }
  };

/** A list of exactly `n` parts. */
const parts =
  (n: number): Check =>
  (v, path, errors) => {
    list(part, n)(v, path, errors);
    if (Array.isArray(v) && v.length !== n) errors.push(`${path} must have ${n} part(s)`);
  };

/** An object with exactly these keys, each one required. */
const object =
  (shape: Record<string, Check>): Check =>
  (v, path, errors) => {
    if (!isObject(v)) return void errors.push(`${path || "rules"} must be an object`);
    const at = (key: string) => (path ? `${path}.${key}` : key);
    for (const key of Object.keys(shape)) {
      if (!Object.hasOwn(v, key)) errors.push(`${at(key)} is missing`);
      else shape[key]?.(v[key], at(key), errors);
    }
    for (const key of Object.keys(v))
      if (!Object.hasOwn(shape, key)) errors.push(`${at(key)} is not a known key`);
  };

const match = object({
  codes: list(code, MAX_CODES),
  prefixes: list(prefix, MAX_CODES),
});
const line = object({ id: str(1, 80), label: str(1, 80), min: number(0, 300), match });
const part = object({ foundation: number(0, 300), area: number(0, 300), thesis: number(0, 300) });
const major = object({
  id: str(1, 80),
  name: str(1, 80),
  foundation: list(code, MAX_CODES),
  area: list(code, MAX_CODES),
});
const track = object({ id: str(1, 80), name: str(1, 80), lines: list(line, 50, true) });

const schema = object({
  total: number(1, 300),
  required: list(code, MAX_CODES),
  thesis: list(code, MAX_CODES),
  lines: list(line, 50, true),
  tracks: list(track, 10, true),
  foundation: object({ min: number(0, 300), codes: list(code, MAX_CODES) }),
  patterns: object({ single: parts(1), majorMinor: parts(2), double: parts(2) }),
  majors: list(major, 80, true),
});

/** Reads the rules text. Refused rules come back with the reasons, never as a partial result. */
export function parseRules(
  input: string,
): { ok: true; rules: Rules } | { ok: false; errors: string[] } {
  let data: unknown;
  try {
    data = JSON.parse(input);
  } catch {
    return { ok: false, errors: ["the rules are not valid JSON"] };
  }
  const errors: string[] = [];
  schema(data, "", errors);
  return errors.length > 0 ? { ok: false, errors } : { ok: true, rules: data as Rules };
}
