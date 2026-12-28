// What the timetable page holds: the answer of the Worker, the course lists and what is picked.
import { type Catalog, type Course, validateCatalog } from "../timetable/catalog";
import { type Day, OFFICIAL, slotRange, type TimeRow, timesFrom } from "../timetable/schedule";
import { getPlan, type ServerPlan, slotsOf } from "../timetable/store";
import * as plans from "./plans";

export const PAGE = 40;

/** The answer to the page's one personal call. */
export type Answer = {
  user: { id: number; role: string } | null;
  plans: ServerPlan[];
  times: TimeRow[]; // the saved ones: the official table applies to the rest
  today: string;
};
export let me: Answer | undefined; // undefined when the Worker did not answer

export let times = OFFICIAL;

export const state = {
  terms: [] as string[], // what the chips show: shownTerms of the plans store
  catalogTerms: [] as string[], // the terms that have a course list file (the index)
  term: "",
  catalogs: new Map<string, Catalog>(),
  text: "",
  lang: "" as "" | "E" | "J",
  ofMajors: (all: Course[]) => all, // replaced by majors.ts, when there are majors
  shown: PAGE,
  slot: null as { day: Day; period: number; super?: boolean } | null,
};

export const cellRange = (s: { day: Day; period: number; super?: boolean }) => ({
  ...slotRange({ day: s.day, period: s.period, super: !!s.super }, times),
  super: !!s.super,
});

/** True when a placed block overlaps the cell, so it cannot be picked. */
export const takenAt = (
  blocks: { day: Day; start: number; end: number }[],
  s: { day: Day; period: number; super?: boolean },
) => {
  const r = cellRange(s);
  return blocks.some((b) => b.day === s.day && b.start < r.end && r.start < b.end);
};

/** What the server answers, with its date. Null when there is no usable answer. */
export async function get<T = unknown>(path: string, init?: RequestInit) {
  try {
    const res = await fetch(path, init);
    return res.ok ? { body: (await res.json()) as T, date: res.headers.get("date") ?? "" } : null;
  } catch {
    return null;
  }
}

export const coursesOf = (term = state.term) => state.catalogs.get(term)?.courses ?? [];

export const courseById = (id: string | undefined, term = state.term) =>
  coursesOf(term).find((c) => c.id === id);

const loading = new Map<string, Promise<boolean>>();

/**
 * Fetches a term's course list, once at a time. False when there is none to use. The browser may answer
 * with the copy it kept (public/_headers); "no-cache" asks for the newest, which a kept one never replaces.
 */
export function loadCatalog(term: string, cache?: RequestCache): Promise<boolean> {
  const init = cache && { cache, signal: AbortSignal.timeout(8000) };
  const key = term + cache;
  const p =
    loading.get(key) ??
    get(`/catalog/${term}.json`, init).then((file) => {
      const v = validateCatalog(file?.body);
      if (v.ok && (cache || !state.catalogs.has(term))) state.catalogs.set(term, v.catalog);
      loading.delete(key);
      // The kept copy may have a shape from before the last deploy.
      return v.ok || (!!file && !cache && loadCatalog(term, "no-cache"));
    });
  loading.set(key, p);
  return p;
}

export const slotNo = () => {
  const listed = slotsOf(plans.current(), state.term);
  const active = plans.current().active?.slot;
  return active !== undefined && listed.includes(active) ? active : (listed[0] as number);
};

export const draft = () => getPlan(plans.current(), state.term, slotNo());

export const planIds = () => draft().courseIds;

export const planCourses = (ids = planIds()): Course[] => {
  return ids.flatMap((id) => courseById(id) ?? []);
};

/** Takes what the Worker answered. With no answer, the period times of the last visit. */
export function takeAnswer(answer: Answer | undefined) {
  me = answer;
  const key = "icu:times:v1";
  if (me) times = timesFrom(me.times);
  try {
    if (me) localStorage.setItem(key, JSON.stringify(me.times));
    else times = timesFrom(JSON.parse(localStorage.getItem(key) ?? "[]"));
  } catch {
    // Nothing usable is stored: the official times stay.
  }
}
