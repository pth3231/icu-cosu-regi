// Runs the catalog update: sign in, read the course offerings, check, report, and write the files.
// With --dry-run (or a rejected run) it writes no catalog files. It never prints course data or the login.
import { jstDate } from "../../src/timetable/terms.ts";
import { fail, finish, openSession, readMajors, readPrev, reason, search, wait } from "./job.ts";
import { academicYear, buildUpdate, failsRun, type YearPage } from "./run.ts";

const CHANGES = "https://campus.icu.ac.jp/icumap/ehb/COChangeHistory.aspx";
const date = jstDate(Date.now());
const year = academicYear(date);
const pages: YearPage[] = [];
let changeListHtml = "";

try {
  const session = await openSession();
  for (const [i, y] of [year, year + 1].entries()) {
    if (i > 0) await wait(3000); // be gentle with ICUMap
    pages.push({ year: y, html: await search(session, y), optional: i > 0 });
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
  fail(reason(e, "Fetching the course offerings failed."));
}

let result: ReturnType<typeof buildUpdate>;
try {
  const majors = readMajors()?.updated;
  result = buildUpdate({ prev: readPrev(), pages, date, changeListHtml, majors });
} catch (e) {
  fail(reason(e, "Unexpected error while reading."));
}

finish(result);
for (const g of result.results.filter((r) => r.level !== "pass"))
  console.log(`- ${g.gate} ${g.term}: ${g.level} (${g.detail})`);
if (failsRun(result)) process.exit(1);
