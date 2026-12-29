export type RuleRow = { entryYear: number; body: string; sourceUrl: string; updatedAt: string };

/** The graduation rules of every entry year, oldest year first. */
export async function listRules(db: D1Database): Promise<RuleRow[]> {
  const { results } = await db
    .prepare(
      `SELECT entry_year AS entryYear, body, source_url AS sourceUrl, updated_at AS updatedAt
       FROM grad_rules ORDER BY entry_year`,
    )
    .all<RuleRow>();
  return results;
}

/** Creates or replaces the rules of one entry year. Check the body with `parseRules` first. */
export async function saveRules(db: D1Database, year: number, body: string, sourceUrl: string) {
  await db
    .prepare(
      `INSERT INTO grad_rules (entry_year, body, source_url) VALUES (?, ?, ?)
       ON CONFLICT (entry_year) DO UPDATE
       SET body = excluded.body, source_url = excluded.source_url, updated_at = datetime('now')`,
    )
    .bind(year, body, sourceUrl)
    .run();
}

/** Deletes the rules of one entry year. False when there were none. */
export async function deleteRules(db: D1Database, year: number): Promise<boolean> {
  const { meta } = await db.prepare("DELETE FROM grad_rules WHERE entry_year = ?").bind(year).run();
  return meta.changes > 0;
}
