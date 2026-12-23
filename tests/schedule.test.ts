import { describe, expect, it } from "vitest";
import {
  checkTimes,
  DAYS,
  OFFICIAL,
  parseClock,
  parseSlot,
  readTimes,
  slotRange,
  type Times,
  timeRows,
  timesFrom,
} from "../src/timetable/schedule";

const hm = (h: number, m: number) => h * 60 + m;

describe("parseSlot", () => {
  it("reads period then day", () => {
    expect(parseSlot("3/M")).toEqual({ day: "M", period: 3, super: false });
    expect(parseSlot("7/SA")).toEqual({ day: "SA", period: 7, super: false });
  });

  it("reads a leading star as a super period", () => {
    expect(parseSlot("*4/W")).toEqual({ day: "W", period: 4, super: true });
    expect(parseSlot("*7/F")).toEqual({ day: "F", period: 7, super: true });
  });

  it("knows period 8 (graduate evening)", () => {
    expect(parseSlot("8/TU")).toEqual({ day: "TU", period: 8, super: false });
  });

  it.each([
    "",
    "3",
    "M/3",
    "3/X",
    "0/M",
    "9/M",
    "3/m",
    " 3/M",
    "3/M ",
    "**4/M",
    "(5/M",
    "*4/TU",
    "*4/SA",
    "*5/TU",
    "*1/M",
    "*2/W",
    "*3/F",
    "*6/M",
    "*8/M",
  ])("rejects %j", (text) => {
    expect(parseSlot(text)).toBeNull();
  });

  it("lists Monday to Saturday", () => {
    expect(DAYS).toEqual(["M", "TU", "W", "TH", "F", "SA"]);
  });
});

describe("slotRange (official New Timetable, academic year 2025)", () => {
  it.each([
    ["1/M", hm(8, 45), hm(10, 0)],
    ["2/M", hm(10, 10), hm(11, 25)],
    ["3/M", hm(11, 35), hm(12, 50)],
    ["4/M", hm(14, 0), hm(15, 15)],
    ["5/M", hm(15, 25), hm(16, 40)],
    ["6/M", hm(16, 50), hm(18, 5)],
    ["7/M", hm(18, 15), hm(19, 30)],
    ["*4/M", hm(13, 20), hm(15, 15)],
    ["*5/W", hm(15, 25), hm(17, 20)],
    ["*7/F", hm(18, 15), hm(20, 10)],
  ])("%s", (text, start, end) => {
    const slot = parseSlot(text);
    expect(slot && slotRange(slot, OFFICIAL)).toEqual({ day: slot?.day, start, end });
  });

  it("reads the times it is given, normal and super apart", () => {
    const times: Times = {
      normal: { ...OFFICIAL.normal, 4: [hm(14, 10), hm(15, 20)] },
      super: { ...OFFICIAL.super, 4: [hm(13, 30), hm(15, 20)] },
    };
    const at = (period: number, isSuper: boolean) =>
      slotRange({ day: "W", period, super: isSuper }, times);
    expect(at(4, false)).toEqual({ day: "W", start: hm(14, 10), end: hm(15, 20) });
    expect(at(4, true)).toEqual({ day: "W", start: hm(13, 30), end: hm(15, 20) });
    expect(at(5, false)).toEqual({ day: "W", start: hm(15, 25), end: hm(16, 40) });
  });

  it("puts period 8 after period 7 with the same 10 minute break and 75 minute length (inferred)", () => {
    for (const day of ["M", "TU", "W", "TH", "F", "SA"]) {
      const slot = parseSlot(`8/${day}`);
      expect(slot && slotRange(slot, OFFICIAL)).toEqual({
        day,
        start: hm(19, 40),
        end: hm(20, 55),
      });
    }
  });

  it("makes period 8 clash with a super period 7 but not with period 7", () => {
    const r = (t: string) => {
      const s = parseSlot(t);
      const x = s && slotRange(s, OFFICIAL);
      if (!x) throw new Error(t);
      return x;
    };
    expect(r("8/M").start < r("*7/M").end).toBe(true);
    expect(r("8/M").start < r("7/M").end).toBe(false);
  });

  it("makes a super period overlap its neighbours but not the next free period", () => {
    const range = (t: string) => {
      const s = parseSlot(t);
      const r = s && slotRange(s, OFFICIAL);
      if (!r) throw new Error(t);
      return r;
    };
    const overlap = (a: string, b: string) =>
      range(a).start < range(b).end && range(b).start < range(a).end;
    expect(overlap("*5/M", "5/M")).toBe(true);
    expect(overlap("*5/M", "6/M")).toBe(true);
    expect(overlap("*5/M", "4/M")).toBe(false);
    expect(overlap("*4/M", "4/M")).toBe(true);
    expect(overlap("*4/M", "3/M")).toBe(false);
    expect(overlap("*7/M", "7/M")).toBe(true);
  });
});

