import { describe, expect, it } from "vitest";
import { calendarFile, classDates, TERM_DATES, type TermDates } from "../src/timetable/calendar";
import type { Course } from "../src/timetable/catalog";
import { DAYS, OFFICIAL, type Times } from "../src/timetable/schedule";

const NOW = new Date("2026-04-01T03:04:05.678Z");

const course = (slots: string[], over: Partial<Course> = {}): Course => ({
  id: "30101",
  code: "GEX001",
  section: "",
  title: "Sample Course",
  titleJa: "",
  lang: "E",
  credits: 3,
  creditsCounted: true,
  creditsText: "3",
  instructors: ["SAMPLE, Aiko"],
  slots,
  room: "H-101",
  mode: "Face to Face",
  note: "",
  ...over,
});

const datesOf = (term: string) => TERM_DATES[term] as TermDates;
const file = (plan: Course[], term = "2026S", times: Times = OFFICIAL, now = NOW) => {
  const made = calendarFile(plan, term, times, now);
  if (!made) throw new Error(`no dates for ${term}`);
  return made;
};
/** The file's lines with the folds undone. */
const linesOf = (text: string) => text.replaceAll("\r\n ", "").split("\r\n");
/** The lines of each event. */
const eventsOf = (text: string) =>
  linesOf(text)
    .join("\n")
    .split("BEGIN:VEVENT\n")
    .slice(1)
    .map((e) => (e.split("\nEND:VEVENT")[0] ?? "").split("\n"));
/** The value of a property that an event has once, such as SUMMARY. */
const textOf = (event: string[] | undefined, name: string) => {
  const found = (event ?? []).filter((l) => l.startsWith(`${name}:`));
  expect(found).toHaveLength(1);
  return found[0]?.slice(name.length + 1);
};

/** Every date from one to the other, both included. */
const span = (from: string, to: string) => {
  const all: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000)
    all.push(new Date(t).toISOString().slice(0, 10));
  return all;
};

describe("TERM_DATES", () => {
  // The official calendar, as in the spec.
  it.each<[string, string, string, string[]]>([
    ["2026S", "2026-04-11", "2026-06-17", ["2026-05-02", ...span("2026-05-04", "2026-05-06")]],
    ["2026A", "2026-09-05", "2026-11-10", span("2026-10-10", "2026-10-13")],
    [
      "2026W",
      "2026-12-04",
      "2027-02-22",
      [...span("2026-12-23", "2027-01-05"), "2027-01-11", "2027-02-05", "2027-02-06"],
    ],
    ["2027S", "2027-04-10", "2027-06-16", ["2027-05-01", ...span("2027-05-03", "2027-05-05")]],
    ["2027A", "2027-09-04", "2027-11-10", [...span("2027-10-09", "2027-10-12"), "2027-11-03"]],
    [
      "2027W",
      "2027-12-03",
      "2028-02-21",
      [...span("2027-12-23", "2028-01-05"), "2028-01-10", "2028-02-04", "2028-02-05"],
    ],
  ])("%s matches the official calendar", (term, first, last, noClass) => {
    expect(TERM_DATES[term]).toEqual({ first, last, noClass });
  });

  it("has real dates, in order, once each", () => {
    for (const [term, { first, last, noClass }] of Object.entries(TERM_DATES)) {
      const all = [first, ...noClass, last];
      expect(term).toMatch(/^\d{4}[SAW]$/);
      expect(all.map((d) => new Date(d).toISOString().slice(0, 10))).toEqual(all);
      expect([...new Set(all)].sort()).toEqual(all);
    }
  });
});

