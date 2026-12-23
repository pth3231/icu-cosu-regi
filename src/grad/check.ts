// Graduation check: compares a student's passed courses with one year's rules. Pure functions, no imports from browser or Worker.
import type { Line, Pattern, Rules } from "./rules";

export type Completed = {
  code: string;
  title: string;
  term: string;
  credits: number;
  counted: boolean;
};
export type Profile = { entryYear: number; track: string; pattern: Pattern; majors: string[] };
export type LineResult = {
  id: string;
  label: string;
  min: number;
  earned: number;
  status: "met" | "short" | "unchecked";
  courses: Completed[];
};
export type Report = {
  total: LineResult;
  lines: LineResult[];
  missingRequired: string[];
  leftOut: number;
};

/** A target that takes courses. `feeds` marks a major's foundation, which overall foundation also sees. */
type Slot = {
  id: string;
  label: string;
  min: number;
  empty: boolean;
  takes: (code: string) => boolean;
  feeds: boolean;
  courses: Completed[];
};

const PATTERNS: Pattern[] = ["single", "majorMinor", "double"];
const round = (n: number) => Math.round(n * 100) / 100;
const sum = (courses: Completed[]) => courses.reduce((n, c) => n + c.credits, 0);
const letters = (code: string) => /^[A-Z]+(?=\d)/.exec(code)?.[0] ?? "";
// Rounded, or the noise of adding thirds would break a tie.
const gap = (s: Slot) => round(s.min - sum(s.courses));

/** Academic year of an enrolled term such as 2025S. Null for anything else. */
export function entryYearOf(enrolled: string | undefined): number | null {
  const m = /^(\d{4})[SAW]$/.exec(enrolled ?? "");
  return m ? Number(m[1]) : null;
}

/** The choices that are saved and valid. Anything else is left out. */
export function parseProfile(text: string | null): Partial<Profile> {
  let data: unknown;
  try {
    data = JSON.parse(text ?? "");
  } catch {
    return {};
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return {};
  const { entryYear, track, pattern, majors } = data as Record<string, unknown>;
  const out: Partial<Profile> = {};
  if (typeof entryYear === "number" && Number.isInteger(entryYear)) out.entryYear = entryYear;
  if (typeof track === "string") out.track = track;
  const picked = PATTERNS.find((p) => p === pattern);
  if (picked) out.pattern = picked;
  if (Array.isArray(majors) && majors.every((m): m is string => typeof m === "string"))
    out.majors = majors;
  return out;
}

/** Codes that count more than once, in code order. The thesis runs over several terms, so it is left out. */
export function repeatedCodes(passed: Completed[], thesis: string[]): string[] {
  const codes = passed.filter((c) => c.counted && !thesis.includes(c.code)).map((c) => c.code);
  return [...new Set(codes.filter((code, i) => codes.indexOf(code) !== i))].sort();
}

export function check(passed: Completed[], rules: Rules, profile: Profile): Report {
  const counted = passed.filter((c) => c.counted);
  const parts = rules.patterns[profile.pattern];
  // Each major keeps its place: a second major without a first one still has the second one's minimums.
  const picks = parts.flatMap((p, k) => {
    const id = profile.majors[k];
    const m = rules.majors.find((x) => x.id === id);
    return m && profile.majors.indexOf(m.id) === k ? [{ m, p }] : [];
  });

  const rule = (l: Line): Slot => {
    const { codes, prefixes } = l.match;
    return {
      id: l.id,
      label: l.label,
      min: l.min,
      empty: codes.length === 0 && prefixes.length === 0,
      takes: (c) => codes.includes(c) || prefixes.includes(letters(c)),
      feeds: false,
      courses: [],
    };
  };
  const listed = (
    id: string,
    label: string,
    min: number,
    codes: string[],
    feeds: boolean,
  ): Slot => ({
    id,
    label,
    min,
    empty: codes.length === 0,
    takes: (c) => codes.includes(c),
    feeds,
    courses: [],
  });

  // Common lines first, then the track's lines, then the thesis. Each course goes to one of them at most.
  const common = [
    ...rules.lines,
    ...(rules.tracks.find((t) => t.id === profile.track)?.lines ?? []),
  ].filter((l) => l.min > 0);
  const lineSlots = common.map(rule);
  const thesisMin = parts[0]?.thesis ?? 0;
  const thesisSlots =
    thesisMin > 0 ? [listed("thesis", "Thesis", thesisMin, rules.thesis, false)] : [];

  const owner = new Map<number, Slot>();
  const give = (i: number, c: Completed, s: Slot) => {
    s.courses.push(c);
    owner.set(i, s);
  };
  counted.forEach((c, i) => {
    const s = lineSlots.find((l) => l.takes(c.code)) ?? thesisSlots.find((t) => t.takes(c.code));
    if (s) give(i, c, s);
  });

  // Majors: a course in one list goes first, then a course in several goes to the larger gap.
  const majorSlots = picks
    .flatMap(({ m, p }) => [
      listed(`foundation:${m.id}`, `Foundation, ${m.name}`, p.foundation, m.foundation, true),
      listed(`area:${m.id}`, `Area, ${m.name}`, p.area, m.area, false),
    ])
    .filter((s) => s.min > 0);
  const best = (cands: Slot[]) => cands.reduce((a, b) => (gap(b) > gap(a) ? b : a));
  for (const shared of [false, true]) {
    counted.forEach((c, i) => {
      const cands = owner.has(i) ? [] : majorSlots.filter((s) => s.takes(c.code));
      if (cands.length > 0 && cands.length > 1 === shared) give(i, c, best(cands));
    });
  }

  // Overall foundation: any major's foundation or the extra codes, unless a line other than a major's foundation took it.
  const foundationCodes = new Set([
    ...rules.majors.flatMap((m) => m.foundation),
    ...rules.foundation.codes,
  ]);
  const overall: Slot = {
    id: "foundation",
    label: "Foundation",
    min: rules.foundation.min,
    empty: foundationCodes.size === 0 || rules.majors.some((m) => m.foundation.length === 0),
    takes: (c) => foundationCodes.has(c),
    feeds: false,
    courses: [],
  };
  counted.forEach((c, i) => {
    const s = owner.get(i);
    if (foundationCodes.has(c.code) && (!s || s.feeds)) overall.courses.push(c);
  });

  const result = (s: Pick<Slot, "id" | "label" | "min" | "empty" | "courses">): LineResult => {
    const earned = round(sum(s.courses));
    const status = earned >= s.min ? "met" : s.empty ? "unchecked" : "short";
    return { id: s.id, label: s.label, min: s.min, earned, status, courses: s.courses };
  };

  return {
    total: result({
      id: "total",
      label: "Total",
      min: rules.total,
      empty: false,
      courses: counted,
    }),
    lines: [...lineSlots, ...thesisSlots, ...majorSlots, overall]
      .filter((s) => s.min > 0)
      .map(result),
    missingRequired: rules.required.filter((code) => !passed.some((c) => c.code === code)),
    leftOut: round(sum(passed.filter((c) => !c.counted))),
  };
}
