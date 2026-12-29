import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getPlatformProxy, unstable_readConfig } from "wrangler";
import { saveTimes } from "../src/db/period-times";
import type { Bindings } from "../src/env";
import app from "../src/index";
import { OFFICIAL } from "../src/timetable/schedule";
import { fixtureAssets } from "./helpers/assets";
import { createTestDb, noLimit } from "./helpers/db";

let db: D1Database;
let dispose: () => Promise<void>;
let env: Bindings;

const ORIGIN = "http://localhost:8787";
const call = (path: string, init: RequestInit = {}) => app.request(`${ORIGIN}${path}`, init, env);
const json = (
  method: string,
  cookie: string,
  body?: unknown,
  extra: Record<string, string> = {},
) => ({
  method,
  headers: { cookie, origin: ORIGIN, "content-type": "application/json", ...extra },
  body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
});
const get = (cookie: string) => ({ headers: { cookie } });

async function signInAs(email: string, role: string) {
  const res = await call("/dev/login", {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ email, role }).toString(),
  });
  return (
    (res.headers.getSetCookie().find((c) => c.startsWith("__Host-session=")) ?? "").split(";")[0] ??
    ""
  );
}
const put = (cookie: string, term: string, slot: string | number, body: unknown) =>
  call(`/api/plans/${term}/${slot}`, json("PUT", cookie, body));
const list = async (cookie: string) =>
  ((await (await call("/api/plans", get(cookie))).json()) as { plans: Plan[] }).plans;
type Plan = {
  term: string;
  slot: number;
  name: string;
  updatedAt: string;
  courseIds: string[];
  position?: number;
};
const count = async (table: string) =>
  (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n;

// Fixture catalog 2026A. 30001 is 3/M,3/W,3/F; 30002 is 1/TU,1/TH; 30003 is 2/M,2/W;
// 30029 is 3/M,3/W (clashes with 30001); 30019 has no time; 30023 and 30024 are two sections of MAT101.
const GOOD = ["30001", "30002", "30003"];

beforeAll(async () => {
  ({ db, dispose } = await createTestDb());
  env = {
    DB: db,
    ASSETS: fixtureAssets("tests/fixtures/catalog"),
    SESSION_SECRET: "test-secret-test-secret-test-secret",
    WRITES: noLimit,
    GOOGLE_CLIENT_ID: "client-1",
    GOOGLE_CLIENT_SECRET: "client-secret-1",
    ICU_EMAIL_DOMAIN: "icu.ac.jp",
    ADMIN_EMAIL: "",
    ENVIRONMENT: "dev",
  };
});
afterAll(() => dispose());
beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM plans"),
    db.prepare("DELETE FROM professor_requests"),
    db.prepare("DELETE FROM period_times"),
    db.prepare("DELETE FROM users"),
  ]);
});

describe("signed out", () => {
  it("is refused everywhere", async () => {
    expect((await call("/api/plans")).status).toBe(401);
    expect(
      (await call("/api/plans/2026A/1", json("PUT", "", { name: "", courseIds: [] }))).status,
    ).toBe(401);
    expect((await call("/api/plans/2026A/1", json("DELETE", ""))).status).toBe(401);
  });
});

