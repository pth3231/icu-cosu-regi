// The term row, the Terms dialog and what changed in a term's courses.
import { planClashes } from "../timetable/plan";
import type { Change } from "../timetable/seen";
import {
  addTerm,
  displayName,
  edit,
  getPlan,
  removeTerm,
  type Store,
  setActive,
  setEnrolled,
  shownTerms,
  slotsOf,
} from "../timetable/store";
import { formatSlots, KEEP_YEARS, termAge, termLabel } from "../timetable/terms";
import * as seen from "./changes";
import { $, button, closeDialog, courses, el, fail, firstTap, say } from "./dom";
import { noCourses } from "./list";
import { refreshAll } from "./plan-ui";
import * as plans from "./plans";
import {
  courseById,
  coursesOf,
  loadCatalog,
  PAGE,
  planCourses,
  slotNo,
  state,
  times,
} from "./state";

/** Every course in any plan of the term: its changes are kept, whichever plan it is in. */
function termPlanned(term: string): string[] {
  const s = plans.current();
  return slotsOf(s, term).flatMap((n) => getPlan(s, term, n).courseIds);
}

/** The planned courses that the loaded course list of the term does not have. */
export const unknown = (term: string) =>
  state.catalogs.has(term) ? termPlanned(term).filter((id) => !courseById(id, term)) : [];

/** Takes the snapshot of the term's plans. Only with its course list loaded, so a failed load keeps the old one. */
export function trackChanges(term: string) {
  const catalog = state.catalogs.get(term);
  if (catalog) seen.track(term, termPlanned(term), catalog.courses);
}

/**
 * Shows the term's plans, without the courses that are no longer offered. The browser may have kept an
 * older list than the one a course was added from, so only the newest list can take a course out.
 */
export async function showPlans(term: string, outdated = unknown(term).length > 0) {
  if (outdated) {
    refreshAll();
    if (!(await loadCatalog(term, "no-cache")) || term !== state.term) return;
  }
  trackChanges(term); // before they are taken out: they are still reported
  const gone = unknown(term);
  for (const n of [1, 2, 3]) {
    const ids = getPlan(plans.current(), term, n).courseIds;
    const courseIds = ids.filter((id) => !gone.includes(id));
    if (courseIds.length < ids.length) plans.change((s) => edit(s, term, n, { courseIds }));
  }
  // Storage that works shows the courses in the change notice instead.
  if (gone.length && !seen.works())
    say(`No longer offered and removed from your plans: ${courses(gone.length)}.`);
  refreshAll();
}

/** Codes that overlap the course inside a plan. Courses of different plans may overlap: they are options. */
function overlapping(id: string): string[] {
  const s = plans.current();
  const codes = slotsOf(s, state.term)
    .flatMap((n) => planClashes(planCourses(getPlan(s, state.term, n).courseIds), times))
    .flatMap(([a, b]) => (a.id === id ? b.code : b.id === id ? a.code : []));
  return [...new Set(codes)];
}

function changeItem(ch: Change): HTMLLIElement {
  const li = el("li", "tt-change") as HTMLLIElement;
  const lines = [el("p", "font-bold", ch.code ? `${ch.code} ${ch.title}` : `Course no. ${ch.id}`)];
  if (ch.removed) lines.push(el("p", "", "No longer offered"));
  for (const f of ch.fields) {
    const show = (v: string) =>
      f.field === "time" ? formatSlots(v ? v.split(",") : []) : v || "none";
    const label = f.field.replace(/./, (first) => first.toUpperCase());
    const text = `${label}: Was ${show(f.before)}. Now ${show(f.after)}.`;
    lines.push(el("p", "", text));
  }
  const overlap = overlapping(ch.id);
  if (overlap.length) lines.push(el("p", "", `Now overlaps ${overlap.join(", ")}`));
  li.replaceChildren(...lines);
  return li;
}

// The Course changes dialog: what changed in the open term's plans since the notice was dismissed.
export function openChanges() {
  $("tt-changes-list").replaceChildren(...seen.changes(state.term, coursesOf()).map(changeItem));
  $<HTMLDialogElement>("tt-changes").showModal();
}

