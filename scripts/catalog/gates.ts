// Decides whether a freshly scraped catalog may be published. One bad gate rejects the run.
import { type Catalog, validateCatalog } from "../../src/timetable/catalog.ts";
import { parseSlot } from "../../src/timetable/schedule.ts";
import { currentTerm, termOrder } from "../../src/timetable/terms.ts";
import { diffCatalogs } from "./diff.ts";

export const LIMITS = { minKeepRatio: 0.7, maxChangedRatio: 0.4, maxRemoved: 25, maxTimesLost: 10 };

export type Level = "pass" | "review" | "fail";
export type GateResult = { gate: string; term: string; level: Level; detail: string };
export type Verdict = "publish" | "review" | "reject" | "unchanged";

export const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/;

// Patterns that would mean personal data or page markup leaked into the catalog.
// Matches are counted, never shown, because the match itself might be personal.
// The last entry is the pattern for the comment, where it differs from the other fields.
export const PERSONAL: [string, RegExp, RegExp?][] = [
  // A comment may talk about a login ID or a meeting name, so there only the page header's own form counts:
  // "Login ID" with a value, or both labels together.
  [
    "login line",
    /login\s*id|Name：/i,
    /Login\s*ID\s*[:：]\s*\S|Login\s*ID.*Name：|Name：.*Login\s*ID/s,
  ],
  ["student id", /\bc\d{6}[a-z]\b/i],
  ["email address", EMAIL],
  ["markup leftover", /lbl_|__VIEWSTATE/i],
];

/** The report must not show the courses then: it is public, and the match is in one of them. */
export const foundPersonalData = (results: GateResult[]) =>
  results.some((r) => r.gate === "no-personal-data" && r.level === "fail");

/** A term that has not started may still shrink or disappear, so the owner decides instead of the run failing. */
const lossLevel = (term: string, date: string): Level =>
  termOrder(term) > termOrder(currentTerm(date)) ? "review" : "fail";

function termGates(prev: Catalog | undefined, next: Catalog, date: string): GateResult[] {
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

  const hits = PERSONAL.flatMap(([name, re, inNote = re]) => {
    const found = next.courses.filter(
      (c) => re.test(JSON.stringify({ ...c, note: "" })) || inNote.test(c.note),
    );
    if (!found.length) return [];
    const more = found.length > 1 ? ` and ${found.length - 1} more` : "";
    return [`${name} (course ${found[0]?.id}${more})`];
  });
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
      r("times-kept", "pass", "new term, nothing to compare"),
    );
    return out;
  }
  const need = Math.ceil(prev.courses.length * LIMITS.minKeepRatio - 1e-9);
  out.push(
    next.courses.length >= need
      ? r("size", "pass", `${next.courses.length} courses, at least ${need} needed`)
      : r(
          "size",
          lossLevel(next.term, date),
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
  const hadTimes = new Set(prev.courses.filter((c) => c.slots.length).map((c) => c.id));
  const lost = next.courses.filter((c) => !c.slots.length && hadTimes.has(c.id)).length;
  out.push(
    r(
      "times-kept",
      lost > LIMITS.maxTimesLost ? "review" : "pass",
      `${lost} courses lost all their times`,
    ),
  );
  return out;
}

/** `date` is the day of the run (YYYY-MM-DD). */
export function checkRun(
  prev: Catalog[],
  next: Catalog[],
  date: string,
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
        level: lossLevel(p.term, date),
        detail: "term is missing from this run",
      });
  }
  const before = new Map(prev.map((c) => [c.term, c]));
  for (const c of next) results.push(...termGates(before.get(c.term), c, date));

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
