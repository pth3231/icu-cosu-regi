// The major import, without any network or files: the search form and a search in, report and files out.
// The search form has not been seen for majors, so anything unexpected fails the run. Errors carry a code
// and counts, never page text.
import type { Catalog } from "../../src/timetable/catalog.ts";
import { type Majors, validateMajors } from "../../src/timetable/majors.ts";
import { LIMITS, PERSONAL, type Verdict } from "./gates.ts";
import { code, controlNames, labels, readSelects } from "./html.ts";
import { gridRows, ParseError } from "./parse.ts";
import { HEADLINE } from "./report.ts";
import { academicYear, INDEX_PATH, renderIndex } from "./run.ts";

const MAX_SHARE = 0.9;
const looksPersonal = (s: string) => PERSONAL.some(([, re]) => re.test(s));

/** Refuses output that looks personal or that the page would refuse. The errors never repeat its text. */
function check(data: Majors) {
  // A hidden character inside personal text would slip it past the patterns.
  if (data.majors.some((m) => /\p{C}/u.test(m.name)) || looksPersonal(JSON.stringify(data)))
    throw new ParseError("personal-data");
  const v = validateMajors(data);
  if (!v.ok) throw new ParseError("invalid-majors", [...new Set(v.errors)]);
}

/** The one dropdown that lists the majors. Its blank option means every major. */
export function findMajors(html: string): { name: string; majors: Majors["majors"] } {
  const found = readSelects(html).filter((s) => /major/i.test(s.name));
  const majors = (found[0]?.options ?? [])
    .filter((o) => o.value !== "")
    .map((o) => ({ id: o.value, name: o.label }));
  if (!found[0] || found.length > 1 || majors.length === 0) {
    // These names are printed, so only plain control names pass.
    const names = controlNames(html).filter((n) => /^[\w$:.-]+$/.test(n) && !looksPersonal(n));
    throw new ParseError("no-major-control", names);
  }
  return { name: found[0].name, majors };
}

/** The course codes on a result page, each once. A search page without a grid found nothing. */
function readCodes(html: string, control: string): string[] {
  if (!readSelects(html).some((s) => s.name === control)) throw new ParseError("not-search-page");
  try {
    const codes = gridRows(html).map((row) => {
      const { course_no } = labels(row);
      if (!course_no) throw new ParseError("bad-row");
      return course_no;
    });
    return [...new Set(codes)];
  } catch (e) {
    if (e instanceof ParseError && (e.code === "no-grid" || e.code === "no-rows")) return [];
    throw e;
  }
}

export async function buildMajors(input: {
  /** The search form page. */
  form: string;
  /** Searches one academic year, narrowed by these form fields, and gives the result page. */
  search: (year: number, fields: Record<string, string>) => Promise<string>;
  prev?: Majors;
  /** The catalogs on disk, for the index. */
  catalogs: Catalog[];
  date: string;
}) {
  const { form, search, prev, catalogs, date } = input;
  const { name, majors } = findMajors(form);
  check({ updated: date, majors, courses: {} }); // before the searches, so a bad list costs ICUMap none
  const codesOf = new Map(majors.map((m) => [m.id, new Set<string>()]));
  const year = academicYear(date);
  const years: number[] = [];
  for (const y of [year, year + 1]) {
    const all = readCodes(await search(y, {}), name);
    if (all.length === 0) {
      if (y === year) throw new ParseError("no-rows");
      break; // the next year is not published yet
    }
    years.push(y);
    for (const { id } of majors) {
      const codes = readCodes(await search(y, { [name]: id }), name);
      if (codes.length > all.length * MAX_SHARE)
        throw new ParseError("filter-ignored", [
          `one major matches ${codes.length} of ${all.length} courses`,
        ]);
      for (const c of codes) codesOf.get(id)?.add(c);
    }
  }

  const count = (id: string) => codesOf.get(id)?.size ?? 0;
  const empty = majors.filter((m) => count(m.id) === 0).length;
  if (empty > majors.length / 2)
    throw new ParseError("majors-empty", [`${empty} of ${majors.length} majors have no course`]);

  const coded = [...new Set([...codesOf.values()].flatMap((codes) => [...codes]))].sort();
  const before = prev && Object.keys(prev.courses).length;
  if (before && coded.length < before * LIMITS.minKeepRatio - 1e-9)
    throw new ParseError("too-few-courses", [`${coded.length} courses, was ${before}`]);

  const data: Majors = {
    updated: date,
    majors,
    courses: Object.fromEntries(
      coded.map((c) => [c, majors.filter((m) => codesOf.get(m.id)?.has(c)).map((m) => m.id)]),
    ),
  };
  check(data);

  const same = JSON.stringify({ ...data, updated: prev?.updated }) === JSON.stringify(prev);
  const was = (id: string) =>
    Object.values(prev?.courses ?? {}).filter((ids) => ids.includes(id)).length;
  const lost = (id: string) => count(id) === 0 && was(id) > 0;
  const gone = prev?.majors.filter((m) => !codesOf.has(m.id)) ?? [];
  const listed = [...majors, ...gone].sort((a, b) => Number(lost(b.id)) - Number(lost(a.id)));
  const verdict: Verdict = same ? "unchanged" : "review";
  const terms = [...catalogs].sort((a, b) => a.term.localeCompare(b.term));
  return {
    verdict,
    report: `${[
      `# Major list update ${date}: ${HEADLINE[verdict]}`,
      "",
      `Academic years read: ${years.join(", ")}. ${majors.length} majors, ${coded.length} courses with a major (was ${before ?? 0}).`,
      "",
      ...listed.map(
        (m) => `- ${code(m.name)}: ${count(m.id)} courses${prev ? ` (was ${was(m.id)})` : ""}`,
      ),
    ].join("\n")}\n`,
    files: same
      ? []
      : [
          { path: "public/catalog/majors.json", content: `${JSON.stringify(data, null, 1)}\n` },
          { path: INDEX_PATH, content: renderIndex(terms, date) },
        ],
  };
}
