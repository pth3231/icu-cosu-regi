// The weekly time table. Source: ICU "New Timetable (from Academic Year 2025)".
// Every time lives here, so a change is one edit.

export const DAYS = ["M", "TU", "W", "TH", "F", "SA"] as const;
export type Day = (typeof DAYS)[number];

const hm = (h: number, m: number) => h * 60 + m;

/** Normal periods, Monday to Saturday. Lunch (12:50 to 14:00) has no class. */
const NORMAL: Record<number, [number, number]> = {
  1: [hm(8, 45), hm(10, 0)],
  2: [hm(10, 10), hm(11, 25)],
  3: [hm(11, 35), hm(12, 50)],
  4: [hm(14, 0), hm(15, 15)],
  5: [hm(15, 25), hm(16, 40)],
  6: [hm(16, 50), hm(18, 5)],
  7: [hm(18, 15), hm(19, 30)],
};

/** Super periods (about 1.5 normal periods). Only on these days, never Tuesday or Saturday. */
const SUPER: Record<number, [number, number]> = {
  4: [hm(13, 20), hm(15, 15)],
  5: [hm(15, 25), hm(17, 20)],
  7: [hm(18, 15), hm(20, 10)],
};
const SUPER_DAYS: readonly Day[] = ["M", "W", "TH", "F"];

/** ICUMap also lists period 8 (graduate evening courses). Its time is not confirmed, so it has no range. */
const LAST_PERIOD = 8;

export type Slot = { day: Day; period: number; super: boolean };
export type Range = { day: Day; start: number; end: number };

const SLOT = /^(\*)?([1-8])\/(M|TU|W|TH|F|SA)$/;

/** Parses ICUMap's `period/day` (`3/M`, super: `*4/W`). Returns null for anything not in the table. */
export function parseSlot(text: string): Slot | null {
  const m = SLOT.exec(text);
  if (!m) return null;
  const period = Number(m[2]);
  const day = m[3] as Day;
  const isSuper = m[1] === "*";
  if (period > LAST_PERIOD) return null;
  if (isSuper && (!(period in SUPER) || !SUPER_DAYS.includes(day))) return null;
  return { day, period, super: isSuper };
}

/** Minutes since midnight, or null when the time is not confirmed (period 8). */
export function slotRange(slot: Slot): Range | null {
  const t = (slot.super ? SUPER : NORMAL)[slot.period];
  return t ? { day: slot.day, start: t[0], end: t[1] } : null;
}
