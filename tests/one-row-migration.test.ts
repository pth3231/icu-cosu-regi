// Migration 0009 on a database the released code filled, with that code still running against it.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as plans from "../src/db/plans";
import * as records from "../src/db/records";
import type { Entry } from "../src/records/rules";
import { createTestDb, migrate } from "./helpers/db";
import * as oldPlans from "./helpers/previous-release/plans";
import * as oldRecords from "./helpers/previous-release/records";

let db: D1Database;
let dispose: () => Promise<void>;

const ANN = 1;
const BOB = 2;
const entry = (code: string, over: Partial<Entry> = {}): Entry => ({
  code,
  title: "Sample course",
  credits: 3,
  creditsCounted: true,
  result: "passed",
  ...over,
});
// What is easy to damage on the way: thirds, quotes, other scripts, an order that is not sorted.
const COURSES = ["30009", "30001", "30005"];
const ENTRIES = [
  entry("A1", { credits: 1 / 3, title: 'Quotes " and \\ and \n', creditsCounted: false }),
  entry("A2", { credits: 10 / 3, title: "日本語 𠮷", result: "not_passed" }),
  entry("A3", { credits: 2 / 3 }),
  entry("A4", { credits: 0 }),
  entry("A5", { credits: 1.25 }),
];
const count = async (table: string) =>
  Number(await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first("n"));
/** Both versions of the code see the same data, down to the save times. */
const everything = async (userId: number) => {
  const seen = {
    plans: await plans.listPlans(db, userId),
    records: await records.listRecords(db, userId),
  };
  expect(await oldPlans.listPlans(db, userId)).toEqual(seen.plans);
  expect(await oldRecords.listRecords(db, userId)).toEqual(seen.records);
  return seen;
};

beforeEach(async () => {
  ({ db, dispose } = await createTestDb(8));
  for (const id of [ANN, BOB]) {
    await db
      .prepare("INSERT INTO users (id, email, google_sub) VALUES (?1, 'u' || ?1, 's' || ?1)")
      .bind(id)
      .run();
    await oldPlans.savePlan(db, id, "2026A", 1, "Main", COURSES, 2);
    await oldPlans.savePlan(db, id, "2026A", 2, "Empty", [], null);
    await oldPlans.savePlan(db, id, "2026W", 1, "", ["40001"], null);
    await oldRecords.saveTerm(db, id, "2025S", ENTRIES);
    await oldRecords.saveTerm(db, id, "other", [entry("TRANSFER-1")]);
  }
});
afterEach(() => dispose());

describe("the migration", () => {
  it("keeps every plan and record, and the old rows", async () => {
    const before = [ANN, BOB].map(async (id) => ({
      plans: await oldPlans.listPlans(db, id),
      records: await oldRecords.listRecords(db, id),
    }));
    const expected = await Promise.all(before);
    expect(expected[0]?.plans[0]).toMatchObject({ courseIds: COURSES, position: 2 });
    expect(expected[0]?.records[0]?.entries).toEqual(ENTRIES);
    await migrate(db, 9, 9);
    expect(await everything(ANN)).toEqual(expected[0]);
    expect(await everything(BOB)).toEqual(expected[1]);
    expect(await count("plan_courses_old")).toBe(8);
    expect(await count("records_old")).toBe(12);
  });

  it("works on an empty database", async () => {
    await db.prepare("DELETE FROM users").run();
    await migrate(db, 9, 9);
    expect(await everything(ANN)).toEqual({ plans: [], records: [] });
  });
});

describe("the released code, between the migration and the deploy or after a rollback", () => {
  beforeEach(() => migrate(db, 9, 9));

  it("saves over a plan and a term, and adds new ones", async () => {
    const bob = await everything(BOB);
    await oldPlans.savePlan(db, ANN, "2026A", 1, "Changed", ["30005", "30002"], null);
    await oldPlans.savePlan(db, ANN, "2026A", 3, "New", COURSES, 3);
    await oldPlans.savePlan(db, ANN, "2026W", 1, "Emptied", [], null);
    await oldRecords.saveTerm(db, ANN, "2025S", ENTRIES.slice(1, 3));
    await oldRecords.saveTerm(db, ANN, "2025A", ENTRIES);
    const now = await everything(ANN);
    expect(now.plans).toMatchObject([
      { term: "2026A", slot: 1, name: "Changed", courseIds: ["30005", "30002"], position: 2 },
      { slot: 2, courseIds: [] },
      { slot: 3, name: "New", courseIds: COURSES, position: 3 },
      { term: "2026W", name: "Emptied", courseIds: [] },
    ]);
    expect(now.records).toMatchObject([
      { term: "2025S", entries: ENTRIES.slice(1, 3) },
      { term: "2025A", entries: ENTRIES },
      { term: "other", entries: [entry("TRANSFER-1")] },
    ]);
    expect(await everything(BOB)).toEqual(bob);
  });

  it("deletes a plan, a term and old plans, and they stay deleted", async () => {
    await oldPlans.deletePlan(db, ANN, "2026A", 1);
    await oldRecords.deleteTerm(db, ANN, "2025S");
    const now = await everything(ANN);
    expect(now.plans.map((p) => `${p.term}/${p.slot}`)).toEqual(["2026A/2", "2026W/1"]);
    expect(now.records.map((t) => t.term)).toEqual(["other"]);
    await oldPlans.purgePlansBefore(db, ANN, "2027");
    expect((await everything(ANN)).plans).toEqual([]);
    expect((await everything(BOB)).plans).toHaveLength(3);
  });

  it("reads and replaces what the new code saved", async () => {
    const [plan] = await plans.listPlans(db, ANN);
    const base = (await records.listRecords(db, ANN))[0]?.updatedAt ?? "";
    const ids = ["30007", "30002"];
    await plans.savePlan(db, ANN, "2026A", 1, "By new code", ids, null, plan?.updatedAt);
    await records.saveTerm(db, ANN, "2025S", [entry("N1", { credits: 1 / 3 })], base);
    await records.saveTerm(db, ANN, "2024S", ENTRIES, "");
    const now = await everything(ANN);
    expect(now.plans[0]).toMatchObject({ name: "By new code", courseIds: ids, position: 2 });
    expect(now.records.map((t) => t.entries.length)).toEqual([5, 1, 1]);
    await oldPlans.savePlan(db, ANN, "2026A", 1, "By old code", ["30001"], null);
    await oldRecords.saveTerm(db, ANN, "2025S", ENTRIES);
    const last = await everything(ANN);
    expect(last.plans[0]).toMatchObject({ name: "By old code", courseIds: ["30001"] });
    expect(last.records[1]?.entries).toEqual(ENTRIES);
  });
});

describe("deleting an account after the migration", () => {
  it("leaves nothing of it, in the old tables too, and keeps the others", async () => {
    await migrate(db, 9, 9);
    const bob = await everything(BOB);
    await db.prepare("DELETE FROM users WHERE id = ?").bind(ANN).run();
    for (const table of ["plans", "plan_courses", "plan_courses_old"])
      expect(await db.prepare(`SELECT 1 FROM ${table} WHERE user_id = 1`).first()).toBeNull();
    for (const table of ["record_terms", "records", "records_old"])
      expect(await db.prepare(`SELECT 1 FROM ${table} WHERE user_id = 1`).first()).toBeNull();
    expect(await everything(BOB)).toEqual(bob);
    expect(await count("plan_courses_old")).toBe(4);
  });
});