describe("save and load", () => {
  it("starts empty", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    expect(await list(c)).toEqual([]);
  });

  it("saves a plan and loads it back", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    const res = await put(c, "2026A", 1, { name: "Main", courseIds: GOOD });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      term: "2026A",
      slot: 1,
      name: "Main",
      courseIds: GOOD,
    });
    const plans = await list(c);
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ term: "2026A", slot: 1, name: "Main" });
    expect([...(plans[0]?.courseIds ?? [])].sort()).toEqual(GOOD);
    expect(plans[0]?.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("replaces the courses of a saved plan", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    await put(c, "2026A", 2, { name: "A", courseIds: GOOD });
    const res = await put(c, "2026A", 2, { name: "B", courseIds: ["30001"] });
    expect(res.status).toBe(200);
    const plans = await list(c);
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ name: "B", courseIds: ["30001"] });
  });

  it("keeps an empty plan and its name", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    expect((await put(c, "2026A", 3, { name: "Ideas", courseIds: [] })).status).toBe(200);
    expect(await list(c)).toMatchObject([{ slot: 3, name: "Ideas", courseIds: [] }]);
  });

  it("allows three plans per term and nothing else", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    for (const slot of [1, 2, 3])
      expect((await put(c, "2026A", slot, { name: "", courseIds: [] })).status).toBe(200);
    expect(await list(c)).toHaveLength(3);
    for (const slot of ["0", "4", "x", "1.5", "-1"]) {
      expect((await put(c, "2026A", slot, { name: "", courseIds: [] })).status).toBe(400);
    }
    expect(await list(c)).toHaveLength(3);
  });

  it("refuses a fourth plan slot and stores nothing", async () => {
    const c = await signInAs("bo@icu.ac.jp", "student");
    expect((await put(c, "2026A", 4, { name: "Extra", courseIds: [] })).status).toBe(400);
    expect(await list(c)).toEqual([]);
  });

  it("keeps the bar position through a save, and an absent one keeps the stored position", async () => {
    const c = await signInAs("cy@icu.ac.jp", "student");
    const saved = await put(c, "2026A", 2, { name: "Two", courseIds: [], position: 1 });
    expect(await saved.json()).toMatchObject({ position: 1 });
    expect((await put(c, "2026A", 2, { name: "Two", courseIds: GOOD })).status).toBe(200);
    expect(await list(c)).toMatchObject([{ slot: 2, position: 1 }]);
    const moved = await put(c, "2026A", 2, { name: "Two", courseIds: GOOD, position: 0 });
    expect(await moved.json()).not.toHaveProperty("position");
  });

  it("refuses a position outside 0 to 3 or not an integer, and stores nothing", async () => {
    const c = await signInAs("dee@icu.ac.jp", "student");
    for (const position of [4, -1, 1.5, "1", null]) {
      expect((await put(c, "2026A", 1, { name: "A", courseIds: [], position })).status).toBe(400);
    }
    expect(await list(c)).toEqual([]);
  });

  it("refuses a term id that is not a term, and a term with no catalog", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    for (const term of ["2026X", "26A", "abc", "2026a"]) {
      expect((await put(c, term, 1, { name: "", courseIds: [] })).status).toBe(400);
    }
    expect((await put(c, "2030A", 1, { name: "", courseIds: [] })).status).toBe(404);
  });
});

describe("limits and bad input", () => {
  it.each([
    ["a name of 25 characters", { name: "x".repeat(25), courseIds: [] }],
    ["a name with a control character", { name: "a\u0007b", courseIds: [] }],
    ["a name that is not text", { name: 5, courseIds: [] }],
    ["no course list", { name: "" }],
    ["a course list that is not a list", { name: "", courseIds: "30001" }],
    ["course ids that are not text", { name: "", courseIds: [30001] }],
    ["a body that is not an object", [1, 2]],
    ["an extra field", { name: "", courseIds: [], admin: true }],
  ])("refuses %s", async (_n, body) => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    expect((await put(c, "2026A", 1, body)).status).toBe(400);
    expect(await count("plans")).toBe(0);
  });

  it("accepts a name of exactly 24 characters", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    expect((await put(c, "2026A", 1, { name: "x".repeat(24), courseIds: [] })).status).toBe(200);
  });

  it("refuses text that is not JSON and a body that is too big", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    expect((await call("/api/plans/2026A/1", json("PUT", c, "{nope"))).status).toBe(400);
    const big = { name: "", courseIds: [], pad: "x".repeat(5000) };
    expect((await call("/api/plans/2026A/1", json("PUT", c, big))).status).toBe(413);
  });

  it("refuses more than 20 courses", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    const res = await put(c, "2026A", 1, {
      name: "",
      courseIds: Array.from({ length: 21 }, (_, i) => `x${i}`),
    });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      error: "invalid_plan",
      errors: [{ reason: "too_many" }],
    });
  });
});