describe("classDates", () => {
  it("skips May 2 for a Saturday class in 2026S", () => {
    expect(classDates("SA", datesOf("2026S"))).toEqual({
      held: [
        "2026-04-11",
        "2026-04-18",
        "2026-04-25",
        "2026-05-09",
        "2026-05-16",
        "2026-05-23",
        "2026-05-30",
        "2026-06-06",
        "2026-06-13",
      ],
      skipped: ["2026-05-02"],
    });
  });

  it("skips the break and January 11 for a Monday class in 2026W, up to the last day", () => {
    expect(classDates("M", datesOf("2026W"))).toEqual({
      held: [
        "2026-12-07",
        "2026-12-14",
        "2026-12-21",
        "2027-01-18",
        "2027-01-25",
        "2027-02-01",
        "2027-02-08",
        "2027-02-15",
        "2027-02-22",
      ],
      skipped: ["2026-12-28", "2027-01-04", "2027-01-11"],
    });
  });

  it("holds class on April 29, a national holiday with classes", () => {
    const { held, skipped } = classDates("W", datesOf("2026S"));
    expect(held).toContain("2026-04-29");
    expect(skipped).toEqual(["2026-05-06"]);
  });

  it("puts every class day of a term on exactly one weekday, and never on a Sunday", () => {
    const dates = datesOf("2026A");
    const all = DAYS.flatMap((d) => {
      const { held, skipped } = classDates(d, dates);
      return [...held, ...skipped];
    });
    const expected = span(dates.first, dates.last).filter((d) => new Date(d).getUTCDay() !== 0);
    expect(all.sort()).toEqual(expected);
  });
});

