// Runs the major import, by hand only: sign in, search once per major, check, report, and write the files.
// With --dry-run it writes no catalog files. It never prints course data or the login.
import {
  fail,
  finish,
  japanDate,
  openSession,
  readMajors,
  readPrev,
  reason,
  SEARCH,
  search,
  wait,
} from "./job.ts";
import { buildMajors } from "./majors.ts";

let result: Awaited<ReturnType<typeof buildMajors>>;
try {
  const session = await openSession();
  const prev = readMajors();
  const catalogs = readPrev();
  const form = (await session.get(SEARCH)).html;
  result = await buildMajors({
    form,
    prev,
    catalogs,
    date: japanDate(),
    search: async (year, fields) => {
      await wait(3000); // be gentle with ICUMap
      return search(session, year, fields);
    },
  });
} catch (e) {
  fail(reason(e, "Reading the majors failed."));
}
finish(result);
