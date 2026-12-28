import { readdirSync, readFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";

const files = readdirSync("migrations")
  .filter((f) => f.endsWith(".sql"))
  .sort();

/** Applies the migrations numbered `from` to `to`, each one whole or not at all, as a deploy does. */
export async function migrate(db: D1Database, from = 1, to = Number.POSITIVE_INFINITY) {
  for (const file of files.filter((f) => parseInt(f, 10) >= from && parseInt(f, 10) <= to)) {
    // D1 runs one statement at a time: strip comments, split on ";" (not on the one inside a trigger).
    const sql = readFileSync(`migrations/${file}`, "utf8").replace(/--.*$/gm, "");
    const statements = sql
      .split(/;(?!\s*END\b)/)
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    await db.batch(statements.map((s) => db.prepare(s)));
  }
}

/** The write limit of wrangler.jsonc, never reached. */
export const noLimit: RateLimit = { limit: async () => ({ success: true }) };

// A real local D1 (workerd) with every migration applied, or those up to `last`. Call dispose() when done.
export async function createTestDb(last?: number) {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({ persist: false });
  const db = proxy.env.DB;
  await migrate(db, 1, last);
  return { db, dispose: () => proxy.dispose() };
}
