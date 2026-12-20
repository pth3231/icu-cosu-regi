import { describe, expect, it } from "vitest";
import {
  currentTerm,
  formatPeriod,
  formatSlot,
  formatSlots,
  sortTerms,
  termLabel,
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
});

describe("formatSlot", () => {
  it("writes a slot for people", () => {
    expect(formatSlot("3/M")).toBe("Mon 3");
    expect(formatSlot("5/TU")).toBe("Tue 5");
    expect(formatSlot("*4/W")).toBe("Wed 4 super");
    expect(formatSlot("1/SA")).toBe("Sat 1");
  });

  it("leaves text it does not know as it is", () => {
    expect(formatSlot("weird")).toBe("weird");
  });

  it("joins slots and says so when there are none", () => {
    expect(formatSlots(["3/M", "3/W"])).toBe("Mon 3, Wed 3");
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
