// Turns the course offerings page into catalog courses. It reads only the course grid, never the
// page header (which shows who is signed in). Anything it does not recognise fails the run: it never
// skips a row and never guesses. Errors carry a code, never page text.

import { type Catalog, type Course, validateCatalog } from "../../src/timetable/catalog.ts";
import { parseSlot } from "../../src/timetable/schedule.ts";
import { type Letter, SEASON } from "../../src/timetable/terms.ts";
import { EMAIL } from "./gates.ts";
import { labels } from "./html.ts";

export type ParseErrorCode =
  | "no-grid"
  | "no-rows"
  | "bad-row"
  | "unknown-season"
  | "unknown-slot"
  | "unbalanced-slots"
  | "unknown-credits"
  | "invalid-catalog"
  | "no-major-control"
  | "not-search-page"
  | "filter-ignored"
  | "majors-empty"
  | "too-few-courses"
  | "personal-data"
  | "invalid-majors";

export class ParseError extends Error {
  readonly code: ParseErrorCode;
  /** Field-level problems from the validator (course ids and field names only). */
  readonly details: string[];
  constructor(code: ParseErrorCode, details: string[] = []) {
    super(`Could not read the course list (${code}).`);
    this.name = "ParseError";
    this.code = code;
    this.details = details;
  }
}

export type Offering = { term: string; course: Course };

const SEASON_LETTER: Record<string, string> = { Spring: "S", Autumn: "A", Winter: "W" };
const REQUIRED = [
  "rgno",
  "season",
  "ay",
  "course_no",
  "lang",
  "section",
  "title_e",
  "title_j",
  "schedule",
  "room",
  "comment",
  "online_flg",
  "instructor",
  "unit",
];

/**
 * `3/M,5/TU,(5/SA,6/SA)`: parentheses group practice (lab) blocks. They are regular slots, and are
 * also listed in `practice` so the page can mark them.
 */
function readSlots(schedule: string): { slots: string[]; practice?: string[] } {
  const slots: string[] = [];
  const practice: string[] = [];
  let open = false;
  for (const raw of schedule.split(",")) {
    let t = raw.trim();
    if (!t) continue;
    if (t.startsWith("(")) {
      if (open) throw new ParseError("unbalanced-slots");
      open = true;
      t = t.slice(1);
    }
    const closes = t.endsWith(")");
    if (closes) {
      if (!open) throw new ParseError("unbalanced-slots");
      t = t.slice(0, -1);
    }
    if (!parseSlot(t)) throw new ParseError("unknown-slot");
    slots.push(t);
    if (open) practice.push(t);
    if (closes) open = false;
  }
  if (open) throw new ParseError("unbalanced-slots");
  return practice.length ? { slots, practice } : { slots };
}

const NUM = String.raw`\d+(?:\.\d+)?`;
const CREDITS: [RegExp, (m: RegExpExecArray) => [number, boolean] | null][] = [
  // 3, 0: counted credits
  [new RegExp(`^(${NUM})$`), (m) => [Number(m[1]), true]],
  // (9): shown in parentheses, not counted (English for Liberal Arts)
  [new RegExp(`^\\((${NUM})\\)$`), (m) => [Number(m[1]), false]],
  // 1/3: a third of a credit (physical education)
  [/^(\d+)\/(\d+)$/, (m) => (Number(m[2]) > 0 ? [Number(m[1]) / Number(m[2]), true] : null)],
  // 3/(9): 3 credits each term, 9 in total over the terms (senior thesis). The term's credits are 3.
  [new RegExp(`^(${NUM})/\\(${NUM}\\)$`), (m) => [Number(m[1]), true]],
];

/** Credits as ICUMap writes them. A shape it has not seen fails the run. */
function readCredits(raw: string): Pick<Course, "credits" | "creditsCounted" | "creditsText"> {
  if (raw === "") return { credits: null, creditsCounted: true, creditsText: "" };
  for (const [re, read] of CREDITS) {
    const m = re.exec(raw);
    const got = m && read(m);
    if (got) return { credits: got[0], creditsCounted: got[1], creditsText: raw };
  }
  throw new ParseError("unknown-credits");
}

function readRow(row: string): Offering {
  const f = labels(row);
  for (const k of REQUIRED) if (!(k in f)) throw new ParseError("bad-row");
  const get = (k: string) => f[k] ?? "";
  const letter = SEASON_LETTER[get("season")];
  if (!letter) throw new ParseError("unknown-season");
  if (!/^\d{4}$/.test(get("ay")) || !get("rgno")) throw new ParseError("bad-row");
  return {
    term: `${get("ay")}${letter}`,
    course: {
      id: get("rgno"),
      code: get("course_no"),
      section: get("section"),
      title: get("title_e"),
      titleJa: get("title_j"),
      lang: get("lang") as Course["lang"],
      ...readCredits(get("unit")),
      instructors: get("instructor")
        .split("/")
        .map((s) => s.trim())
        .filter(Boolean),
      ...readSlots(get("schedule")),
      room: get("room"),
      mode: get("online_flg"),
      // Comments are free text. An address there must not reach the repository, nor stop the whole run.
      note: get("comment").replace(new RegExp(EMAIL, "g"), "(address on ICUMap)"),
    },
  };
}

/** The course rows of the grid, without its header. */
export function gridRows(html: string): string[] {
  const grid = /<table\b[^>]*\bid="[^"]*_grv_course"[^>]*>([\s\S]*?)<\/table>/.exec(html);
  if (!grid) throw new ParseError("no-grid");
  const rows = [...(grid[1] ?? "").matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)]
    .map((m) => m[1] ?? "")
    .filter((r) => !/<th\b/.test(r));
  if (rows.length === 0) throw new ParseError("no-rows");
  return rows;
}

/** Reads every course in the grid. */
export const parseOfferings = (html: string): Offering[] => gridRows(html).map(readRow);

/** One validated catalog per term found on the page, sorted by term id. */
export function parseCatalogs(html: string, updated: string): Catalog[] {
  const terms = new Map<string, Course[]>();
  for (const { term, course } of parseOfferings(html))
    terms.set(term, [...(terms.get(term) ?? []), course]);
  const catalogs = [...terms]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([term, courses]): Catalog => {
      return { term, season: SEASON[term.slice(4) as Letter], updated, courses };
    });
  const problems = catalogs.flatMap((c) => {
    const v = validateCatalog(c);
    return v.ok ? [] : v.errors.map((e) => `${c.term}: ${e}`);
  });
  if (problems.length) throw new ParseError("invalid-catalog", problems);
  return catalogs;
}
