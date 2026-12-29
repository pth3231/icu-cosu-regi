import { describe, expect, it } from "vitest";
import {
  addPlan,
  adoptGuestPlans,
  cleanName,
  type Draft,
  displayName,
  edit,
  emptyStore,
  getPlan,
  keepMine,
  markSaved,
  markSent,
  movePlan,
  parseStore,
  pending,
  planKey,
  reconcile,
  removePlan,
  type ServerPlan,
  type Store,
  setActive,
  setEnrolled,
  slotsOf,
  unsavedOnly,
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
        "2026X/1": { name: "", courseIds: [], savedAt: null, dirty: false },
        "2026S/1": { name: "", courseIds: Array(21).fill("1"), savedAt: null, dirty: false },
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

  it("keeps a plan deleted after an unanswered save deleted, and uploads the deletion", () => {
    const s = markSent(edit(emptyStore(), "2026A", 1, { courseIds: ["1"] }), "2026A", 1);
    const r = reconcile(edit(s, "2026A", 1, { courseIds: [], name: "" }), [server(["1"])]);
    expect(r.store.plans[planKey("2026A", 1)]?.courseIds).toEqual([]);
    expect(r.upload).toEqual([{ term: "2026A", slot: 1 }]);
  });
});

describe("moving the guest copy into the account copy on sign-in", () => {
  const draft = (over: Partial<Draft>): Draft => ({
    name: "",
    courseIds: ["1"],
    savedAt: null,
    dirty: true,
    ...over,
  });
  const withPlans = (plans: Record<string, Draft>) => ({ ...emptyStore(), plans });

  it("moves an unsaved guest plan into an account that has no plan in that slot", () => {
    const guest = withPlans({ "2026A/1": draft({}) });
    const r = adoptGuestPlans(guest, emptyStore());
    expect(r.account.plans["2026A/1"]).toEqual(draft({}));
    expect(r.guest.plans).toEqual({});
  });

  it("drops a guest plan that was saved in a signed-in visit, since the server has it", () => {
    const guest = withPlans({
      "2026A/1": draft({ savedAt: "2026-04-02T00:00:00.000Z", dirty: false }),
    });
    const r = adoptGuestPlans(guest, emptyStore());
    expect(r.account.plans).toEqual({});
    expect(r.guest.plans).toEqual({});
  });

  it("replaces a clean account draft with the guest draft, so reconcile asks against the server", () => {
    const guest = withPlans({ "2026A/1": draft({ courseIds: ["2"] }) });
    const account = withPlans({
      "2026A/1": draft({ courseIds: ["9"], savedAt: "2026-04-02T00:00:00.000Z", dirty: false }),
    });
    const r = adoptGuestPlans(guest, account);
    expect(r.account.plans["2026A/1"]).toEqual(
      draft({ courseIds: ["2"], savedAt: null, dirty: true }),
    );
    expect(r.guest.plans).toEqual({});
  });

  it("keeps both copies when the account draft is dirty and not yet saved", () => {
    const guest = withPlans({ "2026A/1": draft({ courseIds: ["2"] }) });
    const account = withPlans({ "2026A/1": draft({ courseIds: ["9"] }) });
    const r = adoptGuestPlans(guest, account);
    expect(r.account.plans["2026A/1"]?.courseIds).toEqual(["9"]);
    expect(r.guest.plans["2026A/1"]?.courseIds).toEqual(["2"]);
  });

  it("keeps a blank guest plan in the guest copy", () => {
    const guest = withPlans({ "2026A/2": draft({ courseIds: [] }) });
    const r = adoptGuestPlans(guest, emptyStore());
    expect(r.account.plans).toEqual({});
    expect(r.guest.plans["2026A/2"]).toEqual(draft({ courseIds: [] }));
  });

  it("leaves the account's own plans as they are", () => {
    const account = withPlans({
      "2026A/3": draft({ savedAt: "2026-04-02T00:00:00.000Z", dirty: false }),
    });
    const r = adoptGuestPlans(emptyStore(), account);
    expect(r.account).toEqual(account);
    expect(r.guest.plans).toEqual({});
  });
});

describe("the server's time after our own accepted save", () => {
  it("takes the server's time when the server holds what we sent, so the next save is not stale", () => {
    let s = edit(emptyStore(), "2026A", 1, { courseIds: ["1"] });
    s = markSent(s, "2026A", 1);
    s = edit(s, "2026A", 1, { courseIds: ["1", "2"] });
    const sp: ServerPlan = {
      term: "2026A",
      slot: 1,
      name: "",
      updatedAt: "2026-04-02T00:00:00.000Z",
      courseIds: ["1"],
    };
    const r = reconcile(parseStore(JSON.stringify(s)), [sp]);
    expect(r.upload).toEqual([{ term: "2026A", slot: 1 }]);
    expect(getPlan(r.store, "2026A", 1).savedAt).toBe("2026-04-02T00:00:00.000Z");
  });
});