const withTimes = (normal: Times["normal"], sup: Times["super"] = {}): Times => ({
  normal: { ...OFFICIAL.normal, ...normal },
  super: { ...OFFICIAL.super, ...sup },
});

describe("timesFrom and timeRows", () => {
  it("lists normal 1 to 8, then super 4, 5 and 7", () => {
    const rows = timeRows(OFFICIAL);
    expect(rows.map((r) => `${r.super ? "*" : ""}${r.period}`)).toEqual(
      ["1", "2", "3", "4", "5", "6", "7", "8", "*4", "*5", "*7"], // the periods that exist
    );
    expect(rows[0]).toEqual({ super: false, period: 1, start: hm(8, 45), end: hm(10, 0) });
  });

  it("means the official table when there are no rows, and overlays the rows it gets", () => {
    expect(timesFrom([])).toEqual(OFFICIAL);
    const row = { super: true, period: 4, start: 810, end: 920 };
    expect(timesFrom([row])).toEqual(withTimes({}, { 4: [810, 920] }));
    expect(OFFICIAL.super[4]).toEqual([hm(13, 20), hm(15, 15)]); // not changed in place
  });

  it("round-trips", () => {
    const times = withTimes({ 3: [700, 775] }, { 7: [1100, 1200] });
    expect(timesFrom(timeRows(times))).toEqual(times);
  });
});

describe("checkTimes", () => {
  it("accepts the official times and every limit exactly", () => {
    expect(checkTimes(OFFICIAL)).toEqual([]);
    // Period 1 from midnight, 30 minutes long; no break before 2; 40 minutes of lunch; 8 to 23:59.
    const limits = withTimes({ 1: [0, 30], 2: [30, 60], 4: [810, 915], 8: [1409, 1439] });
    expect(checkTimes(limits)).toEqual([]);
  });

  it.each<[string, Times, ReturnType<typeof checkTimes>]>([
    ["no number", withTimes({ 2: [Number.NaN, 685] }), [err(false, 2, "range")]],
    ["a fraction", withTimes({}, { 5: [925.5, 1040] }), [err(true, 5, "range")]],
    ["before midnight", withTimes({ 1: [-1, 600] }), [err(false, 1, "range")]],
    ["past midnight", withTimes({ 8: [1180, 1440] }), [err(false, 8, "range")]],
    ["29 minutes", withTimes({ 6: [1010, 1039] }), [err(false, 6, "short")]],
    ["an end before the start", withTimes({}, { 7: [1200, 1100] }), [err(true, 7, "short")]],
    ["a minute of overlap", withTimes({ 2: [599, 685] }), [err(false, 2, "overlap")]],
    ["39 minutes of lunch", withTimes({ 4: [809, 915] }), [err(false, 4, "lunch")]],
    [
      "two periods",
      withTimes({ 1: [525, 540] }, { 4: [900, 910] }),
      [err(false, 1, "short"), err(true, 4, "short")],
    ],
  ])("reports %s", (_, times, errors) => {
    expect(checkTimes(times)).toEqual(errors);
  });

  it("lets a super period overlap normal ones", () => {
    expect(checkTimes(withTimes({}, { 4: [600, 1000] }))).toEqual([]);
  });
});

function err(isSuper: boolean, period: number, reason: "range" | "short" | "overlap" | "lunch") {
  return { super: isSuper, period, reason };
}

describe("parseClock", () => {
  it.each([
    ["00:00", 0],
    ["08:45", hm(8, 45)],
    ["23:59", 1439],
  ])("reads %s", (text, minutes) => {
    expect(parseClock(text)).toBe(minutes);
  });

  it.each([
    "",
    "8:45",
    "24:00",
    "12:60",
    "12:5",
    "12:30:00",
    " 12:30",
    "12:30\n",
    "1２:30",
    "-1:30",
  ])("refuses %j", (text) => {
    expect(parseClock(text)).toBeNull();
  });
});

describe("readTimes", () => {
  it("reads back what the page carries", () => {
    const times = withTimes({ 3: [700, 775] });
    expect(readTimes(JSON.stringify(times))).toEqual(times);
  });

  it.each([
    ["nothing", undefined],
    ["an empty text", ""],
    ["broken JSON", "{"],
    ["null", "null"],
    ["a missing group", JSON.stringify({ normal: OFFICIAL.normal })],
    ["a missing period", JSON.stringify({ normal: {}, super: OFFICIAL.super })],
    ["a time as text", JSON.stringify(withTimes({ 1: ["525", 600] as never }))],
    ["times that break a rule", JSON.stringify(withTimes({ 1: [600, 525] }))],
  ])("gives null for %s", (_, json) => {
    expect(readTimes(json)).toBeNull();
  });
});
