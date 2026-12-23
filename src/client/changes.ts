import type { Course } from "../timetable/catalog";
import {
  type Change,
  changesIn,
  dismiss,
  parseSeen,
  type Seen,
  updateSeen,
} from "../timetable/seen";

const BASE = "icu:seen:v1";
let key = BASE; // per account once signed in, as the plans are
let seen: Seen = parseSeen(null);
let working = true; // false once the browser refuses storage: no change notices then

/** Reads what this browser kept of the last look at the plans. */
export function open(userId: string | undefined) {
  key = userId ? `${BASE}:u${userId}` : BASE;
  read();
}

/** Read again before each write: another tab may have dismissed a notice since. */
function read() {
  try {
    seen = parseSeen(localStorage.getItem(key));
  } catch {
    working = false;
  }
}

export const works = () => working;

function store() {
  try {
    localStorage.setItem(key, JSON.stringify(seen));
  } catch {
    working = false;
  }
}

/** Keeps the snapshot of a term's planned courses. Call only with a loaded course list. */
export function track(term: string, planned: string[], catalog: Course[]) {
  if (!working) return;
  read();
  seen = updateSeen(seen, term, planned, catalog);
  store();
}

export function changes(term: string, catalog: Course[]): Change[] {
  return working ? changesIn(seen, term, catalog) : [];
}

export function dismissChanges(term: string, catalog: Course[]) {
  if (!working) return;
  read();
  seen = dismiss(seen, term, catalog);
  store();
}
