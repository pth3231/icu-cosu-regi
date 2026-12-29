// Graduation check page: reads the choices, runs the check and shows it. It sends no request.
import type { RuleRow } from "../db/grad-rules";
import {
  type Completed,
  check,
  entryYearOf,
  type LineResult,
  type Profile,
  parseProfile,
  repeatedCodes,
} from "../grad/check";
import { parseRules, type Rules } from "../grad/rules";
import { formatCredits } from "../timetable/plan";
import { parseStore } from "../timetable/store";
import { termLabel } from "../timetable/terms";
import { keyOf } from "./plans";

const $ = <T = HTMLElement>(id: string) => document.getElementById(id) as T;

const page = $("graduation");
const form = $<HTMLFormElement>("grad-choices");
const source = $<HTMLAnchorElement>("grad-source");
const official = { href: source.href, text: source.textContent };
const data = JSON.parse($("grad-data").textContent) as { rules: RuleRow[]; passed: Completed[] };

const user = page.dataset.user ?? "";
const KEY = `icu:graduation:v1:u${user}`;

function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    $("grad-storage").hidden = false; // blocked: the choices live in this page only
    return null;
  }
}
const saved = parseProfile(read(KEY));
const enrolledYear = entryYearOf(parseStore(read(keyOf(user))).terms?.enrolled);

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    $("grad-storage").hidden = false;
  }
}

const select = (name: string) => $<HTMLSelectElement>(`grad-${name}`);
const credits = (n: number) => `${formatCredits(n)} ${n === 1 ? "credit" : "credits"}`;

function el(tag: string, cls: string, ...children: (Node | string)[]) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.replaceChildren(...children);
  return e;
}

/** A full tap target without pushing the lines of text apart. The page's own link looks the same. */
const LINK = "-my-3 inline-flex min-h-11 items-center underline underline-offset-4";

function link(href: string, text: string) {
  const a = el("a", LINK, text) as HTMLAnchorElement;
  a.href = href;
  return a;
}

/** Selects a value, or the empty option when the list does not have it. Returns what is selected. */
function pick(list: HTMLSelectElement, value: string) {
  list.value = value;
  if (list.selectedIndex < 0) list.value = "";
  return list.value;
}

/** Fills a list from the rules and selects the saved choice if this year has it. */
function fill(name: string, none: string, items: { id: string; name: string }[], value: string) {
  const list = select(name);
  list.replaceChildren(new Option(none, ""), ...items.map((i) => new Option(i.name, i.id)));
  return pick(list, value);
}

/** Shows the choices this year's rules offer and returns the ones made. */
function showChoices(entryYear: number, rules: Rules): Profile {
  const pattern = saved.pattern ?? "single";
  const two = pattern !== "single";
  const first = saved.majors?.[0] ?? "";
  const second = saved.majors?.[1] ?? "";
  for (const radio of form.querySelectorAll<HTMLInputElement>("[name=pattern]")) {
    radio.checked = radio.value === pattern;
  }
  $("grad-first").textContent = pattern === "double" ? "First major" : "Major";
  $("grad-second").textContent = pattern === "double" ? "Second major" : "Minor";
  const track = fill("track", "Choose a program", rules.tracks, saved.track ?? "");
  const majors = [
    fill("major0", "Choose a major", rules.majors, first),
    fill(
      "major1",
      pattern === "double" ? "Choose a second major" : "Choose a minor",
      rules.majors,
      second === first ? "" : second,
    ),
  ];
  (select("major1").closest("label") as HTMLElement).hidden = !two;
  if (two) {
    for (const [i, other] of [majors[1], majors[0]].entries()) {
      for (const o of select(`major${i}`).options) o.disabled = o.value !== "" && o.value === other;
    }
  }
  return { entryYear, track, pattern, majors };
}

function row(l: LineResult) {
  // The state is a word; the look of the pill only helps the eye.
  const [state, look] = {
    met: ["Met", "text-ok"],
    short: [`${formatCredits(Number((l.min - l.earned).toFixed(2)))} more`, ""],
    unchecked: ["Not checked", "border-dashed text-ink-soft"],
  }[l.status] as [string, string];
  const courses = l.courses.map((c) =>
    el(
      "li",
      "",
      el("span", "font-semibold", c.code),
      ` ${c.title}, ${c.term === "other" ? "transfer and other credits" : termLabel(c.term)}, ${credits(c.credits)}`,
    ),
  );
  const why = "ICU's course list for this is not complete here, so it is not checked.";
  return el(
    "li",
    "grad-line",
    el(
      "details",
      "",
      el(
        "summary",
        "flex min-h-11 flex-wrap items-center gap-3 py-2",
        el("span", "grad-name min-w-0 grow basis-56 font-semibold wrap-anywhere", l.label),
        el("span", "", `${formatCredits(l.earned)} of ${credits(l.min)}`),
        el("span", `rounded-full border px-2 py-1 text-xs font-semibold ${look}`, state),
      ),
      el(
        "div",
        "pb-3 pl-5 text-ink-soft wrap-anywhere",
        ...(l.status === "unchecked" ? [el("p", "", why)] : []),
        courses.length > 0 ? el("ul", "", ...courses) : el("p", "", "No recorded courses here."),
      ),
    ),
  );
}