describe("plan names", () => {
  it("replaces control characters with a space, trims, and cuts to the limit", () => {
    expect(cleanName("Light\tterm\nnow")).toBe("Light term now");
    expect(cleanName("  Main  ")).toBe("Main");
    expect(cleanName("a\u007fb")).toBe("a b");
    expect(cleanName("x".repeat(30))).toBe("x".repeat(24));
    expect(cleanName("\u0001")).toBe("");
  });

  it("is cleaned when the student edits it", () => {
    const s = edit(emptyStore(), "2026A", 1, { name: "A\u0007B" });
    expect(getPlan(s, "2026A", 1).name).toBe("A B");
  });

  it("is cleaned when stored text is read, and the plan is kept", () => {
    const raw = JSON.stringify({
      v: 1,
      active: null,
      plans: {
        "2026A/1": { name: "Bad\u0000name", courseIds: ["1"], savedAt: null, dirty: true },
      },
    });
    expect(getPlan(parseStore(raw), "2026A", 1)).toMatchObject({
      name: "Bad name",
      courseIds: ["1"],
    });
  });
});

describe("the base a save is built on matches what the account holds", () => {
  const at = "2026-04-02T00:00:00.000Z";
  const later = "2026-04-03T00:00:00.000Z";
  const dirtyAt = (savedAt: string): Draft => ({
    name: "",
    courseIds: ["2"],
    savedAt,
    dirty: true,
  });
  const store = (d: Draft) => ({ ...emptyStore(), plans: { "2026A/1": d } });

  it("has no base after the plan was deleted on the account", () => {
    const sent = { name: "", courseIds: [], savedAt: at, dirty: true };
    const s = markSaved(
      store(sent),
      "2026A",
      1,
      server(1, { name: "", courseIds: [], updatedAt: later }),
      sent,
    );
    expect(getPlan(s, "2026A", 1).savedAt).toBeNull();
  });

  it("drops the base of a plan the account no longer has, so it can be saved again", () => {
    const r = reconcile(store(dirtyAt(at)), []);
    expect(r.upload).toEqual([{ term: "2026A", slot: 1 }]);
    expect(getPlan(r.store, "2026A", 1).savedAt).toBeNull();
  });

  it("takes the account's time when the account copy is older than the draft's base", () => {
    const r = reconcile(store(dirtyAt(later)), [server(1, { courseIds: ["1"], updatedAt: at })]);
    expect(getPlan(r.store, "2026A", 1).savedAt).toBe(at);
  });

  it("moves a saved but unsent draft from the old shared key into the account", () => {
    const r = adoptGuestPlans(store(dirtyAt(at)), emptyStore());
    expect(r.account.plans["2026A/1"]).toEqual(dirtyAt(at));
    expect(r.guest.plans).toEqual({});
  });
});

describe("saves that were sent and never answered", () => {
  it("recognises an earlier one even after a later retry was sent", () => {
    let s = edit(emptyStore(), "2026A", 1, { courseIds: ["1"] });
    s = markSent(s, "2026A", 1); // arrived, but the answer was lost
    s = edit(s, "2026A", 1, { courseIds: ["1", "2"] });
    s = markSent(s, "2026A", 1);
    const r = reconcile(parseStore(JSON.stringify(s)), [server(1, { courseIds: ["1"] })]);
    expect(r.conflicts).toEqual([]);
    expect(r.upload).toEqual([{ term: "2026A", slot: 1 }]);
  });

  it("reads the single mark an earlier version stored", () => {
    const old = JSON.stringify({
      v: 1,
      active: null,
      plans: {
        "2026A/1": { name: "", courseIds: ["2"], savedAt: null, dirty: true, sent: '["",["1"]]' },
      },
    });
    const r = reconcile(parseStore(old), [server(1, { courseIds: ["1"] })]);
    expect(r.conflicts).toEqual([]);
  });
});

describe("the plan on screen at the first signed-in load", () => {
  it("stays the one the guest copy remembered", () => {
    const guest = { ...emptyStore(), active: { term: "2027S", slot: 2 } };
    expect(adoptGuestPlans(guest, emptyStore()).account.active).toEqual(guest.active);
  });
});