describe("invalid plans", () => {
  const reasonOf = async (ids: string[]) => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    const res = await put(c, "2026A", 1, { name: "", courseIds: ids });
    const body = (await res.json()) as {
      error?: string;
      errors?: { id?: string; reason: string }[];
    };
    return { status: res.status, errors: body.errors ?? [] };
  };

  it("refuses an unknown course", async () => {
    expect(await reasonOf(["99999"])).toEqual({
      status: 422,
      errors: [{ id: "99999", reason: "unknown" }],
    });
  });

  it("refuses a clash and names the clashing course", async () => {
    const r = await reasonOf(["30001", "30029"]);
    expect(r.status).toBe(422);
    expect(r.errors).toEqual([{ id: "30029", reason: "clash", with: ["30001"] }]);
  });

  it("refuses a course with no fixed time", async () => {
    expect((await reasonOf(["30019"])).errors[0]?.reason).toBe("no_time");
  });

  it("refuses the same course twice, also as two sections", async () => {
    expect((await reasonOf(["30001", "30001"])).errors[0]?.reason).toBe("duplicate");
    expect((await reasonOf(["30023", "30024"])).errors[0]?.reason).toBe("duplicate");
  });

  it("leaves the saved plan as it was when a save is refused", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    await put(c, "2026A", 1, { name: "Keep", courseIds: GOOD });
    expect((await put(c, "2026A", 1, { name: "Bad", courseIds: ["30001", "30029"] })).status).toBe(
      422,
    );
    const plans = await list(c);
    expect(plans[0]?.name).toBe("Keep");
    expect([...(plans[0]?.courseIds ?? [])].sort()).toEqual(GOOD);
  });

  it("checks the course against the term's own catalog", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    expect((await put(c, "2026W", 1, { name: "", courseIds: ["30001"] })).status).toBe(404);
  });

  it("names a missing or unusable catalog in the answer, and stores nothing", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const answer = async (status: number, text: string) => {
      const ASSETS = { fetch: async () => new Response(text, { status }) } as unknown as Fetcher;
      const init = json("PUT", c, { name: "", courseIds: ["30001"] });
      const res = await app.request(`${ORIGIN}/api/plans/2026A/1`, init, { ...env, ASSETS });
      return [res.status, await res.json()];
    };
    expect(await answer(404, "")).toEqual([404, { error: "unknown_term" }]);
    for (const text of ["not json", '{"term":"2026A"}']) {
      expect(await answer(200, text), text).toEqual([500, { error: "catalog_unavailable" }]);
    }
    log.mockRestore();
    expect(await list(c)).toEqual([]);
  });
});

describe("saved period times", () => {
  const save = async (courseIds: string[]) =>
    put(await signInAs("ann@icu.ac.jp", "student"), "2026A", 1, { name: "", courseIds });

  it("refuses a plan that fits the official times once period 3 runs into super 4", async () => {
    const pair = ["30001", "30011"]; // 3/M,3/W,3/F and *4/M,*4/W
    expect((await save(pair)).status).toBe(200);
    await saveTimes(db, {
      ...OFFICIAL,
      normal: { ...OFFICIAL.normal, 3: [720, 810], 4: [850, 915] },
    });
    const res = await save(pair);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      error: "invalid_plan",
      errors: [{ id: "30011", reason: "clash", with: ["30001"] }],
    });
  });

  it("accepts a plan that clashes at the official times once period 6 starts after super 5", async () => {
    const pair = ["30012", "30006"]; // *5/TH,*5/F and 6/TU,6/TH
    expect((await save(pair)).status).toBe(422);
    await saveTimes(db, { ...OFFICIAL, normal: { ...OFFICIAL.normal, 6: [1040, 1085] } });
    expect((await save(pair)).status).toBe(200);
  });

  it("answers 500 and stores nothing when the times cannot be read", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await db.prepare("ALTER TABLE period_times RENAME TO away").run();
    try {
      const res = await save(GOOD);
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "server_error" });
      expect(log.mock.calls.flat().join("\n")).toContain("no such table: period_times");
      expect(await count("plans")).toBe(0);
    } finally {
      await db.prepare("ALTER TABLE away RENAME TO period_times").run();
      log.mockRestore();
    }
  });
});

