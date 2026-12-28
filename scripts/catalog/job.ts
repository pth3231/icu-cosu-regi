// What the weekly update and the major import share: the login, the search, the files on disk and the output.
// It never prints course data or the login.
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { type Catalog, validateCatalog } from "../../src/timetable/catalog.ts";
import { type Majors, validateMajors } from "../../src/timetable/majors.ts";
import type { Verdict } from "./gates.ts";
import { readForms } from "./html.ts";
import { ParseError } from "./parse.ts";
import { capReport } from "./report.ts";
import { type Session, SignInError, signIn } from "./signin.ts";

export const SEARCH = "https://campus.icu.ac.jp/icumap/ehb/SearchCO.aspx";
const DIR = "public/catalog";

export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

/** Today in Japan, as YYYY-MM-DD. */
export const japanDate = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);

export function openSession(): Promise<Session> {
  const user = process.env.ICU_USER;
  const password = process.env.ICU_PASS;
  if (!user || !password) fail("ICU_USER and ICU_PASS must be set");
  return signIn({ start: SEARCH, user, password });
}

/** One search for a whole academic year, on a freshly fetched form. `extra` narrows it. */
export async function search(
  session: Pick<Session, "get" | "post">,
  year: number,
  extra: Record<string, string> = {},
): Promise<string> {
  // A redirect can end on another site, such as the sign-in. Nothing is sent to it or read from it.
  const sameSite = (url: string) => {
    if (new URL(url).origin !== new URL(SEARCH).origin) throw new ParseError("not-search-page");
  };
  const page = await session.get(SEARCH);
  sameSite(page.url);
  const form = readForms(page.html).find((f) => "__VIEWSTATE" in f.fields);
  if (!form) fail("The course search form was not found (the page layout may have changed).");
  const to = new URL(form.action, SEARCH).href;
  sameSite(to);
  const res = await session.post(to, {
    ...form.fields,
    ctl00$ContentPlaceHolder1$ddl_year: String(year),
    ctl00$ContentPlaceHolder1$ddl_term: "",
    ctl00$ContentPlaceHolder1$ddlPageSize: "ALL",
    ctl00$ContentPlaceHolder1$btn_search: "Search",
    ...extra,
  });
  sameSite(res.url);
  if (res.status !== 200) fail(`The course search answered with status ${res.status}.`);
  return res.html;
}

/** The search page's HTML. An error page or another site is not read as a form. */
export async function searchForm(session: Pick<Session, "get">): Promise<string> {
  const page = await session.get(SEARCH);
  if (page.status !== 200 || new URL(page.url).origin !== new URL(SEARCH).origin)
    throw new ParseError("not-search-page");
  return page.html;
}

/** Why a run stopped, without page text. */
export function reason(e: unknown, other: string): string {
  if (e instanceof SignInError) return `Sign-in failed (${e.code}).`;
  if (e instanceof ParseError)
    return `The page could not be read (${e.code}). ${e.details.join("; ")}`;
  return other;
}

export function readPrev(dir = DIR): Catalog[] {
  const out: Catalog[] = [];
  for (const f of readdirSync(dir).filter((n) => /^\d{4}[SAW]\.json$/.test(n))) {
    const v = validateCatalog(JSON.parse(readFileSync(`${dir}/${f}`, "utf8")));
    if (!v.ok) fail(`Existing catalog file ${f} is not valid. Fix the repository first.`);
    out.push(v.catalog);
  }
  return out;
}

export function readMajors(dir = DIR): Majors | undefined {
  const path = `${dir}/majors.json`;
  if (!existsSync(path)) return undefined;
  const v = validateMajors(JSON.parse(readFileSync(path, "utf8")));
  if (!v.ok) fail("Existing file majors.json is not valid. Fix the repository first.");
  return v.data;
}

/** Writes the report and the step outputs and, unless it is a dry run, the files. */
export function finish(r: {
  verdict: Verdict;
  report: string;
  files: { path: string; content: string }[];
}) {
  const dryRun = process.argv.includes("--dry-run") || process.env.DRY_RUN === "true";
  mkdirSync(".build", { recursive: true });
  writeFileSync(".build/catalog-report.md", capReport(r.report));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, r.report);
  console.log(
    `verdict: ${r.verdict}; files to write: ${r.files.length}${dryRun ? " (dry run, none written)" : ""}`,
  );
  const changed = !dryRun && r.files.length > 0;
  if (changed) for (const f of r.files) writeFileSync(f.path, f.content);
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `verdict=${r.verdict}\nchanged=${changed}\n`);
}
