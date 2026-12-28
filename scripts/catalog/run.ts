// The update, without any network or files: pages in, verdict, report and files to write out.
import type { Catalog } from "../../src/timetable/catalog.ts";
import { ChangeListError, crossCheck, parseChangeList, renderCrossCheck } from "./changes.ts";
import { diffCatalogs } from "./diff.ts";
import { checkRun, foundPersonalData, type Verdict } from "./gates.ts";
import { ParseError, parseCatalogs } from "./parse.ts";
import { renderReport } from "./report.ts";

export type YearPage = { year: number; html: string; optional: boolean };

/** ICU's academic year starts in April, so January to March belong to the year before. `date` is YYYY-MM-DD. */
export function academicYear(date: string): number {
  const year = Number(date.slice(0, 4));
  return Number(date.slice(5, 7)) >= 4 ? year : year - 1;
}

export const INDEX_PATH = "public/catalog/index.json";

/** `majors` is the date of majors.json, when that file exists. */
export const renderIndex = (catalogs: Catalog[], majors?: string) =>
  `${JSON.stringify({ terms: catalogs.map((c) => ({ term: c.term, season: c.season, updated: c.updated })), majors }, null, 1)}\n`;

export function buildUpdate(input: {
  prev: Catalog[];
  pages: YearPage[];
  date: string;
  /** The change list page, when it was fetched. Used only for the report. */
  changeListHtml?: string;
  /** The date of majors.json, kept in the index. */
  majors?: string;
}) {
  const { prev, pages, date, changeListHtml, majors } = input;
  const next: Catalog[] = [];
  const skipped: number[] = [];
  for (const p of pages) {
    try {
      const found = parseCatalogs(p.html, date);
      const other = found.filter((c) => c.term.slice(0, 4) !== String(p.year));
      if (other.length)
        throw new ParseError(
          "invalid-catalog",
          other.map((c) => `${c.term} is on the page of ${p.year}`),
        );
      next.push(...found);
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

  const { verdict, results } = checkRun(prev, next, date);
  let report = renderReport({ date, verdict, results, prev, next });
  if (skipped.length) report += `\nNot published yet, skipped: ${skipped.join(", ")}\n`;
  if (changeListHtml !== undefined && !foundPersonalData(results)) {
    try {
      report += `\n${renderCrossCheck(crossCheck(parseChangeList(changeListHtml), prev, next))}`;
    } catch (e) {
      if (!(e instanceof ChangeListError)) throw e;
      report +=
        "\n## Change list cross-check\n\nThe change list could not be read, so nothing was cross-checked.\n";
    }
  }

  const before = new Map(prev.map((c) => [c.term, c]));
  const written =
    verdict === "publish" || verdict === "review"
      ? next.filter((c) => {
          const d = diffCatalogs(before.get(c.term) ?? null, c);
          return d.added.length + d.removed.length + d.changed.length > 0;
        })
      : [];
  const files = written.map((c) => ({
    path: `public/catalog/${c.term}.json`,
    content: `${JSON.stringify(c, null, 1)}\n`,
  }));
  // The timetable page reads this list to know which terms exist. A term not written now keeps its entry.
  if (files.length > 0) {
    const kept = prev.filter((c) => !written.some((w) => w.term === c.term));
    const all = [...kept, ...written].sort((a, b) => a.term.localeCompare(b.term));
    files.push({ path: INDEX_PATH, content: renderIndex(all, majors) });
  }
  return { verdict, results, report, files, skipped };
}

/** A failed job emails the owner. A run for review with nothing to write would otherwise be silent. */
export const failsRun = (r: { verdict: Verdict; files: unknown[] }) =>
  r.verdict === "reject" || (r.verdict === "review" && r.files.length === 0);
