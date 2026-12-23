import { describe, expect, it } from "vitest";
import type { Course } from "../src/timetable/catalog";
import { changesIn, dismiss, parseSeen, type Seen, updateSeen } from "../src/timetable/seen";

const T = "2026A";
const course = (id: string, over: Partial<Course> = {}): Course => ({
  id,
  code: `GEX${id}`,
  section: "",
  title: `Course ${id}`,
  titleJa: "",
  lang: "E",
  credits: 3,
  creditsCounted: true,
  creditsText: "3",
  instructors: ["SAMPLE, Aiko", "SAMPLE, Ken"],
  slots: ["3/M", "3/W"],
  room: "H-101",
  mode: "Face to Face",
  note: "",
  ...over,
});
const none = parseSeen(null);
const a = course("101");
const b = course("102", { slots: ["5/TU"] });
/** What is kept after looking at the plan while the catalog held exactly these courses. */
const look = (planned: Course[], seen: Seen = none, term = T) =>
  updateSeen(
    seen,
    term,
    planned.map((c) => c.id),
    planned,
  );
/** A later visit: the page is opened again, with what the browser stored. */
const visit = (seen: Seen, planned: string[], catalog: Course[]) => {
  const next = updateSeen(parseSeen(JSON.stringify(seen)), T, planned, catalog);
  return { seen: next, changes: changesIn(next, T, catalog) };
};
const removed = (c: Course) => ({
  id: c.id,
  code: c.code,
  title: c.title,
  removed: true,
  fields: [],
});

describe("a course seen for the first time", () => {
  it("is stored silently, with course data only", () => {
    const seen = look([a]);
    expect(seen).toEqual({
      v: 1,
      courses: {
        "2026A/101": {
          snap: {
            code: "GEX101",
            title: "Course 101",
            slots: ["3/M", "3/W"],
            practice: [],
            room: "H-101",
            instructors: ["SAMPLE, Aiko", "SAMPLE, Ken"],
            credits: "3",
          },
        },
      },
    });
    expect(changesIn(seen, T, [a])).toEqual([]);
  });

  it("is silent next to a course that changed", () => {
    const { changes } = visit(look([a]), ["101", "102"], [{ ...a, room: "H-202" }, b]);
    expect(changes.map((c) => c.id)).toEqual(["101"]);
  });
});

describe("changes that count", () => {
  it.each([
    ["time", { slots: ["4/TU", "4/TH"] }, "3/M,3/W", "4/TU,4/TH"],
    ["room", { room: "H-202" }, "H-101", "H-202"],
    ["instructors", { instructors: ["SAMPLE, Yui"] }, "SAMPLE, Aiko, SAMPLE, Ken", "SAMPLE, Yui"],
    ["credits", { creditsText: "2", credits: 2 }, "3", "2"],
  ])("%s: gives the old and the new value", (field, over, before, after) => {
    expect(visit(look([a]), ["101"], [{ ...a, ...over }]).changes).toEqual([
      {
        id: "101",
        code: "GEX101",
        title: "Course 101",
        removed: false,
        fields: [{ field, before, after }],
      },
    ]);
  });

  it("lists every field that changed", () => {
    const now = { ...a, slots: ["4/TU"], room: "H-202", instructors: [], creditsText: "2" };
    const fields = visit(look([a]), ["101"], [now]).changes[0]?.fields.map((f) => f.field);
    expect(fields?.sort()).toEqual(["credits", "instructors", "room", "time"]);
  });

  it("a new title or mode alone is silent", () => {
    const now = { ...a, title: "New title", titleJa: "新しい", mode: "Online", note: "Changed" };
    expect(visit(look([a]), ["101"], [now]).changes).toEqual([]);
  });

  it("the same slots and instructors in another order are silent", () => {
    const now = { ...a, slots: [...a.slots].reverse(), instructors: [...a.instructors].reverse() };
    expect(visit(look([a]), ["101"], [now]).changes).toEqual([]);
  });

  it("keeps the first old value until the change is dismissed", () => {
    const { seen } = visit(look([a]), ["101"], [{ ...a, room: "H-202" }]);
    const { changes } = visit(seen, ["101"], [{ ...a, room: "H-303" }]);
    expect(changes[0]?.fields).toEqual([{ field: "room", before: "H-101", after: "H-303" }]);
  });

  it("stays inside the open term", () => {
    const both = look([a], look([a]), "2026W");
    const moved = [{ ...a, room: "H-202" }];
    const { seen, changes } = visit(both, ["101"], moved);
    expect(changes).toHaveLength(1);
    expect(seen.courses["2026W/101"]).toEqual(both.courses["2026W/101"]);
    // Dismissing one term leaves the other's change in place.
    const after = dismiss(seen, T, moved);
    expect(changesIn(after, T, moved)).toEqual([]);
    expect(changesIn(after, "2026W", moved)).toHaveLength(1);
  });
});

