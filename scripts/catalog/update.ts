// Runs the catalog update: sign in, read the course offerings, check, report, and write the files.
// With --dry-run (or a rejected run) it writes no catalog files. It never prints course data or the login.
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { type Catalog, validateCatalog } from "../../src/timetable/catalog.ts";
import { readForms } from "./html.ts";
import { ParseError } from "./parse.ts";
import { capReport } from "./report.ts";
import { academicYear, buildUpdate, failsRun } from "./run.ts";
import { SignInError, signIn } from "./signin.ts";

const SEARCH = "https://campus.icu.ac.jp/icumap/ehb/SearchCO.aspx";
const CHANGES = "https://campus.icu.ac.jp/icumap/ehb/COChangeHistory.aspx";
const DIR = "public/catalog";
const dryRun = process.argv.includes("--dry-run") || process.env.DRY_RUN === "true";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const user = process.env.ICU_USER;
const password = process.env.ICU_PASS;
if (!user || !password) fail("ICU_USER and ICU_PASS must be set");

function readPrev(): Catalog[] {
  const out: Catalog[] = [];
  for (const f of readdirSync(DIR).filter((n) => n.endsWith(".json") && n !== "index.json")) {
    const v = validateCatalog(JSON.parse(readFileSync(`${DIR}/${f}`, "utf8")));
    if (!v.ok) fail(`Existing catalog file ${f} is not valid. Fix the repository first.`);
    out.push(v.catalog);
  }
  return out;
}

const date = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10); // Japan date
const year = academicYear(date);
const pages: { year: number; html: string; optional: boolean }[] = [];
let changeListHtml = "";

try {
  const session = await signIn({ start: SEARCH, user: user ?? "", password: password ?? "" });
  for (const [i, y] of [year, year + 1].entries()) {
    if (i > 0) await wait(3000); // be gentle with ICUMap
    const form = readForms((await session.get(SEARCH)).html).find((f) => "__VIEWSTATE" in f.fields);
    if (!form) fail("The course search form was not found (the page layout may have changed).");
    const res = await session.post(new URL(form.action, SEARCH).href, {
      ...form.fields,
      ctl00$ContentPlaceHolder1$ddl_year: String(y),
      ctl00$ContentPlaceHolder1$ddl_term: "",
      ctl00$ContentPlaceHolder1$ddlPageSize: "ALL",
      ctl00$ContentPlaceHolder1$btn_search: "Search",
    });
    if (res.status !== 200) fail(`The course search answered with status ${res.status}.`);
    pages.push({ year: y, html: res.html, optional: i > 0 });
  }
  // The change list only double-checks the diff. If it cannot be fetched the report says so.
  await wait(3000);
  try {
    const list = await session.get(CHANGES);
    changeListHtml = list.status === 200 ? list.html : "";
  } catch {
    changeListHtml = "";
  }
} catch (e) {
  fail(
    e instanceof SignInError
      ? `Sign-in failed (${e.code}).`
      : "Fetching the course offerings failed.",
  );
}

let result: ReturnType<typeof buildUpdate>;
try {
  result = buildUpdate({ prev: readPrev(), pages, date, changeListHtml });
} catch (e) {
  fail(
    e instanceof ParseError
      ? `The page could not be read (${e.code}). ${e.details.join("; ")}`
      : "Unexpected error while reading.",
  );
}

mkdirSync(".build", { recursive: true });
writeFileSync(".build/catalog-report.md", capReport(result.report));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, result.report);
console.log(
  `verdict: ${result.verdict}; files to write: ${result.files.length}${dryRun ? " (dry run, none written)" : ""}`,
);
for (const g of result.results.filter((r) => r.level !== "pass"))
  console.log(`- ${g.gate} ${g.term}: ${g.level} (${g.detail})`);

const changed = !dryRun && result.files.length > 0;
if (changed) for (const f of result.files) writeFileSync(f.path, f.content);
if (process.env.GITHUB_OUTPUT)
  appendFileSync(process.env.GITHUB_OUTPUT, `verdict=${result.verdict}\nchanged=${changed}\n`);
if (failsRun(result)) process.exit(1);
