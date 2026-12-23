import { describe, expect, it } from "vitest";
import {
  currentTerm,
  formatPeriod,
  formatSlot,
  formatSlots,
  openingTerm,
  slotCode,
  sortTerms,
  termLabel,
  termOrder,
} from "../src/timetable/terms";

describe("terms", () => {
  it("labels a term", () => {
    expect(termLabel("2026A")).toBe("2026 Autumn");
    expect(termLabel("2027W")).toBe("2027 Winter");
    expect(termLabel("2026S")).toBe("2026 Spring");
  });

  it("orders terms by the academic year: Spring, Autumn, Winter", () => {
    expect(sortTerms(["2026W", "2027S", "2026A", "2026S"])).toEqual([
      "2026S",
      "2026A",
      "2026W",
      "2027S",
    ]);
  });

  it("finds the term a date falls in (the academic year starts in April)", () => {
    expect(currentTerm("2026-04-01")).toBe("2026S");
    expect(currentTerm("2026-08-31")).toBe("2026S");
    expect(currentTerm("2026-09-01")).toBe("2026A");
    expect(currentTerm("2026-12-20")).toBe("2026A");
    expect(currentTerm("2027-01-05")).toBe("2026W");
    expect(currentTerm("2027-03-31")).toBe("2026W");
  });

  it("gives each term a number that grows with time: S, A, W, then the next year's S", () => {
    const order = ["2026S", "2026A", "2026W", "2027S"].map(termOrder);
    expect(order).toEqual([...new Set(order)].sort((a, b) => a - b));
  });
});

describe("openingTerm", () => {
  const today = "2026-10-01"; // 2026A

  it("stays on the remembered term when it is the current one or later", () => {
    expect(openingTerm(["2026S", "2026A", "2026W"], "2026W", today)).toBe("2026W");
    expect(openingTerm(["2026S", "2026A", "2026W"], "2026A", today)).toBe("2026A");
  });

  it("opens the current term when the remembered one is finished or not shown", () => {
    expect(openingTerm(["2026S", "2026A", "2026W"], "2026S", today)).toBe("2026A");
    expect(openingTerm(["2026S", "2026A", "2026W"], "2027S", today)).toBe("2026A");
  });

  it("opens a finished remembered term when the current one is not shown", () => {
    expect(openingTerm(["2025W", "2026S"], "2025W", today)).toBe("2025W");
  });

  it("opens the latest shown term when neither is shown", () => {
    expect(openingTerm(["2025A", "2025W", "2025S"], "2024A", today)).toBe("2025W");
  });
});

describe("formatSlot", () => {
  it("writes a slot for people", () => {
    expect(formatSlot("3/M")).toBe("3/M");
    expect(formatSlot("5/TU")).toBe("5/TU");
    expect(formatSlot("*4/W")).toBe("*4/W");
    expect(formatSlot("1/SA")).toBe("1/SA");
  });

  it("leaves text it does not know as it is", () => {
    expect(formatSlot("weird")).toBe("weird");
  });

  it("joins slots and says so when there are none", () => {
    expect(formatSlots(["3/M", "3/W"])).toBe("3/M,3/W");
    expect(formatSlots([])).toBe("No set time");
  });
});

describe("formatPeriod", () => {
  it("writes a grid cell with an ordinal", () => {
    expect(formatPeriod("M", 3)).toBe("Mon 3rd period");
    expect(formatPeriod("TU", 1)).toBe("Tue 1st period");
    expect(formatPeriod("W", 2)).toBe("Wed 2nd period");
    expect(formatPeriod("F", 4)).toBe("Fri 4th period");
  });
});

describe("slotCode", () => {
  it("writes a cell the way ICUMap does", () => {
    expect(slotCode("F", 2)).toBe("2/F");
    expect(slotCode("TU", 5)).toBe("5/TU");
    expect(slotCode("TH", 1)).toBe("1/TH");
  });
});

describe("formatSlots with practice slots", () => {
  it("puts them in parentheses, as ICUMap does", () => {
    expect(formatSlots(["4/M", "5/M", "6/M"], ["5/M", "6/M"])).toBe("4/M,(5/M,6/M)");
    expect(formatSlots(["1/M", "2/M", "3/W"], ["1/M", "3/W"])).toBe("(1/M),2/M,(3/W)");
  });
});
