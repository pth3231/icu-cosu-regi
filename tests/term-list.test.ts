import { describe, expect, it } from "vitest";
import {
  addTerm,
  adoptGuestPlans,
  emptyStore,
  parseStore,
  pruneObsolete,
  removeTerm,
  type Store,
  setEnrolled,
  shownTerms,
} from "../src/timetable/store";
import { termAge } from "../src/timetable/terms";

const CATALOG = ["2026S", "2026A", "2026W", "2027S"];
const withTerms = (terms: Store["terms"], plans: Store["plans"] = {}): Store => ({
  ...emptyStore(),
  plans,
  ...(terms ? { terms } : {}),
});
const SIXTY = Array.from({ length: 20 }, (_, i) => 2030 + i).flatMap((y) =>
  ["S", "A", "W"].map((x) => `${y}${x}`),
);
const planned = (name: string, savedAt: string | null = null) => ({
  name,
  courseIds: ["c1"],
  savedAt,
  dirty: true,
});

describe("shownTerms", () => {
  it("lists the catalog terms in order", () => {
    expect(shownTerms(emptyStore(), ["2027S", "2026A"])).toEqual(["2026A", "2027S"]);
  });

  it("adds the added terms and drops the removed ones", () => {
    const s = withTerms({ added: ["2028S"], removed: ["2026S"] });
    expect(shownTerms(s, CATALOG)).toEqual(["2026A", "2026W", "2027S", "2028S"]);
  });

  it("always shows a term that holds a plan, even when removed", () => {
    const s = withTerms({ added: [], removed: ["2026S"] }, { "2026S/1": planned("Mine") });
    expect(shownTerms(s, CATALOG)).toContain("2026S");
  });

  it("ignores a blank plan", () => {
    const blank = { name: "", courseIds: [], savedAt: null, dirty: false };
    const s = withTerms({ added: [], removed: ["2026S"] }, { "2026S/1": blank });
    expect(shownTerms(s, CATALOG)).not.toContain("2026S");
  });

  it("drops terms before the enrolled term and shows every term up to the latest", () => {
    const s = withTerms({ added: [], removed: [], enrolled: "2026A" });
    expect(shownTerms(s, CATALOG)).toEqual(["2026A", "2026W", "2027S"]);
  });

  it("keeps a planned term from before the enrolled term", () => {
    const s = withTerms(
      { added: [], removed: [], enrolled: "2026A" },
      { "2026S/1": planned("Earlier") },
    );
    expect(shownTerms(s, CATALOG)).toEqual(["2026S", "2026A", "2026W", "2027S"]);
  });

  it("does not show a removed term inside the enrolled range", () => {
    const s = withTerms({ added: [], removed: ["2026W"], enrolled: "2026A" });
    expect(shownTerms(s, CATALOG)).toEqual(["2026A", "2027S"]);
  });

  it("falls back to the catalog's latest term when nothing is left", () => {
    const s = withTerms({ added: [], removed: ["2026S", "2026A", "2026W", "2027S"] });
    expect(shownTerms(s, CATALOG)).toEqual(["2027S"]);
  });
});

describe("addTerm", () => {
  it("returns null for a term already shown", () => {
    expect(addTerm(emptyStore(), "2026A", CATALOG)).toBeNull();
  });

  it("adds a new term and takes a removed one back out of removed", () => {
    const s = withTerms({ added: [], removed: ["2026S"] });
    const next = addTerm(s, "2028S", CATALOG);
    expect(next?.terms?.added).toEqual(["2028S"]);
    const back = addTerm(s, "2026S", CATALOG);
    expect(back?.terms?.removed).toEqual([]);
    expect(back && shownTerms(back, CATALOG)).toContain("2026S");
  });

  it("refuses a 61st added term, since readTerms rejects more than 60", () => {
    const s = withTerms({ added: SIXTY, removed: [] });
    expect(addTerm(s, "2050S", CATALOG)).toBeNull();
  });
});

