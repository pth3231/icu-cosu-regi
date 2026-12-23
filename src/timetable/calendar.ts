// The calendar file: one weekly event per class slot, through the term, in Japan time.
import type { Course } from "./catalog";
import { type Day, parseSlot, slotRange, type Times } from "./schedule";

export type TermDates = { first: string; last: string; noClass: readonly string[] }; // YYYY-MM-DD

/** Every date from one to the other, both included. */
function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000)
    out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/**
 * Source: https://www.icu.ac.jp/en/about/calendar/ (read 2026-12-23). `first` is "Classes Begin";
 * `last` is the day before the first Reading Day.
 */
export const TERM_DATES: Readonly<Record<string, TermDates>> = {
  "2026S": {
    first: "2026-04-11",
    last: "2026-06-17",
    noClass: ["2026-05-02", ...daysBetween("2026-05-04", "2026-05-06")],
  },
  "2026A": {
    first: "2026-09-05",
    last: "2026-11-10",
    noClass: daysBetween("2026-10-10", "2026-10-13"),
  },
  "2026W": {
    first: "2026-12-04",
    last: "2027-02-22",
    noClass: [...daysBetween("2026-12-23", "2027-01-05"), "2027-01-11", "2027-02-05", "2027-02-06"],
  },
  "2027S": {
    first: "2027-04-10",
    last: "2027-06-16",
    noClass: ["2027-05-01", ...daysBetween("2027-05-03", "2027-05-05")],
  },
  "2027A": {
    first: "2027-09-04",
    last: "2027-11-10",
    noClass: [...daysBetween("2027-10-09", "2027-10-12"), "2027-11-03"],
  },
  "2027W": {
    first: "2027-12-03",
    last: "2028-02-21",
    noClass: [...daysBetween("2027-12-23", "2028-01-05"), "2028-01-10", "2028-02-04", "2028-02-05"],
  },
};

const WEEKDAYS: readonly (Day | undefined)[] = [undefined, "M", "TU", "W", "TH", "F", "SA"];

/** The dates of one weekday in the term: held, and skipped (no class). Sundays are in neither. */
export function classDates(day: Day, dates: TermDates) {
  const held: string[] = [];
  const skipped: string[] = [];
  for (const d of daysBetween(dates.first, dates.last)) {
    if (WEEKDAYS[new Date(d).getUTCDay()] !== day) continue;
    (dates.noClass.includes(d) ? skipped : held).push(d);
  }
  return { held, skipped };
}

const ZONE = "Asia/Tokyo";
// Japan has no summer time, so one fixed offset is enough.
const TIMEZONE = [
  "BEGIN:VTIMEZONE",
  `TZID:${ZONE}`,
  "BEGIN:STANDARD",
  "DTSTART:19700101T000000",
  "TZOFFSETFROM:+0900",
  "TZOFFSETTO:+0900",
  "END:STANDARD",
  "END:VTIMEZONE",
];

/** A local time on a date, as `YYYYMMDDTHHMM00`. */
const local = (date: string, minute: number) =>
  `${date.replaceAll("-", "")}T${String(Math.floor(minute / 60)).padStart(2, "0")}${String(minute % 60).padStart(2, "0")}00`;

/** Escapes a TEXT value and drops control characters, so input cannot start a new line. */
function escapeText(s: string) {
  const escaped = s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r\n|\r|\n/g, "\\n");
  return [...escaped]
    .filter((ch) => ch === "\t" || (ch >= " " && (ch < "\u007f" || ch > "\u009f")))
    .join("");
}

/** Folds a line at 75 octets. A continuation starts with a space and never splits a character. */
function fold(line: string) {
  const out: string[] = [];
  let cur = "";
  let size = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (size + n > 75) {
      out.push(cur);
      cur = " ";
      size = 1;
    }
    cur += ch;
    size += n;
  }
  out.push(cur);
  return out.join("\r\n");
}

/**
 * The plan as an .ics file, or null when the term has no class dates. Courses in a recess and
 * courses without a time are left out and named in `left`.
 */
export function calendarFile(
  plan: Course[],
  term: string,
  times: Times,
  now: Date,
): { text: string; left: { course: Course; why: "recess" | "no_time" }[] } | null {
  const dates = TERM_DATES[term];
  if (!dates) return null;
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const left: { course: Course; why: "recess" | "no_time" }[] = [];
  const events: string[][] = [];
  for (const course of plan) {
    if (/RECESS/.test(course.note)) {
      left.push({ course, why: "recess" });
      continue;
    }
    if (course.slots.length === 0) {
      left.push({ course, why: "no_time" });
      continue;
    }
    for (const text of course.slots) {
      const slot = parseSlot(text);
      if (!slot) continue;
      const { start, end } = slotRange(slot, times);
      const { held, skipped } = classDates(slot.day, dates);
      const first = held[0];
      if (!first) continue;
      const summary = [course.code, course.section, course.title].filter(Boolean).join(" ");
      const practice = course.practice?.includes(text) ? " (practice)" : "";
      events.push([
        "BEGIN:VEVENT",
        `UID:${term}-${course.id}-${slot.day}-${slot.period}${slot.super ? "s" : ""}@icu-cosu-regi`,
        `DTSTAMP:${stamp}`,
        `DTSTART;TZID=${ZONE}:${local(first, start)}`,
        `DTEND;TZID=${ZONE}:${local(first, end)}`,
        `RRULE:FREQ=WEEKLY;UNTIL=${dates.last.replaceAll("-", "")}T145959Z`,
        ...skipped.filter((d) => d > first).map((d) => `EXDATE;TZID=${ZONE}:${local(d, start)}`),
        `SUMMARY:${escapeText(summary + practice)}`,
        `LOCATION:${escapeText(course.room)}`,
        `DESCRIPTION:${course.instructors.map((n) => escapeText(n)).join("\\n")}`,
        "END:VEVENT",
      ]);
    }
  }
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//icu-cosu-regi//timetable//EN",
    ...TIMEZONE,
    ...events.flat(),
    "END:VCALENDAR",
  ];
  return { text: `${lines.map(fold).join("\r\n")}\r\n`, left };
}
