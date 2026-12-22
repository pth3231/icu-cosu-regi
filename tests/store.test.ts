import { describe, expect, it } from "vitest";
import {
  type Draft,
  displayName,
  edit,
  emptyStore,
  getPlan,
  keepMine,
  markSaved,
  markSent,
  parseStore,
  pending,
  planKey,
  reconcile,
  type ServerPlan,
  setActive,
  useServer,
} from "../src/timetable/store";

const T = "2026A";
const server = (slot: number, over: Partial<ServerPlan> = {}): ServerPlan => ({
  term: T,
  slot,
  name: "",
  updatedAt: "2026-12-10T00:00:00.000Z",
  courseIds: ["1"],
  ...over,
});
const withDraft = (slot: number, d: Partial<Draft>) => ({
  ...emptyStore(),
  plans: { [planKey(T, slot)]: { name: "", courseIds: [], savedAt: null, dirty: false, ...d } },
});

describe("the draft store", () => {
  it("starts empty, and an unknown plan is an empty clean draft", () => {
    expect(getPlan(emptyStore(), T, 2)).toEqual({
      name: "",
      courseIds: [],
      savedAt: null,
      dirty: false,
    });
  });

  it("marks a plan dirty when it changes, without touching the others", () => {
    const s = edit(emptyStore(), T, 1, { courseIds: ["1", "2"] });
    expect(getPlan(s, T, 1)).toMatchObject({ courseIds: ["1", "2"], dirty: true });
    expect(getPlan(s, T, 2).dirty).toBe(false);
    expect(pending(s)).toEqual([{ term: T, slot: 1 }]);
  });

  it("names a plan, and shows Plan N when it has no name", () => {
    const s = edit(emptyStore(), T, 2, { name: "Light term" });
    expect(displayName(2, getPlan(s, T, 2).name)).toBe("Light term");
    expect(displayName(3, "")).toBe("Plan 3");
  });

  it("round-trips through text and survives garbage", () => {
    const s = edit(emptyStore(), T, 1, { courseIds: ["1"], name: "A" });
    expect(parseStore(JSON.stringify(s))).toEqual(s);
    expect(parseStore(null)).toEqual(emptyStore());
    expect(parseStore("{not json")).toEqual(emptyStore());
    expect(parseStore('{"v":2,"plans":{}}')).toEqual(emptyStore());
  });

  it("drops entries that do not have the right shape", () => {
    const bad = {
      v: 1,
      active: { term: "nope", slot: 9 },
      plans: {
        "2026A/1": { name: "ok", courseIds: ["1"], savedAt: null, dirty: true },
        "2026A/4": { name: "", courseIds: [], savedAt: null, dirty: false },
        "2026A/2": { name: "x".repeat(40), courseIds: [], savedAt: null, dirty: false },
        "2026A/3": { name: "", courseIds: [5], savedAt: null, dirty: false },
        "bad/1": { name: "", courseIds: [], savedAt: null, dirty: false },
      },
    };
    const s = parseStore(JSON.stringify(bad));
    expect(Object.keys(s.plans)).toEqual(["2026A/1"]);
    expect(s.active).toBeNull();
  });

  it("clears a plan back to nothing", () => {
    let s = edit(emptyStore(), T, 1, { courseIds: ["1"], name: "A" });
    s = edit(s, T, 1, { courseIds: [], name: "" });
    expect(getPlan(s, T, 1)).toMatchObject({ courseIds: [], name: "", dirty: true });
  });
});

describe("markSaved", () => {
  it("makes the plan clean when nothing changed while the save was in flight", () => {
    const s = edit(emptyStore(), T, 1, { courseIds: ["1"] });
    const sent = getPlan(s, T, 1);
    const done = markSaved(s, T, 1, server(1, { updatedAt: "2026-12-11T00:00:00.000Z" }), sent);
    expect(getPlan(done, T, 1)).toMatchObject({
      dirty: false,
      savedAt: "2026-12-11T00:00:00.000Z",
    });
  });

  it("keeps it dirty when the student changed it during the save", () => {
    let s = edit(emptyStore(), T, 1, { courseIds: ["1"] });
    const sent = getPlan(s, T, 1);
    s = edit(s, T, 1, { courseIds: ["1", "2"] });
    const done = markSaved(s, T, 1, server(1), sent);
    expect(getPlan(done, T, 1)).toMatchObject({ dirty: true, courseIds: ["1", "2"] });
    expect(getPlan(done, T, 1).savedAt).toBe("2026-12-10T00:00:00.000Z");
  });
});

