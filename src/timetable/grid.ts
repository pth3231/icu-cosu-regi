import type { Course } from "./catalog";
import type { AddResult } from "./plan";
import { clashes } from "./plan";
import { DAYS, type Day, parseSlot, slotRange } from "./schedule";

export type Block = {
  id: string;
  code: string;
  day: Day;
  start: number;
  end: number;
  super: boolean;
  practice: boolean;
};

/** One block per readable slot of each course, with its real time in minutes. */
export function blocksOf(plan: Course[]): Block[] {
  return plan.flatMap((c) =>
    c.slots.flatMap((text) => {
      const slot = parseSlot(text);
      if (!slot) return [];
      const r = slotRange(slot);
      return [
        {
          id: c.id,
          code: c.code,
          day: r.day,
          start: r.start,
          end: r.end,
          super: slot.super,
          practice: !!c.practice?.includes(text),
        },
      ];
    }),
  );
}

/** Half the 10 minute break: rows turn over mid-break, so a class sits in the middle of its row. */
export const HALF_BREAK = 5;
const DAY_START = 8 * 60 + 45 - HALF_BREAK;
const END_P7 = 19 * 60 + 30 + HALF_BREAK;
const END_P8 = 20 * 60 + 55 + HALF_BREAK;

/** Monday to Saturday; ends after period 7, or after 8 when a block needs it. */
export function gridShape(blocks: Block[]): { days: Day[]; start: number; end: number } {
  const days = [...DAYS];
  return { days, start: DAY_START, end: blocks.some((b) => b.end > END_P7) ? END_P8 : END_P7 };
}

export type Row = { label: string; start: number; end: number };

/** Table rows that tile the day: each runs from mid-break to mid-break. */
export function periodRows(end: number): Row[] {
  const at = (p: number) => slotRange({ day: "M", period: p, super: false });
  const labels = ["1", "2", "3", "Lunch", "4", "5", "6", "7", "8"];
  const starts = labels.map((l) =>
    l === "Lunch" ? at(3).end + HALF_BREAK : at(Number(l)).start - HALF_BREAK,
  );
  const last = end === END_P8 ? 9 : 8;
  return labels.slice(0, last).map((label, i) => ({
    label,
    start: starts[i] as number,
    end: i + 1 < last ? (starts[i + 1] as number) : end,
  }));
}

const DAY_FULL: Record<Day, string> = {
  M: "Monday",
  TU: "Tuesday",
  W: "Wednesday",
  TH: "Thursday",
  F: "Friday",
  SA: "Saturday",
};
/** Minutes since midnight as "13:20". */
export const clock = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;

/** What to tell the student when `course` cannot join `plan`. Empty when it can. */
export function refusalMessage(course: Course, result: AddResult, plan: Course[]): string {
  if (result.ok) return "";
  if (result.reason === "duplicate") return `${course.code} is already in this plan.`;
  if (result.reason === "no_time")
    return `${course.code} has no set time, so it cannot go on the timetable.`;
  if (result.reason === "full") return "A plan holds at most 20 courses.";
  const other = clashes(plan, course)[0] as Course;
  const mine = blocksOf([course]);
  for (const b of blocksOf([other])) {
    const hit = mine.find((m) => m.day === b.day && m.start < b.end && b.start < m.end);
    if (hit)
      return `Clashes with ${other.code} on ${DAY_FULL[b.day]}, ${clock(b.start)} to ${clock(b.end)}.`;
  }
  return `Clashes with ${other.code}.`;
}
