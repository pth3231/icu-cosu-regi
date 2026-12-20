import { describe, expect, it } from "vitest";
import { DAYS, parseSlot, slotRange } from "../src/timetable/schedule";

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

  it("knows period 8 (graduate evening) even though its time is not confirmed", () => {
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
    expect(slot && slotRange(slot)).toEqual({ day: slot?.day, start, end });
  });

  it("has no confirmed time for period 8", () => {
    const slot = parseSlot("8/TU");
    expect(slot && slotRange(slot)).toBeNull();
  });

  it("makes a super period overlap its neighbours but not the next free period", () => {
    const range = (t: string) => {
      const s = parseSlot(t);
      const r = s && slotRange(s);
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