/** What the counts leave out: open choices and required courses. In the summary, or that could read as complete. */
function gaps(rules: Rules, profile: Profile, missing: string[]) {
  const track = rules.tracks.find((t) => t.id === profile.track);
  const open = [
    ...(rules.tracks.length > 0 && !track ? ["language program"] : []),
    ...(profile.majors[0] ? [] : [profile.pattern === "double" ? "first major" : "major"]),
    ...(profile.pattern === "single" || profile.majors[1]
      ? []
      : [profile.pattern === "double" ? "second major" : "minor"]),
  ];
  const out: string[] = [];
  if (open.length > 0) out.push(`Not checked until you choose: ${open.join(", ")}.`);
  if (track ? !track.lines.some((l) => l.min > 0) : rules.tracks.length === 0) {
    out.push("Credits that depend on the language program are not checked for this choice.");
  }
  if (rules.required.length === 0) out.push("Required courses are not checked.");
  else if (missing.length === 0) out.push("Required courses: all passed.");
  else out.push(`Required and not in your passed courses: ${missing.join(", ")}.`);
  return out;
}

/** What the student should know to read the lines. */
function notes(rules: Rules, lines: LineResult[], left: number) {
  const { passed } = data;
  const records = () => link("/records", "Open your records");
  const repeated = repeatedCodes(passed, rules.thesis);
  const out: (Node | string)[][] = [];
  if (passed.length === 0) out.push(["No passed courses in your records yet. ", records()]);
  if (left > 0) {
    const text =
      left === 1 ? "credit is marked not counted and is" : "credits are marked not counted and are";
    out.push([
      `${formatCredits(left)} ${text} left out. For a course over several terms, tick Counts in total in its last term. `,
      records(),
    ]);
  }
  if (repeated.length > 0) {
    out.push([
      `Passed more than once and counted each time: ${repeated.join(", ")}. If one should count once, untick Counts in total on the other. `,
      records(),
    ]);
  }
  if (lines.some((l) => l.status === "short")) {
    out.push([
      "Each course counts for one line, and Foundation also sees the foundation courses of your majors. A line can show credits to go because of how your courses were placed, not because a course is missing.",
    ]);
  }
  return out.map((parts) => el("li", "", ...parts));
}

function render() {
  const year = pick(select("entryYear"), String(saved.entryYear ?? enrolledYear ?? ""));
  const found = data.rules.find((r) => String(r.entryYear) === year);
  const parsed = found && parseRules(found.body);
  const status = $("grad-status");
  source.href = found?.sourceUrl ?? official.href;
  source.textContent = found ? `Source of the ${year} rules` : official.text;
  $("grad-more").hidden = !parsed?.ok;
  $("grad-result").hidden = !parsed?.ok;
  if (!year) status.textContent = "Choose your entry year.";
  else if (!parsed) {
    status.replaceChildren(
      "No rules for your year yet. ",
      link(official.href, "See ICU's official page"),
    );
  } else if (!parsed.ok) {
    status.textContent = `The rules for ${year} cannot be read, so nothing is compared.`;
  } else {
    const { rules } = parsed;
    const profile = showChoices(Number(year), rules);
    const { total, lines, missingRequired, leftOut } = check(data.passed, rules, profile);
    const count = (s: LineResult["status"]) => lines.filter((l) => l.status === s).length;
    const counts = `By your own records: ${formatCredits(total.earned)} of ${credits(total.min)}. Of ${lines.length} lines, ${count("met")} met, ${count("short")} with credits to go, ${count("unchecked")} not checked.`;
    status.textContent = [counts, ...gaps(rules, profile, missingRequired)].join(" ");
    $("grad-notes").replaceChildren(...notes(rules, lines, leftOut));
    $("grad-lines").replaceChildren(...[total, ...lines].map(row));
  }
}

form.addEventListener("submit", (e) => e.preventDefault()); // Enter on a radio must not reload
form.addEventListener("change", (e) => {
  const { name, value } = e.target as HTMLInputElement | HTMLSelectElement;
  if (name === "entryYear") {
    if (value) saved.entryYear = Number(value);
    else delete saved.entryYear; // back to the year from the timetable
  } else if (name === "track") saved.track = value;
  else if (name === "pattern") saved.pattern = value as Profile["pattern"];
  else saved.majors = [select("major0").value, select("major1").value];
  save();
  render();
});

render();
page.hidden = false;
