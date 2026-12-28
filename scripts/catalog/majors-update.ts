// Runs the major import, by hand only: sign in, search once per major, check, report, and write the files.
// With --dry-run it writes no catalog files. It never prints course data or the login.
import { jstDate } from "../../src/timetable/terms.ts";
import {
  fail,
  finish,
  openSession,
  readMajors,
  readPrev,
  reason,
  search,
  searchForm,
  wait,
} from "./job.ts";
import { buildMajors } from "./majors.ts";

let result: Awaited<ReturnType<typeof buildMajors>>;
try {
  const session = await openSession();
  const prev = readMajors();
  const catalogs = readPrev();
  const form = await searchForm(session);
  result = await buildMajors({
    form,
    prev,
    catalogs,
    date: jstDate(Date.now()),
    search: async (year, fields) => {
      await wait(3000); // be gentle with ICUMap
      return search(session, year, fields);
    },
  });
} catch (e) {
  fail(reason(e, "Reading the majors failed."));
}
finish(result);
