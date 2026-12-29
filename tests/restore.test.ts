// The restore in docs/ideas/3-auth-and-deployment.md, with the real commands on two local databases.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { deleteRules, saveRules } from "../src/db/grad-rules";
import { listPlans, savePlan } from "../src/db/plans";
import { listRecords, saveTerm } from "../src/db/records";
import * as released from "./helpers/previous-release/plans";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "restore-"));
  for (const name of ["live", "fresh"]) {
    mkdirSync(join(dir, name));
    const db = { binding: "DB", database_name: name, database_id: name };
    writeFileSync(
      join(dir, name, "wrangler.json"),
      JSON.stringify({
        name,
        compatibility_date: "2026-12-01",
        d1_databases: [{ ...db, migrations_dir: resolve("migrations") }],
      }),
    );
  }
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const d1 = (name: string, ...args: string[]) =>
  execFileSync("npx", ["wrangler", "d1", ...args, "--local", "--cwd", join(dir, name)], {
    encoding: "utf8",
    stdio: "pipe",
  });

/** Runs `use` on the database the commands above keep in this folder. */
async function open<T>(name: string, use: (db: D1Database) => Promise<T>): Promise<T> {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: join(dir, name, "wrangler.json"),
    persist: { path: join(dir, name, ".wrangler/state/v3") },
  });
  try {
    return await use(proxy.env.DB);
  } finally {
    await proxy.dispose();
  }
}

/** Every row of every table and view, and what each is made of. Not the counter of d1_migrations. */
async function contents(db: D1Database) {
  const { results } = await db
    .prepare(
      "SELECT name, sql FROM sqlite_schema WHERE name NOT GLOB '_cf_*' AND name <> 'sqlite_sequence' AND sql <> '' ORDER BY name",
    )
    .all<{ name: string; sql: string }>();
  const rows: Record<string, unknown[]> = {};
  for (const { name, sql } of results)
    if (/^CREATE (TABLE|VIEW)/.test(sql))
      rows[name] = (await db.prepare(`SELECT * FROM "${name}"`).all()).results;
  return { schema: results, rows };
}

it("brings back every row, and both releases can go on", { timeout: 60_000 }, async () => {
  d1("live", "migrations", "apply", "DB");
  const before = await open("live", async (db) => {
    await db.batch(
      [
        "INSERT INTO users (id, email, google_sub) VALUES (1, 'a', 'a'), (2, 'b', 'b')",
        // Ids are random: a reply can come before its comment in the export.
        "INSERT INTO posts (id, author_id, course_code, instructor, depth, body) VALUES (9, 1, 'A1', 'B', 0, 'Why?')",
        "INSERT INTO posts (id, author_id, course_code, instructor, depth, parent_id, parent_depth, body) VALUES (5, 2, 'A1', 'B', 1, 9, 0, 'So.')",
        "INSERT INTO post_flags VALUES (5, 1, 'other', NULL)",
        "INSERT INTO professor_requests (user_id, note) VALUES (2, 'It''s' || char(13, 10) || 'CREATE VIEW')",
      ].map((sql) => db.prepare(sql)),
    );
    await savePlan(db, 1, "2026A", 1, "日本語 ' \"", ["30009", "30001"], 2);
    const entry = { creditsCounted: false, result: "not_passed" as const };
    await saveTerm(
      db,
      1,
      "2025S",
      [{ ...entry, code: "A1", title: 'Quotes " \\', credits: 1 / 3 }],
      "",
    );
    // The migration adds the rules of 2025 and 2026. The admin's changes to them must come back.
    await saveRules(db, 2025, '{"edited":true}', "https://example.com/rules");
    await deleteRules(db, 2026);
    await db.batch(
      [
        "INSERT INTO plan_courses_old VALUES (1, '2026A', 1, '30001')",
        "INSERT INTO records_old VALUES (1, '2025S', 'A1', 'Old', 2.5, 1, 'passed')",
      ].map((sql) => db.prepare(sql)),
    );
    return contents(db);
  });
  expect(before.rows.plan_courses).toHaveLength(2);
  expect(before.rows.records).toHaveLength(1);
  expect(before.rows.posts).toHaveLength(2);

  const file = join(dir, "backup.sql");
  d1("live", "export", "DB", "--no-schema", "--output", file);
  d1("fresh", "migrations", "apply", "DB");
  d1("fresh", "execute", "DB", "--command", "DELETE FROM d1_migrations; DELETE FROM grad_rules");
  d1("fresh", "execute", "DB", "--file", file);

  expect(d1("fresh", "migrations", "list", "DB")).toContain("No migrations to apply");
  await open("fresh", async (db) => {
    expect(await contents(db)).toEqual(before);
    await db.prepare("INSERT INTO d1_migrations (name) VALUES ('the next one')").run();
    await released.savePlan(db, 1, "2026A", 1, "By old code", ["30005"], null);
    expect((await listPlans(db, 1))[0]).toMatchObject({ courseIds: ["30005"], position: 2 });
    expect((await listRecords(db, 1))[0]?.entries[0]?.credits).toBe(1 / 3);
  });
});