describe("plan slots, at most three per term", () => {
  const saved = (s: Store, slot: number, name: string, courseIds: string[]) =>
    useServer(s, server(slot, { name, courseIds }));
  const withThree = () =>
    saved(saved(saved(emptyStore(), 1, "Autumn", ["1"]), 2, "Spring", ["2"]), 3, "Winter", ["3"]);
  const must = <X>(x: X | null): X => {
    if (x === null) throw new Error("expected a value");
    return x;
  };
  const contents = (s: Store, slot: number) => {
    const d = getPlan(s, T, slot);
    return { name: d.name, courseIds: d.courseIds };
  };

  it("lists slot 1 and every slot with a plan, in slot order", () => {
    expect(slotsOf(emptyStore(), T)).toEqual([1]);
    expect(slotsOf(withThree(), T)).toEqual([1, 2, 3]);
  });

  it("orders the bar by position before slot", () => {
    const s = withThree();
    const moved = {
      ...s,
      plans: {
        ...s.plans,
        [planKey(T, 3)]: { ...getPlan(s, T, 3), position: 1 },
        [planKey(T, 1)]: { ...getPlan(s, T, 1), position: 2 },
      },
    };
    expect(slotsOf(moved, T)).toEqual([3, 1, 2]);
  });

  it("adds a plan in the lowest free slot at the end, named for the first unused Plan N", () => {
    const one = saved(emptyStore(), 1, "Autumn", ["1"]);
    const added = must(addPlan(one, T));
    expect(added.slot).toBe(2);
    expect(getPlan(added.store, T, 2)).toMatchObject({ name: "Plan 1", position: 2 });
    expect(contents(added.store, 1)).toEqual({ name: "Autumn", courseIds: ["1"] });
  });

  it("refuses a fourth plan", () => {
    expect(addPlan(withThree(), T)).toBeNull();
  });

  it("clearing a plan in slot 2 keeps it as an empty plan", () => {
    const cleared = edit(saved(emptyStore(), 2, "", ["5"]), T, 2, { courseIds: [] });
    expect(getPlan(cleared, T, 2)).toMatchObject({ name: "Plan 2", courseIds: [], dirty: true });
  });

  it("deletes a middle plan without touching the others' contents", () => {
    const before = withThree();
    const s = removePlan(before, T, 2);
    expect(contents(s, 1)).toEqual(contents(before, 1));
    expect(contents(s, 3)).toEqual(contents(before, 3));
    expect(contents(s, 2)).toEqual({ name: "", courseIds: [] });
    expect(getPlan(s, T, 3)).toMatchObject({ position: 2, dirty: true });
    expect(getPlan(s, T, 2)).not.toHaveProperty("position");
    expect(slotsOf(s, T)).toEqual([1, 3]);
  });

  it("deletes the first plan and closes up the bar", () => {
    const s = removePlan(withThree(), T, 1);
    expect(slotsOf(s, T)).toEqual([2, 3]);
    expect(getPlan(s, T, 2)).toMatchObject({ name: "Spring", position: 1 });
    expect(getPlan(s, T, 3)).toMatchObject({ name: "Winter", position: 2 });
    expect(contents(s, 1)).toEqual({ name: "", courseIds: [] });
  });

  it("leaves the only plan alone", () => {
    const one = saved(emptyStore(), 1, "Autumn", ["1"]);
    expect(removePlan(one, T, 1)).toBe(one);
  });

  it("adds a plan after deleting plan 1", () => {
    const added = must(addPlan(removePlan(withThree(), T, 1), T));
    expect(added.slot).toBe(1);
    expect(getPlan(added.store, T, 1)).toMatchObject({ name: "Plan 1", position: 3 });
    expect(slotsOf(added.store, T)).toEqual([2, 3, 1]);
  });

  it("moves a plan both ways without changing any name or courses, and does nothing at the ends", () => {
    const before = withThree();
    const s = movePlan(before, T, 1, 1);
    expect(slotsOf(s, T)).toEqual([2, 1, 3]);
    expect(contents(s, 1)).toEqual(contents(before, 1));
    expect(contents(s, 2)).toEqual(contents(before, 2));
    expect(contents(s, 3)).toEqual(contents(before, 3));
    expect(getPlan(s, T, 3).position ?? 3).toBe(3);
    expect(movePlan(before, T, 3, 1)).toBe(before);
    expect(movePlan(before, T, 1, -1)).toBe(before);
  });

  it("keeps both plans when an empty new plan is moved", () => {
    const added = must(addPlan(saved(emptyStore(), 1, "Autumn", ["1"]), T)).store;
    const s = movePlan(added, T, 2, -1);
    expect(slotsOf(s, T)).toEqual([2, 1]);
    expect(contents(s, 1)).toEqual({ name: "Autumn", courseIds: ["1"] });
  });

  it("does not mark slots that keep their place as changed", () => {
    const s = movePlan(withThree(), T, 2, -1);
    expect(getPlan(s, T, 3).dirty).toBe(false);
  });

  it("a position-only difference from the server is not a conflict", () => {
    const s = movePlan(saved(saved(emptyStore(), 1, "A", ["1"]), 2, "B", ["2"]), T, 2, -1);
    const local = {
      ...s,
      plans: { ...s.plans, [planKey(T, 1)]: { ...getPlan(s, T, 1), dirty: false } },
    };
    const r = reconcile(local, [server(1, { name: "A", courseIds: ["1"], position: 2 })]);
    expect(r.conflicts).toEqual([]);
    expect(getPlan(r.store, T, 1).position).toBe(2);
  });

  it("uploads a dirty local order without asking when only the position differs", () => {
    const s = movePlan(saved(saved(emptyStore(), 1, "A", ["1"]), 2, "B", ["2"]), T, 2, -1);
    const r = reconcile(s, [server(1, { name: "A", courseIds: ["1"], position: 1 })]);
    expect(r.conflicts).toEqual([]);
    expect(r.upload).toContainEqual({ term: T, slot: 1 });
  });

  it("markSaved keeps the plan dirty when only its position changed during the save", () => {
    const s = movePlan(saved(saved(emptyStore(), 1, "A", ["1"]), 2, "B", ["2"]), T, 2, -1);
    const sent = getPlan(s, T, 1);
    const later = movePlan(s, T, 1, -1);
    const out = markSaved(
      later,
      T,
      1,
      server(1, { name: "A", courseIds: ["1"], position: 2 }),
      sent,
    );
    expect(getPlan(out, T, 1).dirty).toBe(true);
  });
});