describe("the write limit", () => {
  const full: RateLimit = { limit: async () => ({ success: false }) };
  afterEach(() => {
    env = { ...env, WRITES: noLimit };
  });

  it("refuses a save and a delete over it, changes nothing, and still reads", async () => {
    const ann = await signInAs("ann@icu.ac.jp", "student");
    await put(ann, "2026A", 1, { name: "", courseIds: ["30001"] });
    env = { ...env, WRITES: full };
    const refused = [
      await put(ann, "2026A", 1, { name: "", courseIds: ["30002"] }),
      await call("/api/plans/2026A/1", json("DELETE", ann)),
    ];
    for (const res of refused) {
      expect(res.status).toBe(429);
      expect(await res.json()).toEqual({ error: "too_many" });
    }
    expect((await list(ann))[0]?.courseIds).toEqual(["30001"]);
  });

  it("counts each account on its own", async () => {
    const seen: string[] = [];
    const WRITES: RateLimit = {
      limit: async (o) => ({ success: !seen.includes(o.key) && seen.push(o.key) > 0 }),
    };
    env = { ...env, WRITES };
    const plan = { name: "", courseIds: ["30001"] };
    const ann = await signInAs("ann@icu.ac.jp", "student");
    const bob = await signInAs("bob@icu.ac.jp", "student");
    const status = async (who: string) => (await put(who, "2026A", 1, plan)).status;
    expect([await status(ann), await status(ann), await status(bob)]).toEqual([200, 429, 200]);
  });

  it("is set up for the site and for previews, and stops a run of writes", async () => {
    const proxy = await getPlatformProxy<Bindings>({ persist: false });
    let passed = 0;
    // A new minute may start on the way, so up to two minutes' worth can pass.
    while (passed <= 60 && (await proxy.env.WRITES.limit({ key: "1" })).success) passed++;
    await proxy.dispose();
    expect(passed).toBeGreaterThanOrEqual(30);
    expect(passed).toBeLessThanOrEqual(60);

    const config = unstable_readConfig({ config: "wrangler.jsonc" });
    const [site, preview] = [config.ratelimits, config.previews?.ratelimits ?? []];
    expect(preview.map((r) => [r.name, r.simple])).toEqual(site.map((r) => [r.name, r.simple]));
    // The same number would make previews count against the site.
    expect(preview[0]?.namespace_id).not.toBe(site[0]?.namespace_id);
  });
});

describe("ownership", () => {
  it("keeps each account's plans apart", async () => {
    const ann = await signInAs("ann@icu.ac.jp", "student");
    const bob = await signInAs("bob@icu.ac.jp", "student");
    await put(ann, "2026A", 1, { name: "Ann", courseIds: GOOD });
    expect(await list(bob)).toEqual([]);
    expect((await put(bob, "2026A", 1, { name: "Bob", courseIds: ["30005"] })).status).toBe(200);
    expect((await list(ann))[0]).toMatchObject({ name: "Ann" });
    expect((await list(bob))[0]).toMatchObject({ name: "Bob", courseIds: ["30005"] });
  });

  it("lets one account delete only its own plan", async () => {
    const ann = await signInAs("ann@icu.ac.jp", "student");
    const bob = await signInAs("bob@icu.ac.jp", "student");
    await put(ann, "2026A", 1, { name: "Ann", courseIds: GOOD });
    expect((await call("/api/plans/2026A/1", json("DELETE", bob))).status).toBe(204);
    expect(await list(ann)).toHaveLength(1);
  });
});

describe("delete", () => {
  it("removes the plan and its courses, and can be repeated", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    await put(c, "2026A", 1, { name: "x", courseIds: GOOD });
    expect((await call("/api/plans/2026A/1", json("DELETE", c))).status).toBe(204);
    expect(await list(c)).toEqual([]);
    expect(await count("plans")).toBe(0);
    expect((await call("/api/plans/2026A/1", json("DELETE", c))).status).toBe(204);
  });

  it("refuses a slot that does not exist", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    expect((await call("/api/plans/2026A/4", json("DELETE", c))).status).toBe(400);
  });
});

