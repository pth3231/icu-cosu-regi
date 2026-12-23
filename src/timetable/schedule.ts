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
  // Period 8 (graduate evening courses) is not in the official table. Inferred: the same 10 minute
  // break and 75 minute class after period 7. Confirm with the Graduate School timetable.
  8: [hm(19, 40), hm(20, 55)],
};

/** Super periods (about 1.5 normal periods). Only on these days, never Tuesday or Saturday. */
const SUPER: Record<number, [number, number]> = {
  4: [hm(13, 20), hm(15, 15)],
  5: [hm(15, 25), hm(17, 20)],
  7: [hm(18, 15), hm(20, 10)],
};
const SUPER_DAYS: readonly Day[] = ["M", "W", "TH", "F"];

export type Span = readonly [start: number, end: number]; // minutes since midnight
export type Times = {
  normal: Readonly<Record<number, Span>>;
  super: Readonly<Record<number, Span>>;
};
export type TimeRow = { super: boolean; period: number; start: number; end: number };
export type TimeError = {
  super: boolean;
  period: number;
  reason: "range" | "short" | "overlap" | "lunch";
};
/** Today's periods. The rules take the times as an argument, so a saved set can replace them. */
export const OFFICIAL: Times = { normal: NORMAL, super: SUPER };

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
  if (isSuper && (!(period in SUPER) || !SUPER_DAYS.includes(day))) return null;
  return { day, period, super: isSuper };
}

/** Minutes since midnight. A parsed slot always has a time. */
export function slotRange(slot: Slot, times: Times): Range {
  const t = (slot.super ? times.super : times.normal)[slot.period] as Span;
  return { day: slot.day, start: t[0], end: t[1] };
}

/** The official table with the saved rows laid over it. */
export function timesFrom(rows: readonly TimeRow[]): Times {
  const normal: Record<number, Span> = { ...OFFICIAL.normal };
  const sup: Record<number, Span> = { ...OFFICIAL.super };
  for (const r of rows) (r.super ? sup : normal)[r.period] = [r.start, r.end];
  return { normal, super: sup };
}

/** One row per period that exists: normal 1 to 8, then super 4, 5 and 7. */
export function timeRows(times: Times): TimeRow[] {
  const rows = (group: "normal" | "super") =>
    Object.keys(OFFICIAL[group]).map((key) => {
      const [start, end] = times[group][Number(key)] as Span;
      return { super: group === "super", period: Number(key), start, end };
    });
  return [...rows("normal"), ...rows("super")];
}

const MIN_CLASS = 30; // a lower grid row would grow to fit its label and push the blocks out of line
const MIN_LUNCH = 40;
const inDay = (m: number) => Number.isInteger(m) && m >= 0 && m <= 1439;

/** Every rule the times break, in row order. Empty when they are valid. */
export function checkTimes(times: Times): TimeError[] {
  return timeRows(times).flatMap(({ super: isSuper, period, start, end }) => {
    const before = isSuper ? undefined : times.normal[period - 1]?.[1];
    const reasons: TimeError["reason"][] = [];
    if (!inDay(start) || !inDay(end)) reasons.push("range");
    if (end - start < MIN_CLASS) reasons.push("short");
    if (before !== undefined && start < before) reasons.push("overlap");
    if (before !== undefined && period === 4 && start - before < MIN_LUNCH) reasons.push("lunch");
    return reasons.map((reason) => ({ super: isSuper, period, reason }));
  });
}

/** Minutes since midnight of a strict "HH:MM", or null. */
export function parseClock(text: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text);
  return m ? hm(Number(m[1]), Number(m[2])) : null;
}

/** The times the page carries as JSON. Null when they are missing, malformed or break a rule. */
export function readTimes(json: string | undefined): Times | null {
  try {
    const times = timesFrom(timeRows(JSON.parse(json ?? "")));
    return checkTimes(times).length ? null : times;
  } catch {
    return null;
  }
}
