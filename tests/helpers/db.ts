import { readdirSync, readFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";

// A real local D1 (workerd) with every migration applied. Call dispose() when done.
export async function createTestDb() {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({ persist: false });
  const db = proxy.env.DB;
  const files = readdirSync("migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    // D1 runs one statement at a time: strip comments, split on ";".
    const sql = readFileSync(`migrations/${file}`, "utf8").replace(/--.*$/gm, "");
    const statements = sql
      .split(";")
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    await db.batch(statements.map((s) => db.prepare(s)));
  }
  return { db, dispose: () => proxy.dispose() };
}
