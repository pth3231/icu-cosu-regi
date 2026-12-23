import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { edit, getPlan } from "../src/timetable/store";

const TERM = "2026A";
const REF = { term: TERM, slot: 1 };

// The browser around src/client/plans.ts, as small as that file needs it.
let cookie: string;
let full: boolean; // storage refuses every write
let answer: () => Response;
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
  vi.stubGlobal("performance", {
    now: () => 0,
    getEntriesByType: () => [{ type: "navigate" }],
  });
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
    signedIn: true,
    onChange: none,
    onData: none,
    ask: async () => "mine",
    onWaiting: none,
    onObsolete: none,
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
    const none = () => {};
    plans.init({
      signedIn: false,
      onChange: none,
      onData: none,
      ask: async () => "mine",
      onWaiting: none,
      onObsolete: none,
    });
    expect(Object.keys(storage)).toEqual(["icu:graduation:v1:u1"]);
  });
});
