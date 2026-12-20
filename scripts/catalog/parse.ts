// Turns the course offerings page into catalog courses. It reads only the course grid, never the
// page header (which shows who is signed in). Anything it does not recognise fails the run: it never
// skips a row and never guesses. Errors carry a code, never page text.

import { type Catalog, type Course, validateCatalog } from "../../src/timetable/catalog";
import { parseSlot } from "../../src/timetable/schedule";
import { decodeEntities } from "./html";

export type ParseErrorCode =
  | "no-grid"
  | "no-rows"
  | "bad-row"
  | "unknown-season"
  | "unknown-slot"
  | "unbalanced-slots"
  | "unknown-credits"
  | "invalid-catalog";

export class ParseError extends Error {
  constructor(
    readonly code: ParseErrorCode,
    /** Field-level problems from the validator (course ids and field names only). */
    readonly details: string[] = [],
  ) {
    super(`Could not read the course list (${code}).`);
    this.name = "ParseError";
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

const text = (html: string) =>
  decodeEntities(html.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();

/** `3/M,5/TU,(5/SA,6/SA)`: plain slots, and parenthesised groups kept apart as optional slots. */
function readSlots(schedule: string): { slots: string[]; optionalSlots: string[] } {
  const slots: string[] = [];
  const optionalSlots: string[] = [];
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
    (open ? optionalSlots : slots).push(t);
    if (closes) open = false;
  }
  if (open) throw new ParseError("unbalanced-slots");
  return { slots, optionalSlots };
}

/** Credits as written: `3`, `0`, `(9)` (not counted), `1/3` and `3/(9)` (the first number is used). */
function readCredits(raw: string): Pick<Course, "credits" | "creditsCounted" | "creditsText"> {
  if (raw === "") return { credits: null, creditsCounted: true, creditsText: "" };
  const m = /^(\()?(\d+(?:\.\d+)?)(\))?(?:\/\(?\d+(?:\.\d+)?\)?)?$/.exec(raw);
  if (!m || Boolean(m[1]) !== Boolean(m[3])) throw new ParseError("unknown-credits");
  return { credits: Number(m[2]), creditsCounted: !m[1], creditsText: raw };
}

function readRow(row: string): Offering {
  const f: Record<string, string> = {};
  for (const m of row.matchAll(/<span\b[^>]*\bid="[^"]*_lbl_(\w+)"[^>]*>([\s\S]*?)<\/span>/g)) {
    const key = m[1] ?? "";
    if (!(key in f)) f[key] = text(m[2] ?? "");
  }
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
      note: get("comment"),
    },
  };
}

/** Reads every course in the grid. */
export function parseOfferings(html: string): Offering[] {
  const grid = /<table\b[^>]*\bid="[^"]*_grv_course"[^>]*>([\s\S]*?)<\/table>/.exec(html);
  if (!grid) throw new ParseError("no-grid");
  const rows = [...(grid[1] ?? "").matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)]
    .map((m) => m[1] ?? "")
    .filter((r) => !/<th\b/.test(r));
  if (rows.length === 0) throw new ParseError("no-rows");
  return rows.map(readRow);
}

/** One validated catalog per term found on the page, sorted by term id. */
export function parseCatalogs(html: string, updated: string): Catalog[] {
  const terms = new Map<string, Course[]>();
  for (const { term, course } of parseOfferings(html))
    terms.set(term, [...(terms.get(term) ?? []), course]);
  const catalogs = [...terms]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([term, courses]): Catalog => {
      const season = { S: "Spring", A: "Autumn", W: "Winter" }[term.slice(4) as "S" | "A" | "W"];
      return { term, season, updated, courses };
    });
  const problems = catalogs.flatMap((c) => {
    const v = validateCatalog(c);
    return v.ok ? [] : v.errors.map((e) => `${c.term}: ${e}`);
  });
  if (problems.length) throw new ParseError("invalid-catalog", problems);
  return catalogs;
}