describe("every signed-in role can plan", () => {
  it.each(["student", "admin", "professor"])("%s saves and loads a plan", async (role) => {
    const c = await signInAs(`${role}@icu.ac.jp`, role);
    expect((await put(c, "2026A", 1, { name: role, courseIds: GOOD })).status).toBe(200);
    expect((await list(c))[0]).toMatchObject({ name: role });
  });
});

describe("cross-site requests", () => {
  it("does not take a plan from a form post of another site", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    const res = await call("/api/plans/2026A/1", {
      method: "PUT",
      headers: {
        cookie: c,
        origin: "https://evil.example",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "name=x",
    });
    expect([400, 403, 415]).toContain(res.status);
    expect(await count("plans")).toBe(0);
  });
});

describe("version check", () => {
  it("refuses a save whose base is not the stored copy, and changes nothing", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    const first = (await (await put(c, "2026A", 1, { name: "A", courseIds: GOOD })).json()) as Plan;
    const res = await put(c, "2026A", 1, {
      name: "B",
      courseIds: ["30002"],
      base: "2000-01-01T00:00:00.000Z",
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "stale" });
    const [plan] = await list(c);
    expect(plan).toMatchObject({ name: "A", updatedAt: first.updatedAt });
    expect([...(plan?.courseIds ?? [])].sort()).toEqual(GOOD);
  });

  it("accepts a save whose base is the stored copy", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    const first = (await (await put(c, "2026A", 1, { name: "A", courseIds: GOOD })).json()) as Plan;
    const res = await put(c, "2026A", 1, { name: "B", courseIds: GOOD, base: first.updatedAt });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ name: "B" });
  });

  it("a null base is a save of a plan that does not exist yet, and is stale once it does", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    expect((await put(c, "2026A", 2, { name: "", courseIds: GOOD, base: null })).status).toBe(200);
    expect((await put(c, "2026A", 2, { name: "", courseIds: GOOD, base: null })).status).toBe(409);
  });

  it("a save with no base is not checked, as before", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    await put(c, "2026A", 1, { name: "A", courseIds: GOOD });
    expect((await put(c, "2026A", 1, { name: "B", courseIds: GOOD })).status).toBe(200);
  });

  it("lets only one of two saves at once through, and keeps the winner's plan", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    let base: string | null = null; // the first round creates the plan, the others change it
    for (let round = 0; round < 10; round++) {
      const answers = await Promise.all(
        ["phone", "laptop"].map((name, i) =>
          put(c, "2026A", 1, { name: `${name} ${round}`, courseIds: GOOD.slice(i), base }),
        ),
      );
      expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
      const won = (await answers.find((r) => r.status === 200)?.json()) as Plan;
      expect(await list(c)).toEqual([won]);
      base = won.updatedAt;
    }
  });

  it("lets a save or a delete through when both come at once, not both", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    for (let round = 0; round < 5; round++) {
      const res = await put(c, "2026A", 1, { name: "A", courseIds: GOOD });
      const { updatedAt } = (await res.json()) as Plan;
      const [saved, deleted] = await Promise.all([
        put(c, "2026A", 1, { name: `B${round}`, courseIds: GOOD, base: updatedAt }),
        call(`/api/plans/2026A/1?base=${updatedAt}`, json("DELETE", c)),
      ]);
      expect([saved?.status, deleted?.status]).toEqual(
        saved?.status === 200 ? [200, 409] : [409, 204],
      );
      expect(await list(c)).toHaveLength(saved?.status === 200 ? 1 : 0);
    }
  });

  it("does not bring back a plan that was deleted since the page read it", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    const first = (await (await put(c, "2026A", 1, { name: "A", courseIds: GOOD })).json()) as Plan;
    await call("/api/plans/2026A/1", json("DELETE", c));
    const res = await put(c, "2026A", 1, { name: "B", courseIds: GOOD, base: first.updatedAt });
    expect(res.status).toBe(409);
    expect(await list(c)).toEqual([]);
  });

  it("writes nothing when nothing changed, and keeps the save time", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    const plan = { name: "A", courseIds: GOOD, position: 2 };
    const first = (await (await put(c, "2026A", 1, plan)).json()) as Plan;
    for (const same of [plan, { ...plan, base: first.updatedAt }, { name: "A", courseIds: GOOD }]) {
      const res = await put(c, "2026A", 1, same);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(first);
    }
    for (const change of [
      { name: "B" },
      { courseIds: [...GOOD].reverse() },
      { courseIds: [] },
      { position: 1 },
      { position: 0 },
    ]) {
      const before = (await list(c))[0]?.updatedAt ?? "";
      const res = await put(c, "2026A", 1, { ...plan, ...change, base: before });
      const saved = (await res.json()) as Plan;
      expect(saved.updatedAt > before, JSON.stringify(change)).toBe(true);
      expect(await list(c)).toEqual([saved]);
    }
  });

  it("a delete with a stale base removes nothing; the matching base removes the plan", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    const first = (await (await put(c, "2026A", 1, { name: "A", courseIds: GOOD })).json()) as Plan;
    const stale = await call("/api/plans/2026A/1?base=2000-01-01T00:00:00.000Z", json("DELETE", c));
    expect(stale.status).toBe(409);
    expect(await list(c)).toHaveLength(1);
    const ok = await call(`/api/plans/2026A/1?base=${first.updatedAt}`, json("DELETE", c));
    expect(ok.status).toBe(204);
    expect(await list(c)).toEqual([]);
  });

  it("a delete with an empty base means there is no plan, so it passes when none is stored", async () => {
    const c = await signInAs("ann@icu.ac.jp", "student");
    expect((await call("/api/plans/2026A/1?base=", json("DELETE", c))).status).toBe(204);
    await put(c, "2026A", 1, { name: "A", courseIds: GOOD });
    expect((await call("/api/plans/2026A/1?base=", json("DELETE", c))).status).toBe(409);
  });
});

