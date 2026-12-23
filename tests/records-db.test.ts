import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { purgePlansBefore, savePlan } from "../src/db/plans";
import { deleteTerm, listRecords, saveTerm } from "../src/db/records";
import type { Entry } from "../src/records/rules";
import { createTestDb } from "./helpers/db";

let db: D1Database;
let dispose: () => Promise<void>;

const entry = (over: Partial<Entry> = {}): Entry => ({
  code: "GEX001",
  title: "Sample course",
  credits: 3,
  creditsCounted: true,
  result: "passed",
  ...over,
});
const addUser = (id: number) =>
  db
    .prepare("INSERT INTO users (id, email, google_sub) VALUES (?, ?, ?)")
    .bind(id, `u${id}@icu.ac.jp`, `sub-${id}`)
    .run();
const count = async (table: string) =>
  (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n;
const saved = async (userId: number) =>
  (await listRecords(db, userId)).map(({ term, entries }) => ({ term, entries }));

beforeAll(async () => {
  ({ db, dispose } = await createTestDb());
});
afterAll(() => dispose());
beforeEach(async () => {
  await db.prepare("DELETE FROM users").run();
  await addUser(1);
  await addUser(2);
});

describe("the tables", () => {
  const addTerm = (term: string) =>
    db.prepare("INSERT INTO record_terms VALUES (1, ?, '2026-01-01T00:00:00.000Z')").bind(term);
  const addRow = (over: Record<string, string | number> = {}) => {
    const row = { code: "GEX001", title: "A", credits: 3, counted: 1, result: "passed", ...over };
    return db
      .prepare("INSERT INTO records VALUES (1, '2025S', ?, ?, ?, ?, ?)")
      .bind(row.code, row.title, row.credits, row.counted, row.result);
  };

  it.each(["2025S", "2100W", "other"])("take the term %s", async (term) => {
    await addTerm(term).run();
    expect(await count("record_terms")).toBe(1);
  });

  it.each(["", "2025", "2025X", "2025s", "1999S", "2025SS", "Other"])(
    "refuse the term %j",
    async (term) => {
      await expect(addTerm(term).run()).rejects.toThrow(/CHECK/);
    },
  );

  it.each([
    ["an empty code", { code: "" }],
    ["a code of 17 characters", { code: "x".repeat(17) }],
    ["an empty title", { title: "" }],
    ["a title of 201 characters", { title: "x".repeat(201) }],
    ["negative credits", { credits: -1 }],
    ["credits over 30", { credits: 30.5 }],
    ["credits that are not a number", { credits: "abc" }],
    ["a counted flag of 2", { counted: 2 }],
    ["a grade", { result: "A" }],
  ])("refuse %s", async (_, over) => {
    await addTerm("2025S").run();
    await expect(addRow(over).run()).rejects.toThrow(/CHECK/);
    await addRow({ code: "x".repeat(16), title: "𠮷".repeat(200), credits: 30 }).run();
  });

  it("refuse a code used twice in a term, and a course without its term", async () => {
    await expect(addRow().run()).rejects.toThrow(/FOREIGN KEY/);
    await addTerm("2025S").run();
    await addRow().run();
    await expect(addRow({ title: "B" }).run()).rejects.toThrow(/UNIQUE/);
  });
});

describe("saveTerm and listRecords", () => {
  it("give back what was saved: terms oldest first, other last, courses by code", async () => {
    const b = entry({ code: "GEX002", credits: 1 / 3, creditsCounted: false });
    const a = entry({ result: "not_passed" });
    for (const term of ["other", "2025W", "2026S", "2025A", "2025S"]) {
      await saveTerm(db, 1, term, [b, a]);
    }
    expect(await saved(1)).toEqual(
      ["2025S", "2025A", "2025W", "2026S", "other"].map((term) => ({ term, entries: [a, b] })),
    );
  });

  it("replace the term, and only that term of that user", async () => {
    await saveTerm(db, 1, "2025S", [entry(), entry({ code: "GEX002" })]);
    await saveTerm(db, 1, "2025A", [entry()]);
    await saveTerm(db, 2, "2025S", [entry({ title: "Theirs" })]);
    await saveTerm(db, 1, "2025S", [entry({ code: "GEX003" })]);
    expect(await saved(1)).toEqual([
      { term: "2025S", entries: [entry({ code: "GEX003" })] },
      { term: "2025A", entries: [entry()] },
    ]);
    expect(await saved(2)).toEqual([{ term: "2025S", entries: [entry({ title: "Theirs" })] }]);
  });

  it("change nothing when one course is refused", async () => {
    await saveTerm(db, 1, "2025S", [entry()]);
    const before = await listRecords(db, 1);
    const twice = [entry({ code: "GEX002" }), entry({ code: "GEX002" })];
    await expect(saveTerm(db, 1, "2025S", twice)).rejects.toThrow();
    await expect(saveTerm(db, 1, "2025A", twice)).rejects.toThrow();
    expect(await listRecords(db, 1)).toEqual(before);
  });
});

describe("deleting", () => {
  it("removes one term of one user", async () => {
    await saveTerm(db, 1, "2025S", [entry()]);
    await saveTerm(db, 1, "2025A", [entry()]);
    await saveTerm(db, 2, "2025S", [entry()]);
    await deleteTerm(db, 1, "2025S");
    expect((await saved(1)).map((t) => t.term)).toEqual(["2025A"]);
    expect((await saved(2)).map((t) => t.term)).toEqual(["2025S"]);
    expect(await count("records")).toBe(2);
  });

  it("an account removes all its records", async () => {
    await saveTerm(db, 1, "2025S", [entry()]);
    await saveTerm(db, 2, "2025S", [entry()]);
    await db.prepare("DELETE FROM users WHERE id = 1").run();
    expect(await count("record_terms")).toBe(1);
    expect(await count("records")).toBe(1);
  });

  it("old plans leaves a 2015 record", async () => {
    await savePlan(db, 1, "2015S", 1, "", ["10001"], null);
    await saveTerm(db, 1, "2015S", [entry()]);
    await purgePlansBefore(db, 1, "2020");
    expect(await count("plans")).toBe(0);
    expect(await saved(1)).toEqual([{ term: "2015S", entries: [entry()] }]);
  });
});
