// Rating rules. Pure functions, shared by the browser and the Worker (no imports from either).
import type { Course } from "../timetable/catalog";

export const MIN_RATINGS = 5;
export type Criterion = "teaching" | "attitude" | "difficulty";
export type Scores = { teaching: number | null; attitude: number | null; difficulty: number };
export type Published = { score: number; band: string; count: "5+" | "10+" | "25+" };

const NOT_PEOPLE = ["STAFF", "TBA"];
const SCORE = /^(10|[1-9])$/;
const QUALITY: [number, string][] = [
  [3, "Bad"],
  [5, "Average"],
  [7, "Good"],
  [Infinity, "Excellent"],
];
// Each row is the highest score of its band.
const BANDS: Record<Criterion, [number, string][]> = {
  teaching: QUALITY,
  attitude: QUALITY,
  difficulty: [
    [2, "Easy"],
    [4, "Normal"],
    [6, "Hard"],
    [8, "Very Hard"],
    [Infinity, "Extremely Difficult"],
  ],
};

// Control characters except newline, and the bidirectional overrides and isolates.
const UNSAFE = (n: number) =>
  (n < 0x20 && n !== 0x0a) ||
  (n >= 0x7f && n <= 0x9f) ||
  (n >= 0x202a && n <= 0x202e) ||
  (n >= 0x2066 && n <= 0x2069);

export function isPerson(instructor: string): boolean {
  return !NOT_PEOPLE.includes(instructor);
}

/** Whether the catalog lists this instructor for this course code, in any section. */
export function isKnownInCatalog(courses: Course[], code: string, instructor: string): boolean {
  return courses.some((c) => c.code === code && c.instructors.includes(instructor));
}

/** Every distinct instructor of the course code, across its sections, sorted. */
export function instructorsOf(courses: Course[], code: string): string[] {
  const names = courses.filter((c) => c.code === code).flatMap((c) => c.instructors);
  return [...new Set(names)].sort();
}

/** Scores as sent by the form. Only "1" to "10" pass; a person needs all three. */
export function parseScores(instructor: string, fields: Record<string, unknown>): Scores | null {
  const score = (value: unknown) =>
    typeof value === "string" && SCORE.test(value) ? Number(value) : null;
  const difficulty = score(fields.difficulty);
  if (difficulty === null) return null;
  if (!isPerson(instructor)) {
    if (fields.teaching !== undefined || fields.attitude !== undefined) return null;
    return { teaching: null, attitude: null, difficulty };
  }
  const teaching = score(fields.teaching);
  const attitude = score(fields.attitude);
  if (teaching === null || attitude === null) return null;
  return { teaching, attitude, difficulty };
}

/** Nearest whole score, halves up. The small tolerance absorbs float error from averaging. */
export function roundScore(mean: number): number {
  return Math.floor(mean + 0.5 + 1e-9);
}

export function band(criterion: Criterion, score: number): string {
  return BANDS[criterion].find(([max]) => score <= max)?.[1] ?? "";
}

/** A public score, or null under MIN_RATINGS. The exact count never leaves the server. */
export function publish(
  criterion: Criterion,
  mean: number | null,
  raters: number,
): Published | null {
  // Negated, so that a missing count hides the score too.
  if (mean === null || !Number.isFinite(mean) || !(raters >= MIN_RATINGS)) return null;
  const score = roundScore(mean);
  const count = raters >= 25 ? "25+" : raters >= 10 ? "10+" : "5+";
  return { score, band: band(criterion, score), count };
}

/** Trimmed text with LF line ends, or null when it is not text, empty, too long or unsafe. */
export function cleanBody(raw: unknown, max: number): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\r\n/g, "\n").trim();
  // Zero-width characters alone are empty too.
  if (!/[^\s\p{Cf}]/u.test(text) || [...text].length > max) return null;
  if ([...text].some((c) => UNSAFE(c.charCodeAt(0)))) return null;
  return text;
}

/** Why a post is reported. The table post_flags holds the same keys. */
export const FLAG_REASONS = {
  abuse: "Insult or abuse",
  personal_info: "Personal information",
  other: "Something else",
};
export type FlagReason = keyof typeof FLAG_REASONS;
