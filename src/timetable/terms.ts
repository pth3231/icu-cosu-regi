import { type Day, parseSlot } from "./schedule.ts";

export const SEASON = { S: "Spring", A: "Autumn", W: "Winter" } as const;
const ORDER = { S: 0, A: 1, W: 2 } as const;
export const DAY_NAME: Record<Day, string> = {
  M: "Monday",
  TU: "Tuesday",
  W: "Wednesday",
  TH: "Thursday",
  F: "Friday",
  SA: "Saturday",
};
export const shortDay = (day: Day) => DAY_NAME[day].slice(0, 3);

export type Letter = keyof typeof SEASON;
const split = (term: string) => ({
  year: Number(term.slice(0, 4)),
  letter: term.slice(4) as Letter,
});

export const termLabel = (term: string) => `${term.slice(0, 4)} ${SEASON[split(term).letter]}`;

/** Spring, Autumn, Winter within an academic year, oldest first. */
export const sortTerms = (terms: string[]) =>
  [...terms].sort((a, b) => {
    const x = split(a);
    const y = split(b);
    return x.year - y.year || ORDER[x.letter] - ORDER[y.letter];
  });

/** The term a date (YYYY-MM-DD) falls in. The academic year starts in April, so January to March is the previous year's Winter. */
export function currentTerm(date: string): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  if (month >= 9) return `${year}A`;
  if (month >= 4) return `${year}S`;
  return `${year - 1}W`;
}

/** A number that grows with time for real terms: Spring, Autumn, Winter, then the next year's Spring. */
export const termOrder = (term: string) => Number(term.slice(0, 4)) * 3 + ORDER[split(term).letter];

/** The term the timetable opens on: the remembered one while it is not finished, else the current one, else the remembered one, else the latest shown. */
export function openingTerm(shown: string[], remembered: string, today: string): string {
  const current = currentTerm(today);
  if (shown.includes(remembered) && termOrder(remembered) >= termOrder(current)) return remembered;
  if (shown.includes(current)) return current;
  if (shown.includes(remembered)) return remembered;
  return sortTerms(shown).at(-1) ?? remembered;
}

/** The date in Japan (YYYY-MM-DD) at a moment given in milliseconds. */
export const jstDate = (ms: number): string =>
  new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);

/** Schedules are kept for this many academic years (the current one included). */
export const KEEP_YEARS = 7;

export function termAge(term: string, today: string): "kept" | "obsolete" | "future" {
  const year = Number(term.slice(0, 4));
  const now = Number(currentTerm(today).slice(0, 4));
  if (year <= now - KEEP_YEARS) return "obsolete";
  return year > now + KEEP_YEARS ? "future" : "kept";
}

/** A slot as ICUMap writes it, such as "3/M" or "*4/W" (a star marks a super period). */
export function formatSlot(text: string): string {
  return parseSlot(text) ? text.trim() : text;
}

/** All slots of a course, joined the way ICUMap prints them: "3/M,5/TU,3/W". */
export function formatSlots(slots: string[], practice: string[] = []) {
  if (!slots.length) return "No set time";
  // A run of practice slots shares one pair of parentheses.
  return slots
    .map((s, i) => {
      if (!practice.includes(s)) return formatSlot(s);
      const open = practice.includes(slots[i - 1] ?? "") ? "" : "(";
      const close = practice.includes(slots[i + 1] ?? "") ? "" : ")";
      return `${open}${formatSlot(s)}${close}`;
    })
    .join(",");
}

/** One grid cell in ICUMap's style: period, a slash and the day letters, such as "2/F". */
export const slotCode = (day: Day, period: number) => `${period}/${day}`;

const ORDINAL = ["th", "st", "nd", "rd"];
/** "Mon 3rd period", for a grid cell. */
export const formatPeriod = (day: Day, period: number) =>
  `${shortDay(day)} ${period}${ORDINAL[period] ?? "th"} period`;
