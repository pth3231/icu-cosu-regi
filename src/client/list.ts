// The course list: its cards and their Add or Remove button.
import type { Course } from "../timetable/catalog";
import { searchCourses } from "../timetable/filter";
import { formatCredits } from "../timetable/plan";
import { formatSlots, termLabel } from "../timetable/terms";
import { $, button, courses, el } from "./dom";
import { cellRange, PAGE, planCourses, planIds, state, times } from "./state";

/** The cards in the list, so that a course that stays keeps its card. */
let cards = new Map<Course, HTMLLIElement>();

function card(c: Course): HTMLLIElement {
  const li = el("li", "tt-card") as HTMLLIElement;
  li.dataset.id = c.id;
  const head = el("p", "tt-card-head");
  head.replaceChildren(
    el("span", "tt-code", c.section ? `${c.code} ${c.section}` : c.code),
    el("span", "tt-meta", `${formatCredits((c.creditsCounted && c.credits) || 0)} cr`),
  );
  if (c.lang) head.appendChild(el("span", "tt-meta", { E: "EN", J: "JP", O: "Other" }[c.lang]));
  const title = el("p", "tt-title");
  const open = button("tt-title-btn", c.title);
  open.ariaLabel = `Details ${c.code} ${c.title}`;
  title.appendChild(open);
  li.replaceChildren(head, title);
  const sub = [c.titleJa, c.instructors.join(", ")].filter(Boolean).join(" · ");
  if (sub) li.appendChild(el("p", "tt-sub", sub));
  li.appendChild(el("p", "tt-slots", formatSlots(c.slots, c.practice)));
  const b = button("btn tt-add");
  b.dataset.add = c.id;
  li.appendChild(b);
  return li;
}

export function renderList() {
  const catalog = state.catalogs.get(state.term);
  if (!catalog) {
    // A term with no course list yet: nothing to add, and no fetch. A list still loading just waits.
    if (!state.catalogTerms.includes(state.term))
      noCourses(`No course list for ${termLabel(state.term)} yet.`);
    return;
  }
  const slot = state.slot ? cellRange(state.slot) : null;
  const found = searchCourses(
    ofMajors(catalog.courses),
    {
      text: state.text,
      lang: state.lang,
      slot,
      plan: planCourses(),
    },
    times,
  );
  cards = new Map(found.slice(0, state.shown).map((c) => [c, cards.get(c) ?? card(c)]));
  $("tt-list").replaceChildren(...cards.values());
  syncButtons();
  $("tt-more").hidden = found.length <= state.shown;
  const n = found.length;
  const what = courses(n);
  $("tt-count").textContent =
    n === 0
      ? slot
        ? "No course fits this time."
        : "No courses match."
      : slot
        ? `${what} fit this time`
        : what;
}

let ofMajors = (all: Course[]) => all;

/** Shows the list from its top, after a filter changed. The major filter (majors.ts) hands in its own. */
export function refilter(keep = ofMajors) {
  ofMajors = keep;
  state.shown = PAGE;
  renderList();
}

export function noCourses(msg = "") {
  $("tt-list").replaceChildren(...(msg ? [el("li", "tt-empty", msg)] : []));
  $("tt-more").hidden = true;
  $("tt-count").textContent = msg;
}

export function syncButtons() {
  const ids = planIds();
  for (const [c, li] of cards) {
    const b = li.lastElementChild as HTMLElement; // the Add button
    const inPlan = ids.includes(c.id);
    b.textContent = inPlan ? "Remove" : "Add";
    b.ariaLabel = `${inPlan ? "Remove" : "Add"} ${c.code}`;
    b.classList.toggle("btn-quiet", inPlan);
    b.classList.toggle("btn-primary", !inPlan);
  }
}