describe("calendarFile", () => {
  it("gives null for a term without dates", () => {
    expect(calendarFile([course(["1/M"])], "2031S", OFFICIAL, NOW)).toBeNull();
  });

  it("is one calendar with a fixed Japan time zone", () => {
    const lines = linesOf(file([course(["1/M"])]).text);
    expect(lines[0]).toBe("BEGIN:VCALENDAR");
    expect(lines.slice(-2)).toEqual(["END:VCALENDAR", ""]); // the last line ends too
    expect(lines).toContain("VERSION:2.0");
    expect(lines.filter((l) => l.startsWith("PRODID:"))).toHaveLength(1);
    expect(lines.filter((l) => l === "BEGIN:VTIMEZONE")).toHaveLength(1);
    expect(lines).toContain("TZID:Asia/Tokyo");
    expect(lines).toContain("TZOFFSETFROM:+0900");
    expect(lines).toContain("TZOFFSETTO:+0900");
    expect(lines).not.toContain("BEGIN:DAYLIGHT");
  });

  it("repeats a Saturday class weekly through 2026S without May 2", () => {
    const { text, left } = file([course(["1/SA"])]);
    const events = eventsOf(text);
    expect(left).toEqual([]);
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual(
      expect.arrayContaining([
        "DTSTART;TZID=Asia/Tokyo:20260411T084500",
        "DTEND;TZID=Asia/Tokyo:20260411T100000",
        "RRULE:FREQ=WEEKLY;UNTIL=20260617T145959Z",
        "DTSTAMP:20260401T030405Z",
      ]),
    );
    expect(events[0]?.filter((l) => l.startsWith("EXDATE"))).toEqual([
      "EXDATE;TZID=Asia/Tokyo:20260502T084500",
    ]);
  });

  it("starts on the first class day of the weekday and leaves out each day of the break", () => {
    const [event] = eventsOf(file([course(["1/M"])], "2026W").text);
    expect(event).toContain("DTSTART;TZID=Asia/Tokyo:20261207T084500");
    expect(event).toContain("RRULE:FREQ=WEEKLY;UNTIL=20270222T145959Z");
    expect(event?.filter((l) => l.startsWith("EXDATE"))).toEqual([
      "EXDATE;TZID=Asia/Tokyo:20261228T084500",
      "EXDATE;TZID=Asia/Tokyo:20270104T084500",
      "EXDATE;TZID=Asia/Tokyo:20270111T084500",
    ]);
  });

  it("makes one event per slot, on the times it is given, normal and super apart", () => {
    const times: Times = {
      normal: { ...OFFICIAL.normal, 4: [850, 920] },
      super: { ...OFFICIAL.super, 4: [810, 920] },
    };
    const events = eventsOf(file([course(["4/TU", "*4/W"])], "2026S", times).text);
    expect(events).toHaveLength(2);
    expect(events[0]).toContain("DTSTART;TZID=Asia/Tokyo:20260414T141000");
    expect(events[0]).toContain("DTEND;TZID=Asia/Tokyo:20260414T152000");
    expect(events[1]).toContain("DTSTART;TZID=Asia/Tokyo:20260415T133000");
    expect(events[1]).toContain("DTEND;TZID=Asia/Tokyo:20260415T152000");
  });

  it("gives each slot its own UID, the same in every download", () => {
    const plan = [course(["4/M", "*4/W"]), course(["1/SA"], { id: "30102", code: "GEX002" })];
    const uids = (now: Date) =>
      eventsOf(file(plan, "2026S", OFFICIAL, now).text).map((e) => textOf(e, "UID"));
    expect(uids(NOW)).toEqual([
      "2026S-30101-M-4@icu-cosu-regi",
      "2026S-30101-W-4s@icu-cosu-regi",
      "2026S-30102-SA-1@icu-cosu-regi",
    ]);
    expect(uids(new Date("2026-05-01T00:00:00Z"))).toEqual(uids(NOW));
  });

  it("names the course, the section and practice, the room and the instructors", () => {
    const events = eventsOf(
      file([
        course(["1/M", "2/M"], {
          section: "B",
          practice: ["2/M"],
          instructors: ["SAMPLE, Aiko", "EXAMPLE, Ken"],
        }),
        course(["3/M"], { id: "30102", code: "GEX002" }),
      ]).text,
    );
    expect(events.map((e) => textOf(e, "SUMMARY"))).toEqual([
      "GEX001 B Sample Course",
      "GEX001 B Sample Course (practice)",
      "GEX002 Sample Course",
    ]);
    expect(textOf(events[0], "LOCATION")).toBe("H-101");
    expect(textOf(events[0], "DESCRIPTION")).toContain("SAMPLE\\, Aiko");
    expect(textOf(events[0], "DESCRIPTION")).toContain("EXAMPLE\\, Ken");
  });

  it("escapes text and drops control characters, so a title cannot add a line", () => {
    const [event] = eventsOf(
      file([
        course(["1/M"], {
          title: "情報\\科学; 入門, I\r\nEND:VEVENT\nX\u0000\u0007\u001b\u007f\u0085Y\tZ",
          room: "H-101,H-102",
        }),
      ]).text,
    );
    expect(textOf(event, "SUMMARY")).toMatch(
      /^GEX001 情報\\\\科学\\; 入門\\, I\\nEND:VEVENT\\nXY\t?Z$/,
    );
    expect(textOf(event, "LOCATION")).toBe("H-101\\,H-102");
  });

  it("ends lines with CRLF and folds them at 75 bytes without splitting a character", () => {
    // 1, 3 and 4 byte characters; the shift moves every kind across the fold.
    for (let shift = 0; shift < 4; shift++) {
      const title = `${"a".repeat(shift)}${"日本語の科目名".repeat(12)}${"𠮷野家".repeat(12)}`;
      const { text } = file([course(["1/M"], { title })]);
      expect(text.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
      for (const line of text.split("\r\n")) {
        const bytes = new TextEncoder().encode(line);
        expect(bytes.length).toBeLessThanOrEqual(75);
        expect(new TextDecoder().decode(bytes)).toBe(line); // half a character would not survive
      }
      expect(textOf(eventsOf(text)[0], "SUMMARY")).toBe(`GEX001 ${title}`);
    }
  });

  it("leaves out and names recess courses and courses without a time", () => {
    const recess = course(["1/M"], { id: "30102", code: "GEX002", note: "SPRING RECESS" });
    const after = course(["2/M"], {
      id: "30103",
      code: "GEX003",
      note: "SUMMER RECESS and After Teaching Practice",
    });
    const noTime = course([], { id: "30104", code: "GEX004" });
    const { text, left } = file([recess, course(["3/M"]), after, noTime]);
    expect(eventsOf(text).map((e) => textOf(e, "UID"))).toEqual(["2026S-30101-M-3@icu-cosu-regi"]);
    expect(left).toEqual([
      { course: recess, why: "recess" },
      { course: after, why: "recess" },
      { course: noTime, why: "no_time" },
    ]);
  });
});