describe("a course no longer offered", () => {
  it("is named from its snapshot", () => {
    expect(visit(look([a, b]), ["101", "102"], [b]).changes).toEqual([removed(a)]);
  });

  it("is given by its number when it was never seen", () => {
    const { seen, changes } = visit(none, ["101"], [b]);
    expect(seen.courses["2026A/101"]).toEqual({ snap: null, gone: "new" });
    expect(changes).toEqual([{ id: "101", code: "", title: "", removed: true, fields: [] }]);
  });

  it("is still named after the page took it out of the plans", () => {
    const first = visit(look([a, b]), ["101", "102"], [b]);
    expect(visit(first.seen, ["102"], [b]).changes).toEqual([removed(a)]);
  });

  it("raises nothing once it is back unchanged, and its next change is told", () => {
    for (const before of [look([a]), none]) {
      const gone = visit(before, ["101"], [b]);
      expect(gone.changes).toHaveLength(1);
      const back = visit(gone.seen, ["101"], [a, b]);
      expect(back.changes).toEqual([]);
      const moved = visit(back.seen, ["101"], [{ ...a, room: "H-202" }, b]);
      expect(moved.changes[0]?.fields).toEqual([
        { field: "room", before: "H-101", after: "H-202" },
      ]);
    }
  });

  it("is not called gone once it is back, also after the page took it out of the plans", () => {
    const { seen } = visit(look([a, b]), ["101", "102"], [b]);
    const back = visit(seen, ["102"], [a, b]);
    expect(back.changes).toEqual([]);
    expect(Object.keys(back.seen.courses)).toEqual(["2026A/102"]);
  });
});

describe("a course the student removed", () => {
  it("raises nothing when it changes or is no longer offered", () => {
    const seen = look([a, b]);
    for (const catalog of [[{ ...a, room: "H-202" }, b], [b]]) {
      const next = visit(seen, ["102"], catalog);
      expect(next.changes).toEqual([]);
      expect(Object.keys(next.seen.courses)).toEqual(["2026A/102"]);
    }
  });
});

describe("dismiss", () => {
  it("lasts over a reload, until the next change", () => {
    const moved = [{ ...a, room: "H-202" }];
    const { seen } = visit(look([a]), ["101"], moved);
    const later = visit(dismiss(seen, T, moved), ["101"], moved);
    expect(later.changes).toEqual([]);
    const next = visit(later.seen, ["101"], [{ ...a, room: "H-303" }]);
    expect(next.changes[0]?.fields).toEqual([{ field: "room", before: "H-202", after: "H-303" }]);
  });

  it("holds for a removed course while an account copy still lists it", () => {
    for (const before of [look([a, b]), look([b])]) {
      const { seen } = visit(before, ["101", "102"], [b]);
      const after = dismiss(seen, T, [b]);
      expect(after.courses["2026A/101"]?.gone).toBe("seen");
      const again = visit(after, ["101", "102"], [b]);
      expect(again.changes).toEqual([]);
      expect(visit(again.seen, ["101", "102"], [b]).changes).toEqual([]);
    }
  });

  it("forgets a removed course once no plan lists it", () => {
    const { seen } = visit(look([a, b]), ["101", "102"], [b]);
    const later = visit(dismiss(seen, T, [b]), ["102"], [b]);
    expect(Object.keys(later.seen.courses)).toEqual(["2026A/102"]);
  });
});

describe("parseSeen", () => {
  it("reads back what was stored", () => {
    const { seen } = visit(look([a]), ["101", "999"], [a]);
    expect(parseSeen(JSON.stringify(seen))).toEqual(seen);
  });

  it.each([
    ["nothing", null],
    ["broken text", "{"],
    ["null", "null"],
    ["another version", '{"v":2,"courses":{}}'],
    ["no courses", '{"v":1}'],
    ["a list of courses", '{"v":1,"courses":[]}'],
    ["a snapshot that is not one", '{"v":1,"courses":{"2026A/101":{"snap":{"code":1}}}}'],
  ])("gives an empty one for %s", (_, text) => {
    expect(parseSeen(text)).toEqual({ v: 1, courses: {} });
  });
});