function renderTerms() {
  const box = $("tt-terms");
  box.replaceChildren(
    ...state.terms.map((t) => {
      const b = button("", t);
      b.dataset.term = t;
      b.setAttribute("aria-label", `${t}, ${termLabel(t)}`); // starts with the visible text
      b.setAttribute("aria-pressed", String(t === state.term));
      return b;
    }),
  );
  const picked = box.querySelector<HTMLElement>('[aria-pressed="true"]');
  if (picked) keepInView(picked, box);
  markFades(box);
}

/** Scrolls the row, never the page, so that the chip sits inside the row's visible part. */
function keepInView(chip: HTMLElement, row: HTMLElement) {
  const r = chip.getBoundingClientRect();
  const box = row.getBoundingClientRect();
  // Clear of the edge fades (2rem); the browser clamps at both ends.
  row.scrollLeft += Math.min(0, r.left - box.left - 32) || Math.max(0, r.right - box.right + 32);
}

/** A fade shows on an edge only when there are chips past that edge. */
export function markFades(row: HTMLElement) {
  const padEnd = Number.parseFloat(getComputedStyle(row).paddingRight) || 0; // not content
  row.classList.toggle("more-start", row.scrollLeft > 1);
  row.classList.toggle("more-end", row.scrollLeft + row.clientWidth < row.scrollWidth - padEnd - 1);
}

/** The chips: the student's terms, without any past the retention limit. */
const visibleTerms = (s: Store) =>
  shownTerms(s, state.catalogTerms).filter((t) => termAge(t, plans.today()) !== "obsolete");

export function refreshTerms() {
  const next = visibleTerms(plans.current());
  if (next.join() === state.terms.join()) return;
  state.terms = next;
  renderTerms();
}

let picks = 0;

export let listed = ""; // the term whose list was last shown

export async function pickTerm(term: string) {
  const pick = ++picks;
  const before = { shown: state.shown, slot: state.slot };
  state.term = term;
  state.shown = PAGE;
  state.slot = null;
  plans.change((s) => setActive(s, term, slotNo()), { quiet: true });
  renderTerms();
  if (!state.catalogTerms.includes(term)) {
    // No course list file for this term: nothing to fetch, and saved courses are left alone.
    $("tt-error").hidden = true;
    refreshAll();
    return;
  }
  const ready = state.catalogs.has(term) || (await loadCatalog(term));
  if (pick !== picks) return; // a later click won
  if (ready) {
    // Held: this list and the one shown before, which stays usable if it cannot be read again. An
    // older one is read again from the browser's copy (public/_headers).
    for (const t of state.catalogs.keys()) if (t !== term && t !== listed) state.catalogs.delete(t);
    listed = term;
    $("tt-error").hidden = true;
    return showPlans(term);
  }
  // Show the last list again rather than a blank page. With none yet, keep the chosen term.
  if (listed && state.terms.includes(listed)) {
    Object.assign(state, before, { term: listed });
    plans.change((s) => setActive(s, listed, slotNo()), { quiet: true });
    renderTerms();
  }
  // Nothing to fall back to: never leave another term's courses on screen under this one.
  else noCourses();
  refreshAll();
  fail();
}

// The Terms dialog: add, remove and enrolment. It acts on the term it was opened for.
let termFor: { term: string; content: string } | null = null;

export const termsDialog = () => $<HTMLDialogElement>("tt-terms-dialog");

export const closeTerms = () => closeDialog(termsDialog(), () => $("tt-edit-terms").focus());

const termMsg = (text: string) => {
  $("tt-terms-msg").textContent = text;
};

export const focusChip = () =>
  $("tt-terms").querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();

/** The plan contents of a term: a change to them since the dialog opened is refused. */
function termContent(term: string): string {
  const s = plans.current();
  return JSON.stringify(
    [1, 2, 3].map((n) => [getPlan(s, term, n).name, getPlan(s, term, n).courseIds]),
  );
}

