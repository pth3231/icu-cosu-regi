import { parseSlot } from "./schedule.ts";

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

const SEASONS: Record<string, string> = { S: "Spring", A: "Autumn", W: "Winter" };
const TOP = ["term", "season", "updated", "courses"];
const COURSE = [
  "id",
  "code",
  "section",
  "title",
  "titleJa",
  "lang",
  "credits",
  "creditsCounted",
  "creditsText",
  "instructors",
  "slots",
  "practice",
  "room",
  "mode",
  "note",
];
const TEXT = ["code", "section", "title", "titleJa", "creditsText", "room", "mode", "note"];

export const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
// Far above anything ICUMap lists today, so only a broken page reaches them.
const MAX_TEXT = 500;
const MAX_LIST = 50;
const isText = (v: unknown): v is string => typeof v === "string" && v.length <= MAX_TEXT;
const isStrings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length <= MAX_LIST && v.every(isText);

/**
 * Checks a catalog. Unknown keys are refused, so nothing unexpected (such as a name) can ride along.
 * Messages name the course id and the field, never the field's text.
 */
export function validateCatalog(input: unknown): Validation {
  const errors: string[] = [];
  if (!isObject(input)) return { ok: false, errors: ["catalog is not an object"] };

  for (const k of Object.keys(input)) if (!TOP.includes(k)) errors.push(`unknown key "${k}"`);
  const term = input.term;
  if (typeof term !== "string" || !/^\d{4}[SAW]$/.test(term))
    errors.push("term must look like 2026A");
  else if (input.season !== SEASONS[term.slice(4)]) errors.push("season does not match the term");
  if (typeof input.updated !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.updated))
    errors.push("updated must be YYYY-MM-DD");
  if (!Array.isArray(input.courses))
    return { ok: false, errors: [...errors, "courses must be a list"] };

  const seen = new Set<string>();
  for (const [i, c] of input.courses.entries()) {
    if (!isObject(c)) {
      errors.push(`course #${i} is not an object`);
      continue;
    }
    const id = typeof c.id === "string" && /^\d{1,10}$/.test(c.id) ? c.id : `#${i}`;
    const bad = (what: string) => errors.push(`course ${id}: ${what}`);
    if (id.startsWith("#")) bad("id must be 1 to 10 digits");
    else if (seen.has(id)) bad("duplicate id");
    else seen.add(id);
    for (const k of Object.keys(c)) if (!COURSE.includes(k)) bad(`unknown key "${k}"`);
    for (const k of TEXT)
      if (!isText(c[k]) || (k === "code" && c[k] === ""))
        bad(
          `${k} must be text${k === "code" ? ", not empty" : ""} and at most ${MAX_TEXT} characters`,
        );
    if (!["J", "E", "O", ""].includes(c.lang as string)) bad("lang must be J, E, O or empty");
    if (c.credits !== null && !(typeof c.credits === "number" && c.credits >= 0))
      bad("credits must be a number of 0 or more, or null");
    if (typeof c.creditsCounted !== "boolean") bad("creditsCounted must be true or false");
    if (!isStrings(c.instructors)) bad(`instructors must be a list of at most ${MAX_LIST} texts`);
    if (!isStrings(c.slots)) bad(`slots must be a list of at most ${MAX_LIST} texts`);
    else for (const s of c.slots) if (!parseSlot(s)) bad(`slots has an unknown slot "${s}"`);
    const slots = c.slots as unknown[];
    if (c.practice !== undefined) {
      if (!isStrings(c.practice) || !c.practice.every((s) => slots?.includes?.(s)))
        bad("practice must list some of the slots");
    }
  }

  return errors.length ? { ok: false, errors } : { ok: true, catalog: input as unknown as Catalog };
}
