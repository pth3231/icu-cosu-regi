import type { Course } from "./catalog";

/** The counted facts of a course as the student last saw them. */
export type Snap = {
  code: string;
  title: string;
  slots: string[];
  practice: string[];
  room: string;
  instructors: string[];
  credits: string;
};
/** `gone: "new"`: no longer offered and not yet dismissed. `"seen"`: dismissed while still planned. */
export type Entry = { snap: Snap | null; gone?: "new" | "seen" };
export type Seen = { v: 1; courses: Record<string, Entry> }; // key "2026A/30101"
export type Change = {
  id: string;
  code: string;
  title: string;
  removed: boolean;
  fields: {
    field: "time" | "room" | "instructors" | "credits";
    before: string;
    after: string;
  }[];
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isStrings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");
const isSnap = (v: unknown): v is Snap =>
  isRecord(v) &&
  typeof v.code === "string" &&
  typeof v.title === "string" &&
  typeof v.room === "string" &&
  typeof v.credits === "string" &&
  isStrings(v.slots) &&
  isStrings(v.practice) &&
  isStrings(v.instructors);

const empty = (): Seen => ({ v: 1, courses: {} });

const snapOf = (c: Course): Snap => ({
  code: c.code,
  title: c.title,
  slots: c.slots,
  practice: c.practice ?? [],
  room: c.room,
  instructors: c.instructors,
  credits: c.creditsText,
});

const sameSet = (a: string[], b: string[]) => [...a].sort().join("\n") === [...b].sort().join("\n");

/** The counted fields that differ from the snapshot. Title, mode and notes do not count. */
function diff(snap: Snap, c: Course): Change["fields"] {
  const fields: Change["fields"] = [];
  if (!sameSet(snap.slots, c.slots))
    fields.push({
      field: "time",
      before: snap.slots.join(","),
      after: c.slots.join(","),
    });
  if (snap.room !== c.room) fields.push({ field: "room", before: snap.room, after: c.room });
  if (!sameSet(snap.instructors, c.instructors))
    fields.push({
      field: "instructors",
      before: snap.instructors.join(", "),
      after: c.instructors.join(", "),
    });
  if (snap.credits !== c.creditsText)
    fields.push({
      field: "credits",
      before: snap.credits,
      after: c.creditsText,
    });
  return fields;
}

/** Bad or unknown input gives an empty record, so a broken copy never raises a notice. */
export function parseSeen(text: string | null): Seen {
  if (!text) return empty();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return empty();
  }
  if (!isRecord(data) || data.v !== 1 || !isRecord(data.courses)) return empty();
  for (const entry of Object.values(data.courses)) {
    if (!isRecord(entry) || !(entry.snap === null || isSnap(entry.snap))) return empty();
    if (entry.gone !== undefined && entry.gone !== "new" && entry.gone !== "seen") return empty();
  }
  return { v: 1, courses: data.courses as Record<string, Entry> };
}

/** Looks at the plans of one term: new courses are kept silently, missing ones are marked. */
export function updateSeen(seen: Seen, term: string, planned: string[], catalog: Course[]): Seen {
  const prefix = `${term}/`;
  const courses: Record<string, Entry> = { ...seen.courses };
  const offered = (id: string) => catalog.some((c) => c.id === id);
  for (const [key, entry] of Object.entries(courses)) {
    const id = key.slice(prefix.length);
    if (!key.startsWith(prefix) || planned.includes(id)) continue;
    // One the page took out stays, to be told, unless it is offered again.
    if (entry.gone !== "new" || offered(id)) delete courses[key];
  }
  for (const id of planned) {
    const key = prefix + id;
    const entry = courses[key];
    const current = catalog.find((c) => c.id === id);
    if (!current) {
      courses[key] = {
        snap: entry?.snap ?? null,
        gone: entry?.gone === "seen" ? "seen" : "new",
      };
    } else if (!entry) {
      courses[key] = { snap: snapOf(current) };
    } else if (entry.gone) {
      courses[key] = entry.snap ? { snap: entry.snap } : { snap: snapOf(current) };
    }
  }
  return { v: 1, courses };
}

/** What changed since the student last dismissed the notice, for one term. */
export function changesIn(seen: Seen, term: string, catalog: Course[]): Change[] {
  const prefix = `${term}/`;
  const out: Change[] = [];
  for (const [key, entry] of Object.entries(seen.courses)) {
    if (!key.startsWith(prefix)) continue;
    const id = key.slice(prefix.length);
    if (entry.gone === "new") {
      out.push({
        id,
        code: entry.snap?.code ?? "",
        title: entry.snap?.title ?? "",
        removed: true,
        fields: [],
      });
      continue;
    }
    const current = catalog.find((c) => c.id === id);
    if (!entry.gone && entry.snap && current) {
      const fields = diff(entry.snap, current);
      if (fields.length)
        out.push({
          id,
          code: current.code,
          title: current.title,
          removed: false,
          fields,
        });
    }
  }
  return out;
}

/** Takes the current values as seen, and clears removals so they are not raised again. */
export function dismiss(seen: Seen, term: string, catalog: Course[]): Seen {
  const prefix = `${term}/`;
  const courses: Record<string, Entry> = { ...seen.courses };
  for (const [key, entry] of Object.entries(courses)) {
    if (!key.startsWith(prefix)) continue;
    if (entry.gone === "new") {
      courses[key] = { snap: entry.snap, gone: "seen" };
    } else if (!entry.gone && entry.snap) {
      const current = catalog.find((c) => c.id === key.slice(prefix.length));
      if (current && diff(entry.snap, current).length) courses[key] = { snap: snapOf(current) };
    }
  }
  return { v: 1, courses };
}
