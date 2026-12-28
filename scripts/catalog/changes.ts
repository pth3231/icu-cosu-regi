// The change list page, used to double-check the catalog diff. It reads only the grid, never the page
// header (which shows who is signed in). Reports flags; it never blocks an update by itself.
import type { Catalog } from "../../src/timetable/catalog.ts";
import { diffCatalogs } from "./diff.ts";
import { code, labels } from "./html.ts";

export type ChangeEntry = {
  date: string;
  regNo: string;
  code: string;
  section: string;
  title: string;
  item: string;
  before: string;
  after: string;
  comment: string;
};

export class ChangeListError extends Error {
  readonly code: "no-grid" | "bad-row" | "bad-date";
  constructor(code: ChangeListError["code"]) {
    super(`Could not read the change list (${code}).`);
    this.name = "ChangeListError";
    this.code = code;
  }
}

const FIELDS = [
  "chg_date",
  "rgno",
  "cno",
  "section",
  "title_e",
  "item_name",
  "old_data",
  "new_data",
  "comment",
];

/** Every entry on the page (ICUMap shows 20 per page; only the first page is fetched). */
export function parseChangeList(html: string): ChangeEntry[] {
  const grid = /<table\b[^>]*\bid="[^"]*_grv_course"[^>]*>([\s\S]*?)<\/table>/.exec(html);
  if (!grid) throw new ChangeListError("no-grid");
  const entries: ChangeEntry[] = [];
  for (const m of (grid[1] ?? "").matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
    const row = m[1] ?? "";
    if (!/_lbl_/.test(row)) continue; // header and pager rows
    const f = labels(row);
    if (FIELDS.some((k) => !(k in f))) throw new ChangeListError("bad-row");
    const get = (k: string) => f[k] ?? "";
    const date = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(get("chg_date"));
    if (!date) throw new ChangeListError("bad-date");
    entries.push({
      date: `${date[1]}-${date[2]}-${date[3]}`,
      regNo: get("rgno"),
      code: get("cno"),
      section: get("section"),
      title: get("title_e"),
      item: get("item_name"),
      before: get("old_data"),
      after: get("new_data"),
      comment: get("comment"),
    });
  }
  return entries;
}

export type Flag = {
  kind: "staff-differs" | "room-differs" | "cancelled-listed" | "missing";
  regNo: string;
  code: string;
};
export type CrossCheck = {
  entries: number;
  checked: number;
  agree: number;
  notChecked: Record<string, number>;
  flags: Flag[];
  unlisted: { regNo: string; code: string }[];
};

type Kind = "staff" | "room" | "cancel";
const kindOf = (item: string): Kind | null =>
  item === "STAFF" ? "staff" : item === "CANCEL" ? "cancel" : /ROOM/.test(item) ? "room" : null;

const names = (s: string) =>
  s
    .split("/")
    .map((n) => n.replace(/\s+/g, "").toLowerCase())
    .filter(Boolean)
    .sort()
    .join("|");
const rooms = (s: string) =>
  s
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((r) => r.toLowerCase());

/**
 * Compares the latest change of each kind per course with the new catalog. Older changes are
 * ignored because a later one supersedes them. Kinds it does not know are counted, not guessed.
 */
export function crossCheck(entries: ChangeEntry[], prev: Catalog[], next: Catalog[]): CrossCheck {
  const byId = new Map(next.flatMap((c) => c.courses).map((c) => [c.id, c]));
  const result: CrossCheck = {
    entries: entries.length,
    checked: 0,
    agree: 0,
    notChecked: {},
    flags: [],
    unlisted: [],
  };

  const latest = new Map<string, ChangeEntry>();
  for (const e of entries) {
    const kind = kindOf(e.item);
    if (!kind) {
      result.notChecked[e.item] = (result.notChecked[e.item] ?? 0) + 1;
      continue;
    }
    const key = `${e.regNo}/${kind}`;
    const old = latest.get(key);
    if (!old || e.date >= old.date) latest.set(key, e);
  }

  const missing = new Set<string>();
  for (const [key, e] of latest) {
    const kind = key.split("/")[1] as Kind;
    result.checked++;
    const course = byId.get(e.regNo);
    const flag = (k: Flag["kind"]) => result.flags.push({ kind: k, regNo: e.regNo, code: e.code });
    if (!course) {
      // A cancelled course is expected to be gone.
      if (kind !== "cancel" && !missing.has(e.regNo)) flag("missing");
      missing.add(e.regNo);
      if (kind === "cancel") result.agree++;
    } else if (kind === "cancel") flag("cancelled-listed");
    else if (kind === "staff" && names(e.after) !== names(course.instructors.join("/")))
      flag("staff-differs");
    else if (kind === "room" && !rooms(e.after).every((r) => rooms(course.room).includes(r)))
      flag("room-differs");
    else result.agree++;
  }

  const listed = new Set(entries.map((e) => e.regNo));
  const before = new Map(prev.map((c) => [c.term, c]));
  for (const c of next) {
    for (const ch of diffCatalogs(before.get(c.term) ?? null, c).changed) {
      if (
        !listed.has(ch.id) &&
        ch.changes.some((x) => x.field === "instructors" || x.field === "room")
      ) {
        result.unlisted.push({ regNo: ch.id, code: ch.code });
      }
    }
  }
  return result;
}

const FLAG_TEXT: Record<Flag["kind"], string> = {
  "staff-differs": "instructors differ from the latest change list entry",
  "room-differs": "rooms differ from the latest change list entry",
  "cancelled-listed": "cancelled in the change list but still in the catalog",
  missing: "in the change list but not in the catalog",
};
const CAP = 40;

export function renderCrossCheck(r: CrossCheck): string {
  const out = [
    "## Change list cross-check",
    "",
    `${r.agree} of ${r.checked} checked changes agree with the catalog (${r.entries} entries on the first page of the change list). ${r.flags.length} flagged.`,
  ];
  if (r.flags.length) {
    out.push("", "### Flagged");
    for (const f of r.flags.slice(0, CAP))
      out.push(`- ${code(f.code)} (reg ${code(f.regNo)}): ${FLAG_TEXT[f.kind]}`);
    if (r.flags.length > CAP) out.push(`- …and ${r.flags.length - CAP} more`);
  }
  const kinds = Object.entries(r.notChecked);
  if (kinds.length)
    out.push(
      "",
      `Not checked (kinds this check does not know): ${kinds.map(([k, n]) => `${code(k)} ${n}`).join(", ")}.`,
    );
  if (r.unlisted.length) {
    out.push(
      "",
      `Instructor or room changes in the catalog that the change list does not show (it shows only its first page): ${r.unlisted.length}.`,
    );
    out.push(...r.unlisted.slice(0, 10).map((u) => `- ${code(u.code)} (reg ${code(u.regNo)})`));
    if (r.unlisted.length > 10) out.push(`- …and ${r.unlisted.length - 10} more`);
  }
  return `${out.join("\n")}\n`;
}
