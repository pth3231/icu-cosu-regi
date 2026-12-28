// The text of the pull request: verdict first, then the gate results, then what changed.
// Everything that came from the page goes in code spans, so a title cannot ping anyone or inject markup.
import type { Catalog, Course } from "../../src/timetable/catalog.ts";
import { type Diff, diffCatalogs } from "./diff.ts";
import { foundPersonalData, type GateResult, type Verdict } from "./gates.ts";
import { code } from "./html.ts";

const LIST_MAX = 40;
const VALUE_MAX = 80;
const BODY_MAX = 60_000; // GitHub refuses a pull request body over 65,536 characters

export const capReport = (text: string) =>
  text.length <= BODY_MAX
    ? text
    : `${text.slice(0, text.lastIndexOf("\n", BODY_MAX) + 1)}\nThe report is cut here. The run summary has all of it.\n`;
export const HEADLINE: Record<Verdict, string> = {
  publish: "publish",
  review: "needs review (never auto-merged)",
  reject: "rejected, nothing is published",
  unchanged: "no change",
};

const short = (v: unknown) => {
  // A field that one side of the diff does not have is undefined, which JSON.stringify cannot print.
  const s = v === undefined ? "(none)" : typeof v === "string" ? v : JSON.stringify(v);
  return s.length > VALUE_MAX ? `${s.slice(0, VALUE_MAX)}…` : s;
};
const line = (c: Pick<Course, "id" | "code" | "title">) =>
  `- ${code(c.id)} ${code(c.code)} ${code(short(c.title))}`;
const more = (n: number) => (n > LIST_MAX ? [`- …and ${n - LIST_MAX} more`] : []);

export type RunReport = {
  date: string;
  verdict: Verdict;
  results: GateResult[];
  prev: Catalog[];
  next: Catalog[];
};

function termSection(prev: Catalog | undefined, next: Catalog): string[] {
  const d: Diff = diffCatalogs(prev ?? null, next);
  const out = [
    "",
    `## ${next.term} ${next.season}: ${next.courses.length} courses${prev ? ` (was ${prev.courses.length})` : " (new term)"}`,
    "",
    `Added ${d.added.length}, removed ${d.removed.length}, changed ${d.changed.length}, unchanged ${d.unchanged}.`,
  ];
  if (d.added.length)
    out.push("", "### Added", ...d.added.slice(0, LIST_MAX).map(line), ...more(d.added.length));
  if (d.removed.length)
    out.push(
      "",
      "### Removed",
      ...d.removed.slice(0, LIST_MAX).map(line),
      ...more(d.removed.length),
    );
  if (d.changed.length) {
    out.push("", "### Changed");
    for (const c of d.changed.slice(0, LIST_MAX)) {
      out.push(line(c));
      for (const ch of c.changes)
        out.push(`  - ${ch.field}: ${code(short(ch.before))} → ${code(short(ch.after))}`);
    }
    out.push(...more(d.changed.length));
  }
  return out;
}

export function renderReport(r: RunReport): string {
  const out = [
    `# Catalog update ${r.date}: ${HEADLINE[r.verdict]}`,
    "",
    "| Gate | Term | Result | Detail |",
    "|---|---|---|---|",
  ];
  for (const g of r.results) out.push(`| ${g.gate} | ${g.term} | ${g.level} | ${code(g.detail)} |`);
  if (foundPersonalData(r.results)) {
    out.push("", "The changes are not listed, because they may hold personal data.");
    return `${out.join("\n")}\n`;
  }
  const before = new Map(r.prev.map((c) => [c.term, c]));
  for (const c of r.next) out.push(...termSection(before.get(c.term), c));
  return `${out.join("\n")}\n`;
}