describe("a page that belongs to another account", () => {
  it("is refused for reads and writes", async () => {
    const cookie = await signInAs("mine@icu.ac.jp", "student");
    const other = { "x-plan-user": "999999" };
    const read = await call("/api/plans", { headers: { cookie, ...other } });
    expect(read.status).toBe(403);
    expect(await read.json()).toEqual({ error: "other_account" });
    const body = { name: "", courseIds: ["30001"] };
    expect((await call("/api/plans/2026A/1", json("PUT", cookie, body, other))).status).toBe(403);
    expect(
      (await call("/api/plans/2026A/1", json("DELETE", cookie, undefined, other))).status,
    ).toBe(403);
    expect(await list(cookie)).toEqual([]);
  });
});

describe("terms older than seven academic years", () => {
  const year = 2026; // the fixture catalog is of this year
  const body = { name: "", courseIds: ["30001"] };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${year}-10-01T03:00:00Z`) });
  });
  afterEach(() => vi.useRealTimers());

  it("refuses to save them, or a term far ahead", async () => {
    const cookie = await signInAs("old@icu.ac.jp", "student");
    for (const term of [`${year - 7}A`, `${year + 8}S`]) {
      const res = await put(cookie, term, 1, body);
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({ error: "obsolete_term" });
    }
    expect(await list(cookie)).toEqual([]);
  });

  it("deletes stored ones when the plans are read", async () => {
    const cookie = await signInAs("purge@icu.ac.jp", "student");
    expect((await put(cookie, `${year}A`, 1, body)).status).toBe(200);
    await db
      .prepare("UPDATE plans SET term = ?1 WHERE term = ?2")
      .bind(`${year - 7}A`, `${year}A`)
      .run();
    expect((await list(cookie)).map((p) => p.term)).not.toContain(`${year - 7}A`);
    expect(
      (
        await db
          .prepare("SELECT COUNT(*) AS n FROM plans WHERE term = ?")
          .bind(`${year - 7}A`)
          .first<{ n: number }>()
      )?.n,
    ).toBe(0);
  });
});
