import type { Catalog, Course } from "../../src/timetable/catalog.ts";

export type FieldChange = { field: keyof Course; before: unknown; after: unknown };
export type Diff = {
  added: Course[];
  removed: Course[];
  changed: { id: string; code: string; title: string; changes: FieldChange[] }[];
  unchanged: number;
};

/** What differs between the last good catalog of a term and the new one. `prev` null means a first run. */
export function diffCatalogs(prev: Catalog | null, next: Catalog): Diff {
  const before = new Map((prev?.courses ?? []).map((c) => [c.id, c]));
  const after = new Map(next.courses.map((c) => [c.id, c]));
  const diff: Diff = { added: [], removed: [], changed: [], unchanged: 0 };
  for (const c of next.courses) {
    const old = before.get(c.id);
    if (!old) {
      diff.added.push(c);
      continue;
    }
    const fields = new Set([...Object.keys(old), ...Object.keys(c)] as (keyof Course)[]);
    const changes = [...fields]
      .filter((f) => JSON.stringify(old[f]) !== JSON.stringify(c[f]))
      .map((field) => ({ field, before: old[field], after: c[field] }));
    if (changes.length) diff.changed.push({ id: c.id, code: c.code, title: c.title, changes });
    else diff.unchanged++;
  }
  diff.removed = [...before.values()].filter((c) => !after.has(c.id));
  return diff;
}
