// Decides whether a freshly scraped catalog may be published. One bad gate rejects the run.
import { type Catalog, validateCatalog } from "../../src/timetable/catalog";
import { parseSlot } from "../../src/timetable/schedule";
import { diffCatalogs } from "./diff";

export const LIMITS = { minKeepRatio: 0.7, maxChangedRatio: 0.4, maxRemoved: 25 };

export type Level = "pass" | "review" | "fail";
export type GateResult = { gate: string; term: string; level: Level; detail: string };
export type Verdict = "publish" | "review" | "reject" | "unchanged";

// Patterns that would mean personal data or page markup leaked into the catalog.
// Matches are counted, never shown, because the match itself might be personal.
export const PERSONAL: [string, RegExp][] = [
  ["login line", /login\s*id/i],
  ["student id", /\bc\d{6}[a-z]\b/i],
  ["email address", /[\w.+-]+@[\w-]+\.[\w.-]+/],
  ["markup leftover", /lbl_|__VIEWSTATE/i],
];

function termGates(prev: Catalog | undefined, next: Catalog): GateResult[] {
  const r = (gate: string, level: Level, detail: string): GateResult => ({
    gate,
    term: next.term,
    level,
    detail,
  });
  const out: GateResult[] = [];

  const v = validateCatalog(next);
  out.push(r("format", v.ok ? "pass" : "fail", v.ok ? "valid" : `${v.errors.length} problems`));
  out.push(
    next.courses.length > 0
      ? r("not-empty", "pass", `${next.courses.length} courses`)
      : r("not-empty", "fail", "no courses"),
  );

  const ids = new Set<string>();
  const dup = next.courses.filter((c) => (ids.has(c.id) ? true : !ids.add(c.id))).length;
  out.push(r("unique-ids", dup ? "fail" : "pass", dup ? `${dup} duplicate ids` : "all unique"));

  const badSlots = next.courses.reduce(
    (n, c) => n + c.slots.filter((s) => !parseSlot(s)).length,
    0,
  );
  out.push(
    r(
      "known-notation",
      badSlots ? "fail" : "pass",
      badSlots ? `${badSlots} unknown slots` : "all slots known",
    ),
  );

  const text = JSON.stringify(next);
  const hits = PERSONAL.filter(([, re]) => re.test(text)).map(([name]) => name);
  out.push(
    r(
      "no-personal-data",
      hits.length ? "fail" : "pass",
      hits.length ? `found: ${hits.join(", ")}` : "none found",
    ),
  );

  if (!prev) {
    out.push(
      r("size", "pass", "new term, nothing to compare"),
      r("churn", "pass", "new term, nothing to compare"),
    );
    return out;
  }
  const need = Math.ceil(prev.courses.length * LIMITS.minKeepRatio - 1e-9);
  out.push(
    next.courses.length >= need
      ? r("size", "pass", `${next.courses.length} courses, at least ${need} needed`)
      : r(
          "size",
          "fail",
          `${next.courses.length} courses, at least ${need} needed (was ${prev.courses.length})`,
        ),
  );
  const d = diffCatalogs(prev, next);
  const ratio = prev.courses.length
    ? (d.changed.length + d.removed.length) / prev.courses.length
    : 0;
  const heavy = ratio > LIMITS.maxChangedRatio || d.removed.length > LIMITS.maxRemoved;
  out.push(
    r(
      "churn",
      heavy ? "review" : "pass",
      `${d.changed.length} changed, ${d.removed.length} removed, ${d.added.length} added of ${prev.courses.length}`,
    ),
  );
  return out;
}

export function checkRun(
  prev: Catalog[],
  next: Catalog[],
): { verdict: Verdict; results: GateResult[] } {
  const results: GateResult[] = [];
  if (next.length === 0)
    results.push({ gate: "not-empty", term: "all", level: "fail", detail: "no terms at all" });
  const have = new Set(next.map((c) => c.term));
  // The run only fetches the current and next academic year, so an older term is kept on disk, not required.
  const oldest = Math.min(...next.map((c) => Number(c.term.slice(0, 4))));
  for (const p of prev) {
    if (!have.has(p.term) && Number(p.term.slice(0, 4)) >= oldest)
      results.push({
        gate: "terms-kept",
        term: p.term,
        level: "fail",
        detail: "term is missing from this run",
      });
  }
  const before = new Map(prev.map((c) => [c.term, c]));
  for (const c of next) results.push(...termGates(before.get(c.term), c));

  let verdict: Verdict = "publish";
  if (results.some((x) => x.level === "fail")) verdict = "reject";
  else if (results.some((x) => x.level === "review")) verdict = "review";
  else if (
    next.every((c) => {
      const d = diffCatalogs(before.get(c.term) ?? null, c);
      return d.added.length + d.removed.length + d.changed.length === 0;
    })
  ) {
    verdict = "unchanged";
  }
  return { verdict, results };
}
