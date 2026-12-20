// The update, without any network or files: pages in, verdict, report and files to write out.
import type { Catalog } from "../../src/timetable/catalog";
import { diffCatalogs } from "./diff";
import { checkRun } from "./gates";
import { ParseError, parseCatalogs } from "./parse";
import { renderReport } from "./report";

export type YearPage = { year: number; html: string; optional: boolean };

/** ICU's academic year starts in April, so January to March belong to the year before. `date` is YYYY-MM-DD. */
export function academicYear(date: string): number {
  const year = Number(date.slice(0, 4));
  return Number(date.slice(5, 7)) >= 4 ? year : year - 1;
}

export function buildUpdate(input: { prev: Catalog[]; pages: YearPage[]; date: string }) {
  const { prev, pages, date } = input;
  const next: Catalog[] = [];
  const skipped: number[] = [];
  for (const p of pages) {
    try {
      next.push(...parseCatalogs(p.html, date));
    } catch (e) {
      // Only a year that is not published yet may be skipped, and only when the page has no course grid at all.
      if (p.optional && e instanceof ParseError && (e.code === "no-grid" || e.code === "no-rows"))
        skipped.push(p.year);
      else throw e;
    }
  }
  const terms = next.map((c) => c.term);
  if (new Set(terms).size !== terms.length)
    throw new ParseError("invalid-catalog", ["a term appears on two pages"]);
  next.sort((a, b) => a.term.localeCompare(b.term));

  const { verdict, results } = checkRun(prev, next);
  let report = renderReport({ date, verdict, results, prev, next });
  if (skipped.length) report += `\nNot published yet, skipped: ${skipped.join(", ")}\n`;

  const before = new Map(prev.map((c) => [c.term, c]));
  const files =
    verdict === "publish" || verdict === "review"
      ? next
          .filter((c) => {
            const d = diffCatalogs(before.get(c.term) ?? null, c);
            return d.added.length + d.removed.length + d.changed.length > 0;
          })
          .map((c) => ({
            path: `public/catalog/${c.term}.json`,
            content: `${JSON.stringify(c, null, 1)}\n`,
          }))
      : [];
  return { verdict, results, report, files, skipped };
}
