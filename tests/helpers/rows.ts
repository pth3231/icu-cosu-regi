export type Use = { requests: number; read: number; written: number };

/** Counts what D1 reports for every statement. `raw`, `exec` and the rest are missing on purpose: using one fails loudly instead of going uncounted. */
export function countRows(db: D1Database, use: Use): D1Database {
  const real = new WeakMap<object, D1PreparedStatement>();
  const add = <T>(r: D1Result<T>) => {
    use.read += r.meta.rows_read;
    use.written += r.meta.rows_written;
    return r;
  };
  const wrap = (s: D1PreparedStatement) => {
    const counted = {
      bind: (...values: unknown[]) => wrap(s.bind(...values)),
      all: async () => add(await s.all()),
      run: async () => add(await s.run()),
      first: async (column?: string) => {
        const row = add(await s.all<Record<string, unknown>>()).results[0];
        return row === undefined ? null : column ? row[column] : row;
      },
    } as unknown as D1PreparedStatement;
    real.set(counted, s);
    return counted;
  };
  return {
    prepare: (sql: string) => wrap(db.prepare(sql)),
    batch: async (list: D1PreparedStatement[]) =>
      (await db.batch(list.map((s) => real.get(s) as D1PreparedStatement))).map(add),
  } as unknown as D1Database;
}
