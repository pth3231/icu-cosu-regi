import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { edit, getPlan, parseStore, pending, reconcile } from "../src/timetable/store";

const TERM = "2026A";
const REF = { term: TERM, slot: 1 };

// The browser around src/client/plans.ts, as small as that file needs it.
let cookie: string;
let full: boolean; // storage refuses every write
let answer: () => Response;
let onRefused: ReturnType<typeof vi.fn<(term: string) => unknown>>;
let reload: ReturnType<typeof vi.fn>;
let stored: Map<string, string>;
let page: EventTarget & { hidden: boolean };
let plans: typeof import("../src/client/plans");

const settle = () => vi.advanceTimersByTimeAsync(1500);
const add = (id: string) =>
  plans.change((s) => edit(s, TERM, 1, { courseIds: [...getPlan(s, TERM, 1).courseIds, id] }));
const ids = () => getPlan(plans.current(), TERM, 1).courseIds;
const comeBack = async () => {
  page.dispatchEvent(new Event("visibilitychange"));
  await settle();
};

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date("2026-10-01T00:00:00Z") });
  vi.resetModules();
  cookie = "__Host-user=1";
  full = false;
  answer = () => new Response("Sign in required", { status: 401 });
  reload = vi.fn();
  onRefused = vi.fn();
  stored = new Map();
  page = Object.assign(new EventTarget(), {
    hidden: false,
    getElementById: () => ({ dataset: { user: "1", today: "2026-10-01" } }),
  });
  Object.defineProperty(page, "cookie", { get: () => cookie });
  vi.stubGlobal("document", page);
  vi.stubGlobal(
    "window",
    Object.assign(new EventTarget(), {
      location: { reload },
      setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    }),
  );
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full) throw new Error("full");
      stored.set(k, v);
    },
    removeItem: (k: string) => stored.delete(k),
  });
  vi.stubGlobal("fetch", async () => answer());
  plans = await import("../src/client/plans");
  const none = () => {};
  plans.init({
    onChange: none,
    onData: none,
    ask: async () => "mine",
    onWaiting: none,
    onObsolete: none,
    onRefused,
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("an open page after someone else took over the browser", () => {
  it("reloads when the draft is safe in this browser", async () => {
    add("1");
    cookie = "__Host-user=2";
    await comeBack();
    expect(reload).toHaveBeenCalledOnce();
    expect([...stored.values()].join()).toContain('"1"');
  });

  it.each([
    ["another account signed in", "2"],
    ["a sign-out", "0"],
  ])("keeps the only copy of an unsaved plan after %s", async (_, user) => {
    full = true;
    add("1");
    await plans.pull(); // the session ended elsewhere
    expect(plans.status(REF).text).toBe("Not saved. Sign in again and keep this page open");
    cookie = `__Host-user=${user}`;
    await comeBack();
    expect(reload).not.toHaveBeenCalled();
    expect(ids()).toEqual(["1"]);
    expect(plans.status(REF)).toEqual({
      kind: "ended",
      text: "Not saved: this page is for another account. Sign in to it again",
    });
    expect(plans.takenByOther()).toBe(true);

    add("2"); // typed by someone else, perhaps
    expect(ids()).toEqual(["1"]);
    expect(reload).not.toHaveBeenCalled();
  });

  it("keeps it too when the account's answer is what tells", async () => {
    full = true;
    add("1");
    answer = () => Response.json({ error: "other_account" }, { status: 403 });
    await plans.pull();
    expect(reload).not.toHaveBeenCalled();
    expect(ids()).toEqual(["1"]);
    expect(plans.takenByOther()).toBe(true);
  });

  it("saves it once the right account is signed in again", async () => {
    full = true;
    add("1");
    cookie = "__Host-user=2";
    await comeBack();
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      if (init.method !== "PUT") return Response.json({ plans: [] });
      sent.push(url);
      const { name, courseIds } = JSON.parse(String(init.body));
      return Response.json({ ...REF, name, courseIds, updatedAt: "2026-10-01T00:00:01Z" });
    });
    cookie = "__Host-user=1";
    await comeBack();
    expect(sent).toEqual([`/api/plans/${TERM}/1`]);
    expect(plans.takenByOther()).toBe(false);
    expect(plans.status(REF).text).toBe("Saved");
  });
});

