import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { deleteRules, listRules, type RuleRow, saveRules } from "../src/db/grad-rules";
import { parseRules } from "../src/grad/rules";
import { createTestDb } from "./helpers/db";

let db: D1Database;
let dispose: () => Promise<void>;
let seeded: RuleRow[];

const SOURCE = "https://example.com/rules";
const saved = async () =>
  (await listRules(db)).map(({ entryYear, body, sourceUrl }) => [entryYear, body, sourceUrl]);

beforeAll(async () => {
  ({ db, dispose } = await createTestDb());
  seeded = await listRules(db);
});
afterAll(() => dispose());
beforeEach(async () => {
  await db.prepare("DELETE FROM grad_rules").run();
});

describe("the seeded rules", () => {
  it("are 2025 and 2026, with the same rules and an https source", () => {
    expect(seeded.map((r) => r.entryYear)).toEqual([2025, 2026]);
    expect(seeded[1]?.body).toBe(seeded[0]?.body);
    for (const r of seeded) {
      expect(r.sourceUrl).toBe("https://www.icu.ac.jp/en/academics/undergraduate/requirements/");
      expect(r.updatedAt).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
    }
  });

  it("pass the rule checks and hold the published numbers", () => {
    expect(seeded).toHaveLength(2);
    for (const { body } of seeded) {
      const r = parseRules(body);
      if (!r.ok) throw new Error(r.errors.join("\n"));
      const { rules } = r;
      expect(rules.total).toBe(130);
      expect(rules.required).toEqual(["GEX001"]);
      expect(rules.thesis).toEqual(["STH391"]);
      expect(rules.lines.map((l) => [l.id, l.min])).toEqual([["pe", 2]]);
      expect(rules.tracks.map((t) => [t.id, t.lines.map((l) => [l.id, l.min])])).toEqual([
        [
          "ela3",
          [
            ["ela", 22],
            ["ge", 18],
          ],
        ],
        [
          "jlp35",
          [
            ["jlp", 35],
            ["ge", 12],
          ],
        ],
        ["other", []],
      ]);
      const lines = [...rules.lines, ...rules.tracks.flatMap((t) => t.lines)];
      const ge = ["GEN", "GES", "GEH", "GEX", "GEL"];
      expect(lines.map((l) => l.match.prefixes)).toEqual([["HPE"], ["ELA"], ge, ["JLP"], ge]);
      expect(lines.flatMap((l) => l.match.codes)).toEqual([]);
      expect(rules.foundation).toEqual({ min: 18, codes: [] });
      const first = { foundation: 6, area: 21, thesis: 9 };
      expect(rules.patterns).toEqual({
        single: [first],
        majorMinor: [first, { foundation: 6, area: 15, thesis: 0 }],
        double: [first, { foundation: 6, area: 30, thesis: 0 }],
      });
      expect(rules.majors).toHaveLength(31);
    }
  });
});

describe("the table", () => {
  it.each([
    ["the first year", 2008, "{}", SOURCE],
    ["the last year", 2100, "{}", SOURCE],
    ["a body of 65536 characters", 2025, `"${"x".repeat(65534)}"`, SOURCE],
    ["text that is not ASCII", 2025, '{"name":"教養学部 é 😀; -- \'x\'"}', SOURCE],
    ["a source of 300 characters", 2025, "{}", SOURCE.padEnd(300, "x")],
  ])("takes %s", async (_, year, body, source) => {
    await saveRules(db, year, body, source);
    expect(await saved()).toEqual([[year, body, source]]);
  });

  it.each([
    ["the year 2007", 2007, "{}", SOURCE],
    ["the year 2101", 2101, "{}", SOURCE],
    ["a body that is not JSON", 2025, "{total:130}", SOURCE],
    ["an empty body", 2025, "", SOURCE],
    ["a body of 65537 characters", 2025, `"${"x".repeat(65535)}"`, SOURCE],
    ["an http source", 2025, "{}", "http://example.com/rules"],
    ["a script as source", 2025, "{}", "javascript:alert('https://')"],
    ["an empty source", 2025, "{}", ""],
    ["a source of 301 characters", 2025, "{}", SOURCE.padEnd(301, "x")],
  ])("refuses %s, new or as a change", async (_, year, body, source) => {
    await expect(saveRules(db, year, body, source)).rejects.toThrow(/CHECK/);
    expect(await saved()).toEqual([]);
    await saveRules(db, 2025, "{}", SOURCE);
    await expect(saveRules(db, year, body, source)).rejects.toThrow(/CHECK/);
    expect(await saved()).toEqual([[2025, "{}", SOURCE]]);
  });

  // NaN reaches the database as NULL, which a plain integer key replaces with the next free year.
  it.each([2025.5, Number.NaN])("refuses the year %s, and adds no other year", async (year) => {
    await saveRules(db, 2026, "{}", SOURCE);
    await expect(saveRules(db, year, "{}", SOURCE)).rejects.toThrow(/constraint/i);
    expect(await saved()).toEqual([[2026, "{}", SOURCE]]);
  });
});

describe("saveRules, listRules and deleteRules", () => {
  it("list the years in order", async () => {
    for (const year of [2026, 2024, 2025]) await saveRules(db, year, "{}", SOURCE);
    expect((await listRules(db)).map((r) => r.entryYear)).toEqual([2024, 2025, 2026]);
  });

  it("replace one year and its date, and leave the others", async () => {
    await saveRules(db, 2025, '{"a":1}', SOURCE);
    await saveRules(db, 2026, '{"a":1}', SOURCE);
    await db.prepare("UPDATE grad_rules SET updated_at = '2020-01-01 00:00:00'").run();
    await saveRules(db, 2025, '{"a":2}', `${SOURCE}/new`);
    expect(await saved()).toEqual([
      [2025, '{"a":2}', `${SOURCE}/new`],
      [2026, '{"a":1}', SOURCE],
    ]);
    const [changed, other] = await listRules(db);
    expect(changed?.updatedAt).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
    expect(changed?.updatedAt).not.toBe("2020-01-01 00:00:00");
    expect(other?.updatedAt).toBe("2020-01-01 00:00:00");
  });

  it("delete one year, and say whether there was one", async () => {
    await saveRules(db, 2025, "{}", SOURCE);
    await saveRules(db, 2026, "{}", SOURCE);
    expect(await deleteRules(db, 2025)).toBe(true);
    expect(await deleteRules(db, 2025)).toBe(false);
    expect(await saved()).toEqual([[2026, "{}", SOURCE]]);
  });
});