describe("reconcile after sign-in or a page visit", () => {
  it("uploads a guest draft where the account has nothing", () => {
    const s = edit(emptyStore(), T, 1, { courseIds: ["7"] });
    const r = reconcile(s, []);
    expect(r.upload).toEqual([{ term: T, slot: 1 }]);
    expect(r.conflicts).toEqual([]);
    expect(getPlan(r.store, T, 1).courseIds).toEqual(["7"]);
  });

  it("takes the saved plan where this device has nothing", () => {
    const r = reconcile(emptyStore(), [server(2, { name: "Saved", courseIds: ["3", "4"] })]);
    expect(getPlan(r.store, T, 2)).toEqual({
      name: "Saved",
      courseIds: ["3", "4"],
      savedAt: "2026-12-10T00:00:00.000Z",
      dirty: false,
    });
    expect(r.upload).toEqual([]);
    expect(r.conflicts).toEqual([]);
  });

  it("asks the student when a never-synced guest draft meets a saved plan that differs", () => {
    const s = edit(emptyStore(), T, 1, { courseIds: ["7"] });
    const r = reconcile(s, [server(1, { courseIds: ["1"] })]);
    expect(r.conflicts).toEqual([{ term: T, slot: 1, server: server(1, { courseIds: ["1"] }) }]);
    expect(r.upload).toEqual([]);
    expect(getPlan(r.store, T, 1).courseIds).toEqual(["7"]);
  });

  it("does not ask when the draft and the saved plan are the same", () => {
    const s = edit(emptyStore(), T, 1, { courseIds: ["1"] });
    const r = reconcile(s, [server(1)]);
    expect(r.conflicts).toEqual([]);
    expect(r.upload).toEqual([]);
    expect(getPlan(r.store, T, 1)).toMatchObject({
      dirty: false,
      savedAt: "2026-12-10T00:00:00.000Z",
    });
  });

  it("sends a dirty copy first when the server has not changed since the last sync", () => {
    const s = withDraft(1, {
      courseIds: ["1", "2"],
      savedAt: "2026-12-10T00:00:00.000Z",
      dirty: true,
    });
    const r = reconcile(s, [server(1)]);
    expect(r.upload).toEqual([{ term: T, slot: 1 }]);
    expect(r.conflicts).toEqual([]);
  });

  it("asks the student when the server copy is newer than a dirty local copy", () => {
    const s = withDraft(1, {
      courseIds: ["1", "2"],
      savedAt: "2026-12-05T00:00:00.000Z",
      dirty: true,
    });
    const r = reconcile(s, [server(1, { courseIds: ["9"] })]);
    expect(r.conflicts).toHaveLength(1);
    expect(r.upload).toEqual([]);
  });

  it("takes a newer server copy over a clean local copy", () => {
    const s = withDraft(1, { courseIds: ["1"], savedAt: "2026-12-05T00:00:00.000Z", dirty: false });
    const r = reconcile(s, [server(1, { courseIds: ["9"] })]);
    expect(getPlan(r.store, T, 1)).toMatchObject({ courseIds: ["9"], dirty: false });
  });

  it("keeps a clean local copy that is as new as the server", () => {
    const s = withDraft(1, { courseIds: ["1"], savedAt: "2026-12-10T00:00:00.000Z", dirty: false });
    const r = reconcile(s, [server(1)]);
    expect(r.conflicts).toEqual([]);
    expect(r.upload).toEqual([]);
  });

  it("ignores a dirty empty plan that the account does not have", () => {
    const s = edit(emptyStore(), T, 3, { courseIds: [] });
    const r = reconcile(s, []);
    expect(r.upload).toEqual([]);
    expect(getPlan(r.store, T, 3).dirty).toBe(false);
  });
});

describe("the student's choice", () => {
  const conflictStore = () =>
    reconcile(edit(emptyStore(), T, 1, { courseIds: ["7"] }), [server(1)]);

  it("keep mine makes the local copy win and queues it for upload", () => {
    const { store, conflicts } = conflictStore();
    const s = keepMine(store, conflicts[0]?.server as ServerPlan);
    expect(getPlan(s, T, 1)).toMatchObject({
      courseIds: ["7"],
      dirty: true,
      savedAt: "2026-12-10T00:00:00.000Z",
    });
  });

  it("use saved replaces the local copy and clears the dirty flag", () => {
    const { store, conflicts } = conflictStore();
    const s = useServer(store, conflicts[0]?.server as ServerPlan);
    expect(getPlan(s, T, 1)).toMatchObject({ courseIds: ["1"], dirty: false });
  });
});

describe("the active plan", () => {
  it("remembers the term and slot without making anything dirty", () => {
    const s = setActive(emptyStore(), "2026W", 3);
    expect(s.active).toEqual({ term: "2026W", slot: 3 });
    expect(pending(s)).toEqual([]);
  });
});

describe("a sent but unanswered save", () => {
  const server = (courseIds: string[]): ServerPlan => ({
    term: "2026A",
    slot: 1,
    name: "",
    updatedAt: "2026-04-02T00:00:00.000Z",
    courseIds,
  });

  it("is recognised as our own write, so it is uploaded over and not a conflict", () => {
    let s = edit(emptyStore(), "2026A", 1, { courseIds: ["1"] });
    s = markSent(s, "2026A", 1);
    s = edit(s, "2026A", 1, { courseIds: ["1", "2"] });
    const r = reconcile(parseStore(JSON.stringify(s)), [server(["1"])]);
    expect(r.conflicts).toEqual([]);
    expect(r.upload).toEqual([{ term: "2026A", slot: 1 }]);
  });

  it("still asks when the account holds something else", () => {
    const s = markSent(edit(emptyStore(), "2026A", 1, { courseIds: ["1"] }), "2026A", 1);
    const r = reconcile(edit(s, "2026A", 1, { courseIds: ["2"] }), [server(["9"])]);
    expect(r.conflicts).toHaveLength(1);
  });
});