describe("removeTerm", () => {
  it("blanks the plans of the term, keeping savedAt and sent", () => {
    const s = withTerms(
      { added: [], removed: [] },
      {
        "2026A/1": { ...planned("Mine", "2026-01-01T00:00:00Z"), sent: ["c1"], position: 2 },
        "2026S/1": planned("Keep"),
      },
    );
    const next = removeTerm(s, "2026A");
    expect(next.plans["2026A/1"]).toEqual({
      name: "",
      courseIds: [],
      savedAt: "2026-01-01T00:00:00Z",
      dirty: true,
      sent: ["c1"],
    });
    expect(next.plans["2026S/1"]).toEqual(s.plans["2026S/1"]);
  });

  it("moves the term from added to removed", () => {
    const s = withTerms({ added: ["2028S"], removed: [] });
    expect(removeTerm(s, "2028S").terms).toEqual({ added: [], removed: ["2028S"] });
  });

  it("hides the term from the shown list", () => {
    const s = withTerms({ added: [], removed: [] }, { "2026A/1": planned("Mine") });
    expect(shownTerms(removeTerm(s, "2026A"), CATALOG)).not.toContain("2026A");
  });

  it("drops the oldest removed term once there are 60", () => {
    const s = withTerms({ added: [], removed: SIXTY });
    const next = removeTerm(s, "2026A");
    expect(next.terms?.removed).toHaveLength(60);
    expect(next.terms?.removed.at(-1)).toBe("2026A");
    expect(next.terms?.removed).not.toContain(SIXTY[0]);
  });
});

describe("term settings in storage", () => {
  const stored = (terms: unknown) => JSON.stringify({ v: 1, active: null, plans: {}, terms });

  it("keeps valid settings", () => {
    const s = parseStore(stored({ added: ["2028S"], removed: ["2026S"], enrolled: "2026A" }));
    expect(s.terms).toEqual({ added: ["2028S"], removed: ["2026S"], enrolled: "2026A" });
  });

  it("drops settings that are not valid", () => {
    for (const bad of [
      { added: ["2028X"], removed: [] },
      { added: ["2028S", "2028S"], removed: [] },
      { added: [], removed: [], enrolled: "2026W" },
      { added: "2028S", removed: [] },
      { added: [], removed: Array(61).fill("2028S") },
    ]) {
      expect(parseStore(stored(bad)).terms).toBeUndefined();
    }
  });

  it("gives the guest's settings to an account that has none", () => {
    const guest = { ...emptyStore(), terms: { added: ["2028S"], removed: [] } };
    expect(adoptGuestPlans(guest, emptyStore()).account.terms).toEqual(guest.terms);
    const account = { ...emptyStore(), terms: { added: [], removed: ["2026S"] } };
    expect(adoptGuestPlans(guest, account).account.terms).toEqual(account.terms);
  });
});

describe("setEnrolled", () => {
  it("sets an April or September term and clears it with null", () => {
    const s = setEnrolled(emptyStore(), "2026A");
    expect(s.terms?.enrolled).toBe("2026A");
    expect(setEnrolled(s, null).terms?.enrolled).toBeUndefined();
  });

  it("brings back a removed term the student says they enrolled in", () => {
    const s = setEnrolled(removeTerm(emptyStore(), "2026A"), "2026A");
    expect(shownTerms(s, CATALOG)).toContain("2026A");
  });

  it("refuses a December term", () => {
    expect(setEnrolled(emptyStore(), "2026W").terms).toBeUndefined();
  });
});

describe("schedules older than seven academic years", () => {
  const today = "2026-12-22"; // academic year 2026
  const plan = { name: "", courseIds: ["1"], savedAt: null, dirty: true };

  it("keeps seven academic years and calls older ones obsolete", () => {
    expect(termAge("2020S", today)).toBe("kept");
    expect(termAge("2019W", today)).toBe("obsolete");
    expect(termAge("2033W", today)).toBe("kept");
    expect(termAge("2034S", today)).toBe("future");
  });

  it("counts from April, when the academic year starts", () => {
    expect(termAge("2020S", "2027-03-31")).toBe("kept");
    expect(termAge("2020S", "2027-04-01")).toBe("obsolete");
  });

  it("drops the plans, list entries and selection of obsolete terms", () => {
    const s: Store = {
      v: 1,
      active: { term: "2019A", slot: 1 },
      plans: { "2019A/1": plan, "2026A/1": plan },
      terms: { added: ["2019S", "2027S"], removed: ["2018W"], enrolled: "2019A" },
    };
    const r = pruneObsolete(s, today);
    expect(Object.keys(r.store.plans)).toEqual(["2026A/1"]);
    expect(r.store.terms).toEqual({ added: ["2027S"], removed: [], enrolled: "2019A" });
    expect(r.store.active).toBeNull();
    expect(r.dropped).toEqual(["2019A"]);
  });

  it("changes nothing when nothing is obsolete", () => {
    const s: Store = { ...emptyStore(), plans: { "2026A/1": plan } };
    expect(pruneObsolete(s, today)).toEqual({ store: s, dropped: [] });
  });
});