describe("how much the page asks of the server", () => {
  let calls: string[];
  let account: string[];
  let status: number;
  beforeEach(() => {
    calls = [];
    account = [];
    status = 200;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      calls.push(`${init.method ?? "GET"} ${url}`);
      if (status !== 200) return new Response("error code: 1027", { status });
      if (init.method !== "PUT") return Response.json({ plans: [] });
      const { name, courseIds } = JSON.parse(String(init.body));
      account = courseIds;
      return Response.json({ ...REF, name, courseIds, updatedAt: new Date().toISOString() });
    });
  });
  const eight = ["1", "2", "3", "4", "5", "6", "7", "8"];

  // The page itself makes one call, so 4 saves keep a plan within 5 requests.
  it.each([2, 10, 30, 60, 120, 300])(
    "saves an 8-course plan in at most 4 requests with a course every %i seconds",
    async (seconds) => {
      await plans.pull([]);
      for (const id of eight) {
        add(id);
        await vi.advanceTimersByTimeAsync(seconds * 1000);
      }
      await vi.advanceTimersByTimeAsync(330_000);
      expect(calls.length).toBeLessThanOrEqual(4);
      expect(account).toEqual(eight);
      expect(plans.status(REF).text).toBe("Saved");
    },
  );

  const look = async (hidden: boolean) => {
    page.hidden = hidden;
    page.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(1000);
  };

  it.each([5, 30, 120, 300])(
    "stays within 4 requests when the student looks elsewhere after each course, every %i seconds",
    async (seconds) => {
      await plans.pull([]);
      for (const id of eight) {
        add(id);
        await look(true);
        await look(false);
        await vi.advanceTimersByTimeAsync((seconds - 2) * 1000);
      }
      expect(JSON.parse(stored.get("icu:timetable:v1:u1") as string)).toEqual(plans.current());
      await vi.advanceTimersByTimeAsync(330_000);
      expect(calls.length).toBeLessThanOrEqual(4);
      expect(account).toEqual(eight);
      expect(plans.status(REF).text).toBe("Saved");
    },
  );

  describe("after the third save", () => {
    beforeEach(async () => {
      await plans.pull([]);
      for (const id of ["1", "2", "3"]) {
        add(id);
        await look(true);
        await look(false);
      }
      expect(account).toEqual(["1", "2", "3"]);
    });

    it("sends what still waits when the page is left", async () => {
      add("4");
      await look(true);
      expect(account).toEqual(["1", "2", "3"]);
      window.dispatchEvent(new Event("pagehide"));
      await vi.advanceTimersByTimeAsync(0);
      expect(account).toEqual(["1", "2", "3", "4"]);
    });

    it("sends at once on hiding when the browser cannot keep the draft", async () => {
      full = true;
      add("4");
      page.hidden = true;
      page.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
      expect(account).toEqual(["1", "2", "3", "4"]);
    });

    it("tries a failed save again when the page is shown", async () => {
      const online = fetch;
      vi.stubGlobal("fetch", () => Promise.reject(new TypeError("no network")));
      add("4");
      await vi.advanceTimersByTimeAsync(330_000);
      vi.stubGlobal("fetch", online);
      await look(true);
      await look(false);
      expect(account).toEqual(["1", "2", "3", "4"]);
    });
  });

  it("sends a waiting change at once when the page is hidden", async () => {
    await plans.pull([]);
    add("1");
    await vi.advanceTimersByTimeAsync(100);
    expect(calls).toEqual([]);
    page.hidden = true;
    page.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(account).toEqual(["1"]);
  });

  it("sends every waiting plan when the page is left, not only the first", async () => {
    await plans.pull([]);
    add("1");
    plans.change((s) => edit(s, TERM, 2, { courseIds: ["2"] }));
    vi.stubGlobal("fetch", (url: string) => {
      calls.push(url);
      return new Promise(() => {}); // the page is gone before any answer
    });
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual([`/api/plans/${TERM}/1`, `/api/plans/${TERM}/2`]);
  });

  describe("a change is never lost", () => {
    const kept = () => stored.get("icu:timetable:v1:u1") ?? null;
    const leave = () => {
      const press = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(press);
      return press.defaultPrevented;
    };
    /** What a second tab of this browser stores: this page's plans and one change of its own. */
    const otherTab = (id: string) =>
      JSON.stringify(edit(parseStore(kept()), TERM, 2, { courseIds: [id] }));

    it("tries a save again by itself when the request does not arrive", async () => {
      await plans.pull([]);
      const server = fetch;
      vi.stubGlobal("fetch", async () => {
        throw new TypeError("Failed to fetch");
      });
      add("1");
      await vi.advanceTimersByTimeAsync(10_000);
      expect(plans.status(REF).text).toBe("Not saved yet");
      vi.stubGlobal("fetch", server);
      await vi.advanceTimersByTimeAsync(45_000); // the wait is 30 s and up to half as much again
      expect(account).toEqual(["1"]);
      expect(plans.status(REF).text).toBe("Saved");
    });

    it("keeps a change made offline and sends it when the connection returns", async () => {
      await plans.pull([]);
      vi.stubGlobal("navigator", { onLine: false });
      add("1");
      window.dispatchEvent(new Event("pagehide"));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(calls).toEqual([]);
      expect(pending(parseStore(kept()))).toEqual([REF]);
      vi.stubGlobal("navigator", { onLine: true });
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(0);
      expect(account).toEqual(["1"]);
    });

    it("keeps a change for the next visit when the page is left during a save", async () => {
      await plans.pull([]);
      vi.stubGlobal("fetch", () => new Promise(() => {}));
      add("1");
      void plans.flush();
      add("2");
      window.dispatchEvent(new Event("pagehide"));
      const next = parseStore(kept());
      expect(getPlan(next, TERM, 1).courseIds).toEqual(["1", "2"]);
      // The first save did arrive: the next visit builds on it and asks nothing.
      const server = { ...REF, name: "", courseIds: ["1"], updatedAt: "2026-10-01T00:00:01Z" };
      const { upload, conflicts } = reconcile(next, [server]);
      expect({ upload, conflicts }).toEqual({ upload: [REF], conflicts: [] });
    });

    it("keeps a change of another tab", async () => {
      await plans.pull([]);
      add("1");
      const newValue = otherTab("2");
      stored.set("icu:timetable:v1:u1", newValue);
      const told = { key: "icu:timetable:v1:u1", newValue, storageArea: localStorage };
      window.dispatchEvent(Object.assign(new Event("storage"), told));
      add("3");
      const now = parseStore(kept());
      expect(getPlan(now, TERM, 1).courseIds).toEqual(["1", "3"]);
      expect(getPlan(now, TERM, 2).courseIds).toEqual(["2"]);
    });

    // A page the browser had set aside is not told what other pages stored meanwhile.
    it("keeps a change made elsewhere before this page came back with the Back button", async () => {
      await plans.pull([]);
      add("1");
      stored.set("icu:timetable:v1:u1", otherTab("2"));
      window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
      add("3");
      const now = parseStore(kept());
      expect(getPlan(now, TERM, 1).courseIds).toEqual(["1", "3"]);
      expect(getPlan(now, TERM, 2).courseIds).toEqual(["2"]);
    });

    it("does not replace the only copy of a change when the page comes back", async () => {
      await plans.pull([]);
      add("1");
      full = true;
      add("2");
      window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
      expect(ids()).toEqual(["1", "2"]);
    });

    it("keeps the only copy of a change when another tab stores something", async () => {
      await plans.pull([]);
      add("1");
      full = true;
      add("2");
      const told = {
        key: "icu:timetable:v1:u1",
        newValue: otherTab("9"),
        storageArea: localStorage,
      };
      window.dispatchEvent(Object.assign(new Event("storage"), told));
      expect(ids()).toEqual(["1", "2"]);
      expect(leave()).toBe(true);
      // The other tab's change stays too, once there is room to store both.
      full = false;
      await vi.advanceTimersByTimeAsync(1000);
      expect(getPlan(parseStore(kept()), TERM, 1).courseIds).toEqual(["1", "2"]);
      expect(getPlan(parseStore(kept()), TERM, 2).courseIds).toEqual(["9"]);
    });

    it("sends what is still unsent when the page comes back with the Back button", async () => {
      await plans.pull([]);
      add("1");
      vi.stubGlobal("navigator", { onLine: false });
      window.dispatchEvent(new Event("pagehide"));
      vi.stubGlobal("navigator", { onLine: true }); // the page was set aside: no "online" event
      window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
      await vi.advanceTimersByTimeAsync(0);
      expect(account).toEqual(["1"]);
    });

    it("warns before the page closes only while it holds the only copy", async () => {
      await plans.pull([]);
      add("1");
      expect(leave()).toBe(false); // this browser keeps it
      full = true;
      add("2");
      expect(leave()).toBe(true);
      await vi.advanceTimersByTimeAsync(1000);
      expect(account).toEqual(["1", "2"]);
      expect(leave()).toBe(false);
    });
  });

  describe("a plan the account refuses", () => {
    /** The account no longer knows course "2". */
    beforeEach(() => {
      vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
        const { name, courseIds } = JSON.parse(String(init.body));
        calls.push(courseIds.join());
        if (courseIds.includes("2")) {
          const errors = [{ id: "2", reason: "unknown" }];
          return Response.json({ error: "invalid_plan", errors }, { status: 422 });
        }
        return Response.json({ ...REF, name, courseIds, updatedAt: new Date().toISOString() });
      });
    });

    it("is sent again once the newest course list has corrected it", async () => {
      await plans.pull([]);
      onRefused.mockImplementation(async (term) => {
        plans.change((s) => edit(s, term, 1, { courseIds: ids().filter((id) => id !== "2") }));
      });
      add("1");
      add("2");
      await vi.advanceTimersByTimeAsync(7000);
      expect(onRefused.mock.calls).toEqual([[TERM]]);
      expect(calls).toEqual(["1,2", "1"]);
      expect(plans.status(REF).text).toBe("Saved");
    });

    it("is not sent again when the newest list changes nothing", async () => {
      await plans.pull([]);
      add("2");
      await vi.advanceTimersByTimeAsync(600_000);
      expect(calls).toEqual(["2"]);
      expect(onRefused).toHaveBeenCalledTimes(1);
      expect(plans.status(REF).text).toBe(
        "Not saved: a course is no longer offered; reload the page",
      );
    });
  });

  it("waits about a second, not minutes, when the browser cannot keep the draft", async () => {
    full = true;
    await plans.pull([]);
    for (const id of eight) {
      add(id);
      await vi.advanceTimersByTimeAsync(1000);
      expect(account).toContain(id);
    }
  });

  describe("signing out", () => {
    const post = vi.fn();
    const signOut = (action = "/auth/logout") => {
      Object.assign(page, { action, submit: post }); // the event's target: the form
      const press = new Event("submit", { cancelable: true });
      page.dispatchEvent(press);
      return press.defaultPrevented;
    };
    beforeEach(() => post.mockReset());

    it.each(["/auth/logout", "/auth/switch"])("saves first, then posts %s", async (action) => {
      await plans.pull([]);
      add("1");
      expect(signOut(action)).toBe(true);
      expect(signOut(action)).toBe(true); // a second press while it saves
      expect(post).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(0);
      expect(account).toEqual(["1"]);
      expect(post).toHaveBeenCalledOnce();
    });

    it("also sends a change made while a save was on its way", async () => {
      await plans.pull([]);
      add("1");
      const server = fetch;
      vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
        await new Promise((done) => setTimeout(done, 500));
        return server(url, init);
      });
      void plans.flush();
      add("2");
      signOut();
      await vi.advanceTimersByTimeAsync(1500);
      expect(account).toEqual(["1", "2"]);
      expect(post).toHaveBeenCalledOnce();
    });

    it("reads the account first when the page has not done so yet", async () => {
      add("1");
      signOut();
      await vi.advanceTimersByTimeAsync(0);
      expect(calls).toEqual(["GET /api/plans", `PUT /api/plans/${TERM}/1`]);
      expect(post).toHaveBeenCalledOnce();
    });

    it("goes on after 2 seconds without an answer", async () => {
      await plans.pull([]);
      add("1");
      vi.stubGlobal("fetch", () => new Promise(() => {}));
      signOut();
      await vi.advanceTimersByTimeAsync(1900);
      expect(post).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(200);
      expect(post).toHaveBeenCalledOnce();
    });

    it("does not hold up a sign-out with nothing to save, or another form", async () => {
      await plans.pull([]);
      expect(signOut()).toBe(false);
      add("1");
      expect(signOut("/elsewhere")).toBe(false);
    });
  });

  it("fetches no plans when the page brings them", async () => {
    await plans.pull([{ ...REF, name: "Mine", courseIds: ["7"], updatedAt: "x" }]);
    expect(ids()).toEqual(["7"]);
    expect(calls).toEqual([]);
    expect(plans.synced()).toBe(true);
  });

  it("keeps a new plan that another tab saved after this page asked for the plans", async () => {
    const plan = { ...REF, name: "", courseIds: ["7"], position: 0, updatedAt: "x" };
    const theirs = reconcile(parseStore(null), [plan]).store;
    const newValue = JSON.stringify(theirs);
    stored.set("icu:timetable:v1:u1", newValue);
    const told = { key: "icu:timetable:v1:u1", newValue, storageArea: localStorage };
    window.dispatchEvent(Object.assign(new Event("storage"), told));
    vi.stubGlobal("fetch", async () => Response.json({ plans: [plan] }));
    await plans.pull([]); // what the account held before that save
    expect(ids()).toEqual(["7"]);
    expect([...stored.values()].join()).toContain('"7"');
  });

  it("keeps a change while the daily limit is used up, and saves it by itself afterwards", async () => {
    status = 429;
    await plans.pull();
    add("1");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(plans.synced()).toBe(false);
    expect(calls.every((c) => c === "GET /api/plans")).toBe(true); // nothing is overwritten unseen
    expect(plans.status(REF).text).toBe("Not saved yet (server problem, trying again)");
    status = 200;
    await vi.advanceTimersByTimeAsync(90_000);
    expect(account).toEqual(["1"]);
    expect(plans.status(REF).text).toBe("Saved");
  });
});