/** The term the dialog acts on, or null (closing, or changed since it opened). */
function termPlan(): string | null {
  const dlg = termsDialog();
  if (dlg.classList.contains("tt-closing")) return null;
  const t = termFor;
  if (t && t.term === state.term && termContent(t.term) === t.content) return t.term;
  termFor = null;
  closeDialog(dlg);
  say("This term changed. Open Terms again.");
  return null;
}

function removeText(term: string): string {
  const s = plans.current();
  const named: string[] = [];
  for (const n of [1, 2, 3]) {
    const d = getPlan(s, term, n);
    if (d.name === "" && d.courseIds.length === 0) continue;
    const count = d.courseIds.length;
    named.push(`${displayName(n, d.name)} (${courses(count)})`);
  }
  if (named.length === 0) return `${term} has no plans. It leaves your list.`;
  return `Removing ${term} deletes ${named.join(", ")}.`;
}

function showEnrolled() {
  const e = plans.current().terms?.enrolled;
  $("tt-enrolled-text").textContent = e
    ? `You enrolled in ${termLabel(e)}. Earlier terms are hidden unless they hold a plan.`
    : "No enrolment set. Every term from the course list is shown.";
  $<HTMLButtonElement>("tt-enroll-clear").disabled = !e;
}

export function openTerms() {
  const dlg = termsDialog();
  termFor = { term: state.term, content: termContent(state.term) };
  termMsg("");
  $("tt-remove").textContent = "Remove this term";
  $<HTMLButtonElement>("tt-remove").disabled = state.terms.length <= 1;
  $("tt-remove-text").textContent = removeText(state.term);
  showEnrolled();
  dlg.showModal();
}

/** The term typed to add or to enrol in, or null after saying what is wrong with it. */
function typedTerm(to: "add" | "enroll"): string | null {
  const year = Number($<HTMLInputElement>(`tt-${to}-year`).value);
  const term = `${year}${$<HTMLElement & { value: string }>(`tt-${to}-season`).value}`;
  if (!Number.isInteger(year) || year < 2000 || year > 2100)
    termMsg("Enter a year from 2000 to 2100.");
  else if (termAge(term, plans.today()) === "future")
    termMsg(`${term} is more than ${KEEP_YEARS} years ahead.`);
  else return term;
  return null;
}

export function addFromTerms() {
  const t = termPlan();
  if (t === null) return;
  const term = typedTerm("add");
  if (!term) return;
  if (termAge(term, plans.today()) === "obsolete")
    return termMsg(`The ${term} schedule is obsolete: it is over ${KEEP_YEARS} years old.`);
  const s = plans.current();
  if (shownTerms(s, state.catalogTerms).includes(term))
    return termMsg(`${term} is already in your list.`);
  const next = addTerm(s, term, state.catalogTerms);
  if (!next) return termMsg("The list is full.");
  if (!shownTerms(next, state.catalogTerms).includes(term))
    return termMsg(`${term} is before the term you enrolled in.`);
  plans.change((x) => addTerm(x, term, state.catalogTerms) ?? x);
  void pickTerm(term); // renders the chips before focus moves to the new one
  closeDialog(termsDialog(), focusChip);
}

export function removeFromTerms() {
  const t = termPlan();
  if (t === null) return;
  if (firstTap("tt-remove")) return;
  // The term after the removed one, or the one before it when it was last.
  const at = state.terms.indexOf(t);
  const after = visibleTerms(removeTerm(plans.current(), t));
  const nearest = after[Math.min(at, after.length - 1)] ?? after[0];
  plans.change((s) => removeTerm(s, t));
  const selected = t === state.term;
  if (selected && nearest) void pickTerm(nearest);
  say(`${t} removed from your list.`);
  closeDialog(termsDialog(), () => (selected ? focusChip() : $("tt-edit-terms").focus()));
}

export function enrollFromTerms() {
  const t = termPlan();
  if (t === null) return;
  const term = typedTerm("enroll");
  if (!term) return;
  plans.change((s) => setEnrolled(s, term));
  // Earlier terms may have dropped out of the list: move to the enrolled term if so.
  if (!state.terms.includes(state.term)) void pickTerm(term);
  closeTerms();
}

export function clearEnrolled() {
  if (termPlan() === null) return;
  plans.change((s) => setEnrolled(s, null));
  closeTerms();
}