describe("an order change made on a device that is behind", () => {
  const at = "2026-04-02T00:00:00.000Z";
  const later = "2026-04-03T00:00:00.000Z";
  const clean = (name: string, id: string): Draft => ({
    name,
    courseIds: [id],
    savedAt: at,
    dirty: false,
  });
  const moved = movePlan(
    { ...emptyStore(), plans: { "2026A/1": clean("a", "1"), "2026A/2": clean("b", "2") } },
    "2026A",
    2,
    -1,
  );

  it("does not bring back a plan that another device deleted", () => {
    const r = reconcile(moved, [server(1, { name: "a", courseIds: ["1"], updatedAt: at })]);
    expect(r.store.plans["2026A/2"]).toBeUndefined();
    expect(r.upload).toEqual([{ term: "2026A", slot: 1 }]);
  });

  it("takes the courses another device added, without asking, and keeps the new order", () => {
    const r = reconcile(moved, [server(2, { name: "b", courseIds: ["2", "9"], updatedAt: later })]);
    expect(r.conflicts).toEqual([]);
    expect(getPlan(r.store, "2026A", 2)).toMatchObject({ courseIds: ["2", "9"], position: 1 });
    expect(r.upload).toContainEqual({ term: "2026A", slot: 2 });
  });

  it("still keeps an offline course change of a plan deleted elsewhere", () => {
    const s = edit(moved, "2026A", 2, { courseIds: ["2", "7"] });
    expect(reconcile(s, []).upload).toContainEqual({ term: "2026A", slot: 2 });
  });
});

describe("an untouched new plan against a saved one", () => {
  it("gives way to the saved plan without asking", () => {
    const made = addPlan(emptyStore(), "2026A");
    const r = reconcile(
      (made as { store: typeof emptyStore extends () => infer S ? S : never }).store,
      [server(1, { name: "n1", courseIds: ["1"] })],
    );
    expect(r.conflicts).toEqual([]);
    expect(getPlan(r.store, "2026A", 1).name).toBe("n1");
  });
});

describe("what a browser keeps of an account that is no longer signed in", () => {
  it("drops what the account already holds", () => {
    expect(unsavedOnly(withDraft(1, { courseIds: ["1"], savedAt: "2026-12-10" }))).toBeNull();
    expect(unsavedOnly(emptyStore())).toBeNull();
  });

  it("keeps every unsaved plan as it is, a deletion included", () => {
    let s: Store = withDraft(1, { courseIds: ["1"], savedAt: "2026-12-10" });
    s = edit(s, T, 2, { courseIds: ["2"] });
    s = edit(s, T, 3, { name: "x", courseIds: ["3"] });
    s = removePlan(s, T, 3);
    const left = unsavedOnly(s) as Store;
    expect(left.plans[planKey(T, 1)]).toBeUndefined();
    for (const slot of [2, 3])
      expect(left.plans[planKey(T, slot)]).toEqual(s.plans[planKey(T, slot)]);
    expect(pending(left)).toEqual(pending(s));
  });

  it("keeps the term list, which the account does not have", () => {
    const s = setEnrolled(withDraft(1, { courseIds: ["1"], savedAt: "2026-12-10" }), "2025A");
    expect(unsavedOnly(s)).toMatchObject({ plans: {}, terms: { enrolled: "2025A" } });
  });
});