describe("saving while the server cannot answer", () => {
  const HOUR = 60 * 60_000;
  const ok = (url: string, init: RequestInit) => {
    if (init.method !== "PUT") return Response.json({ plans: [] });
    const { name, courseIds } = JSON.parse(String(init.body));
    return Response.json({
      ...REF,
      name,
      courseIds,
      updatedAt: `2026-10-01T00:00:0${url.length % 10}Z`,
    });
  };
  let sent: string[];
  let status: number; // of every answer; 200 answers for real

  beforeEach(async () => {
    sent = [];
    status = 200;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      sent.push(init.method ?? "GET");
      return status === 200 ? ok(url, init) : new Response("", { status });
    });
  });

  it.each([500, 429])("asks less and less often after a %i, with nothing to save", async (code) => {
    status = code;
    await plans.pull();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(sent.length).toBeGreaterThan(4);
    expect(sent.length).toBeLessThan(13);
  });

  it.each([500, 429])("sends an unsaved plan less and less often after a %i", async (code) => {
    await plans.pull();
    sent = [];
    status = code;
    add("1");
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(sent.length).toBeGreaterThan(4);
    expect(sent.length).toBeLessThan(13);

    status = 200; // no change by the student from here on
    await vi.advanceTimersByTimeAsync(HOUR / 4);
    expect(plans.status(REF).text).toBe("Saved");
  });

  it("still sends a change after the usual pause, and starts over with short waits after a success", async () => {
    await plans.pull();
    status = 500;
    add("1");
    await vi.advanceTimersByTimeAsync(HOUR);
    status = 200;
    add("2");
    await vi.advanceTimersByTimeAsync(5000);
    expect(plans.status(REF).text).toBe("Saved");

    status = 500;
    add("3");
    await vi.advanceTimersByTimeAsync(20_000);
    status = 200;
    await vi.advanceTimersByTimeAsync(50_000);
    expect(plans.status(REF).text).toBe("Saved");
  });

  it("does not let a retry left from an outage lengthen the next wait", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    await plans.pull();
    status = 500;
    add("1");
    await vi.advanceTimersByTimeAsync(HOUR);
    status = 200;
    await vi.advanceTimersByTimeAsync(320_000); // the leftover retry is now 15 s away
    add("2");
    await vi.advanceTimersByTimeAsync(5000);
    status = 500;
    add("3");
    await vi.advanceTimersByTimeAsync(20_000);
    status = 200;
    await vi.advanceTimersByTimeAsync(25_000);
    expect(plans.status(REF).text).toBe("Saved");
  });

  it("does not have every page ask at the same moment", async () => {
    const waits = new Set<number>();
    for (const luck of [0, 0.5, 0.99]) {
      vi.spyOn(Math, "random").mockReturnValue(luck);
      const timer = vi.spyOn(window, "setTimeout");
      status = 500;
      await plans.pull();
      waits.add(Number(timer.mock.calls.at(-1)?.[1]));
      vi.restoreAllMocks();
    }
    expect(waits.size).toBe(3);
  });

  it("stays quiet while nobody looks at the page, and tries once it is shown again", async () => {
    await plans.pull();
    status = 500;
    add("1");
    page.hidden = true;
    await comeBack(); // hiding the page sends what is waiting
    sent = [];
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(sent).toEqual([]);
    status = 200;
    page.hidden = false;
    await comeBack();
    expect(sent).toEqual(["PUT"]);
    expect(plans.status(REF).text).toBe("Saved");
  });
});

describe("a signed-out timetable", () => {
  it("removes the graduation choices of accounts, except of one whose session only ended", () => {
    const methods = {
      getItem: (k: string) => storage[k] ?? null,
      setItem: (k: string, v: string) => {
        storage[k] = v;
      },
      removeItem: (k: string) => delete storage[k],
    };
    const storage: Record<string, string> = Object.create(methods); // like a browser, lists only the keys
    storage["icu:graduation:v1:u1"] = "{}";
    storage["icu:graduation:v1:u2"] = "{}";
    vi.stubGlobal("localStorage", storage);
    Object.assign(page, { getElementById: () => ({ dataset: { today: "2026-10-01" } }) });
    const none = () => {};
    plans.init({
      onChange: none,
      onData: none,
      ask: async () => "mine",
      onWaiting: none,
      onObsolete: none,
      onRefused,
    });
    expect(Object.keys(storage)).toEqual(["icu:graduation:v1:u1"]);
  });
});
