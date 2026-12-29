import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { purgePlansBefore, savePlan } from "../src/db/plans";
import * as records from "../src/db/records";
import { type Entry, MAX_TERMS } from "../src/records/rules";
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
const { listRecords } = records;
const baseOf = async (userId: number, term: string) =>
  (await listRecords(db, userId)).find((t) => t.term === term)?.updatedAt ?? "";
/** Saves and deletes on top of what is stored. */
const saveTerm = async (userId: number, term: string, entries: Entry[]) =>
  records.saveTerm(db, userId, term, entries, await baseOf(userId, term));
const deleteTerm = async (userId: number, term: string) =>
  records.deleteTerm(db, userId, term, await baseOf(userId, term));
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

describe("the table", () => {
  const addTerm = (term: string, entries = "[]") =>
    db
      .prepare(
        "INSERT INTO record_terms (user_id, term, updated_at, entries) VALUES (1, ?, 'x', ?)",
      )
      .bind(term, entries);

  it.each(["2025S", "2100W", "other"])("takes the term %s", async (term) => {
    await addTerm(term).run();
    expect(await count("record_terms")).toBe(1);
  });

  it.each(["", "2025", "2025X", "2025s", "1999S", "2025SS", "Other"])(
    "refuses the term %j",
    async (term) => {
      await expect(addTerm(term).run()).rejects.toThrow(/CHECK/);
    },
  );

  it.each(["", "[", "{}", "1"])("refuses courses that are not a JSON list: %j", async (text) => {
    await expect(addTerm("2025S", text).run()).rejects.toThrow(/CHECK|malformed JSON/);
  });
});

describe("saveTerm and listRecords", () => {
  it("give back what was saved: terms oldest first, other last, courses by code", async () => {
    const b = entry({ code: "GEX002", credits: 1 / 3, creditsCounted: false });
    const a = entry({ result: "not_passed" });
    for (const term of ["other", "2025W", "2026S", "2025A", "2025S"]) {
      await saveTerm(1, term, [b, a]);
    }
    expect(await saved(1)).toEqual(
      ["2025S", "2025A", "2025W", "2026S", "other"].map((term) => ({ term, entries: [a, b] })),
    );
  });

  it("replace the term, and only that term of that user", async () => {
    await saveTerm(1, "2025S", [entry(), entry({ code: "GEX002" })]);
    await saveTerm(1, "2025A", [entry()]);
    await saveTerm(2, "2025S", [entry({ title: "Theirs" })]);
    await saveTerm(1, "2025S", [entry({ code: "GEX003" })]);
    expect(await saved(1)).toEqual([
      { term: "2025S", entries: [entry({ code: "GEX003" })] },
      { term: "2025A", entries: [entry()] },
    ]);
    expect(await saved(2)).toEqual([{ term: "2025S", entries: [entry({ title: "Theirs" })] }]);
  });

  it("write nothing on a base that is not the stored copy", async () => {
    await saveTerm(1, "2025S", [entry()]);
    const before = await listRecords(db, 1);
    for (const base of ["", "2020-01-01T00:00:00.000Z"]) {
      expect(await records.saveTerm(db, 1, "2025S", [entry({ title: "B" })], base)).toBe(false);
      expect(await records.deleteTerm(db, 1, "2025S", base)).toBe(false);
    }
    expect(await records.saveTerm(db, 1, "2025A", [entry()], before[0]?.updatedAt ?? "")).toBe(
      false,
    );
    expect(await listRecords(db, 1)).toEqual(before);
  });

  it("let one of two saves at once through, with a new save time each round", async () => {
    let base = "";
    for (let round = 0; round < 10; round++) {
      const both = ["A", "B"].map((title) =>
        records.saveTerm(db, 1, "2025S", [entry({ title })], base),
      );
      expect((await Promise.all(both)).sort()).toEqual([false, true]);
      const now = await baseOf(1, "2025S");
      expect(now > base).toBe(true);
      base = now;
    }
  });

  it("stop at the term limit when many terms arrive at once, per user", async () => {
    const terms = Array.from({ length: MAX_TERMS + 5 }, (_, n) => `${2000 + n}S`);
    const all = await Promise.all(
      terms.map((term) => records.saveTerm(db, 1, term, [entry()], "")),
    );
    expect(all.filter(Boolean)).toHaveLength(MAX_TERMS);
    expect(await saved(1)).toHaveLength(MAX_TERMS);
    expect(await saveTerm(2, "2025S", [entry()])).toBe(true);
  });
});

describe("deleting", () => {
  it("removes one term of one user", async () => {
    await saveTerm(1, "2025S", [entry()]);
    await saveTerm(1, "2025A", [entry()]);
    await saveTerm(2, "2025S", [entry()]);
    await deleteTerm(1, "2025S");
    expect((await saved(1)).map((t) => t.term)).toEqual(["2025A"]);
    expect((await saved(2)).map((t) => t.term)).toEqual(["2025S"]);
  });

  it("an account removes all its records", async () => {
    await saveTerm(1, "2025S", [entry()]);
    await saveTerm(2, "2025S", [entry()]);
    await db.prepare("DELETE FROM users WHERE id = 1").run();
    expect(await count("record_terms")).toBe(1);
  });

  it("old plans leaves a 2015 record", async () => {
    await savePlan(db, 1, "2015S", 1, "", ["10001"], null);
    await saveTerm(1, "2015S", [entry()]);
    await purgePlansBefore(db, 1, "2020");
    expect(await count("plans")).toBe(0);
    expect(await saved(1)).toEqual([{ term: "2015S", entries: [entry()] }]);
  });
});
