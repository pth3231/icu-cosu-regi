import type { Course } from "./catalog";
import type { AddResult } from "./plan";
import { clashes } from "./plan";
import { DAYS, type Day, parseSlot, type Span, slotRange, type Times } from "./schedule";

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
export function blocksOf(plan: Course[], times: Times): Block[] {
  return plan.flatMap((c) =>
    c.slots.flatMap((text) => {
      const slot = parseSlot(text);
      if (!slot) return [];
      const r = slotRange(slot, times);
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

/** Side by side places for blocks that overlap on one day, in the order given: lane `lane` of `of`. */
export function lanes(
  blocks: { day: Day; start: number; end: number }[],
): { lane: number; of: number }[] {
  const out = blocks.map(() => ({ lane: 0, of: 1 }));
  for (const day of DAYS) {
    const order = [...blocks.keys()]
      .filter((i) => blocks[i]?.day === day)
      .sort((a, b) => (blocks[a]?.start ?? 0) - (blocks[b]?.start ?? 0));
    let group: number[] = []; // blocks joined by a chain of overlaps: they share one width
    let ends: number[] = []; // when each lane of the group is free again
    for (const i of order) {
      const { start, end } = blocks[i] as { start: number; end: number };
      if (ends.every((e) => e <= start)) {
        group = [];
        ends = [];
      }
      const free = ends.findIndex((e) => e <= start);
      const lane = free < 0 ? ends.length : free;
      ends[lane] = end;
      group.push(i);
      out[i] = { lane, of: 1 };
      for (const j of group) (out[j] as { of: number }).of = ends.length;
    }
  }
  return out;
}

/** Break kept at each end of the grid and either side of lunch, in minutes. */
const PAD = 5;

/** Monday to Saturday; starts before period 1 and ends after period 7, or later when a block needs it. */
export function gridShape(
  blocks: Block[],
  times: Times,
): { days: Day[]; start: number; end: number } {
  const days = [...DAYS];
  const p1 = times.normal[1] as Span;
  const p7 = times.normal[7] as Span;
  const p8 = times.normal[8] as Span;
  const start = Math.min(Math.max(0, p1[0] - PAD), ...blocks.map((b) => b.start));
  const end7 = p7[1] + PAD;
  const end = blocks.some((b) => b.end > end7)
    ? Math.max(p8[1] + PAD, ...blocks.map((b) => b.end))
    : end7;
  return { days, start, end };
}

export type Row = { label: string; start: number; end: number };

/** Table rows that tile the day: each row turns over halfway between two periods (rounded down). */
export function periodRows(times: Times, shape: { start: number; end: number }): Row[] {
  const at = (p: number) => times.normal[p] as Span;
  const mid = (a: number, b: number) => Math.floor((a + b) / 2);
  const last = shape.end > at(7)[1] + PAD ? 8 : 7;
  const tops = [{ label: "1", start: shape.start }];
  for (let p = 2; p <= last; p++) {
    if (p === 4) tops.push({ label: "Lunch", start: at(3)[1] + PAD });
    tops.push({
      label: String(p),
      start: p === 4 ? at(4)[0] - PAD : mid(at(p - 1)[1], at(p)[0]),
    });
  }
  return tops.map((row, i) => ({ ...row, end: tops[i + 1]?.start ?? shape.end }));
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
export function refusalMessage(
  course: Course,
  result: AddResult,
  plan: Course[],
  times: Times,
): string {
  if (result.ok) return "";
  if (result.reason === "duplicate") return `${course.code} is already in this plan.`;
  if (result.reason === "no_time")
    return `${course.code} has no set time, so it cannot go on the timetable.`;
  if (result.reason === "full") return "A plan holds at most 20 courses.";
  const other = clashes(plan, course, times)[0] as Course;
  const mine = blocksOf([course], times);
  for (const b of blocksOf([other], times)) {
    const hit = mine.find((m) => m.day === b.day && m.start < b.end && b.start < m.end);
    if (hit)
      return `Clashes with ${other.code} on ${DAY_FULL[b.day]}, ${clock(b.start)} to ${clock(b.end)}.`;
  }
  return `Clashes with ${other.code}.`;
}
