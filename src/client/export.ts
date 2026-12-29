// Taking the plan elsewhere: the calendar file and the registration sheet.
import { calendarFile, TERM_DATES } from "../timetable/calendar";
import { formatCredits, sheetRows, totalCredits } from "../timetable/plan";
import { displayName, getPlan } from "../timetable/store";
import { termLabel } from "../timetable/terms";
import { $, closeDialog, el, root } from "./dom";
import * as plans from "./plans";
import { coursesOf, me, planCourses, planIds, slotNo, state, times } from "./state";

/** Saves the calendar as a file the browser downloads. No request is made. */
export function downloadCalendar() {
  const url = URL.createObjectURL(new Blob([calendarText], { type: "text/calendar" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `icu-${state.term}-plan${slotNo()}.ics`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000); // some browsers need the link a while
}

/** The button a tool's dialog gives the focus back to: the three dots on a phone, where the tool's own button is hidden. */
export function toolOpener(id: "tt-open-calendar" | "tt-open-sheet") {
  return $(id).offsetParent ? $(id) : $("tt-open-menu");
}

export function setView(view: "courses" | "plan") {
  closeSheet();
  root.dataset.view = view;
  for (const b of root.querySelectorAll<HTMLButtonElement>("[data-view-button]")) {
    b.ariaPressed = String(b.dataset.viewButton === view);
  }
}

// The Calendar dialog: the plan as a calendar file. The file is built when the dialog opens.
let calendarText = "";

export function openCalendar() {
  const dates = TERM_DATES[state.term];
  const saved = me && times; // a file with outdated times would be wrong for the whole term
  const plan = planCourses();
  const made = saved && calendarFile(plan, state.term, saved, new Date());
  const ready = !!made && made.left.length < plan.length; // else the file would hold no class
  calendarText = ready ? made.text : "";
  $("tt-cal-dates").hidden = !ready;
  if (dates)
    $("tt-cal-dates").textContent =
      `${termLabel(state.term)} classes: ${dates.first} to ${dates.last}`;
  const left = $("tt-cal-left");
  left.replaceChildren(
    ...(made?.left ?? []).map(({ course, why }) =>
      el(
        "li",
        "",
        `${course.code} ${course.title}: not in the file, ${why === "recess" ? "meets in a recess" : "no class time"}`,
      ),
    ),
  );
  left.hidden = !made?.left.length;
  $("tt-cal-help").hidden = !ready;
  $("tt-cal-download").hidden = !ready;
  const blocked = $("tt-cal-blocked");
  blocked.hidden = ready;
  blocked.textContent = !saved
    ? "Period times could not be loaded. Reload to export."
    : !made
      ? `${termLabel(state.term)} has no class dates yet.`
      : "No course in this plan has a weekly class to export.";
  $<HTMLDialogElement>("tt-calendar").showModal();
}

export function closeCalendar() {
  closeDialog($<HTMLDialogElement>("tt-calendar"), () => toolOpener("tt-open-calendar").focus());
}

// The registration sheet: the plan as a printable table. It replaces the grid and the course list.
export function renderSheet() {
  const term = state.term;
  const slot = slotNo();
  const plan = planCourses();
  const rows = sheetRows(planIds(), coursesOf(term));
  $("tt-sheet-title").textContent =
    `${termLabel(term)} · ${displayName(slot, getPlan(plans.current(), term, slot).name)}`;
  $("tt-sheet-rows").replaceChildren(
    ...rows.map((r) => {
      const tr = el("tr");
      for (const [label, text] of [
        ["Course no.", r.id],
        ["Course", r.code],
        ["Title", r.title],
        ["Periods", r.periods],
        ["Credits", r.credits],
      ] as const) {
        const td = el("td");
        // The periods may wrap after a comma, never inside one such as "1/TU".
        if (label === "Periods")
          td.replaceChildren(...(text.match(/[^,]+,?/g) ?? []).flatMap((s) => [s, el("wbr")]));
        else td.textContent = text;
        td.dataset.label = label;
        tr.appendChild(td);
      }
      return tr;
    }),
  );
  const partial = rows.length > plan.length ? ", without the courses not in the list" : "";
  $("tt-sheet-total").textContent = plan.length
    ? `${formatCredits(totalCredits(plan))} credits${partial}`
    : "Credits not known";
}

export function openSheet() {
  setView("plan"); // paper is as narrow as a phone, where the other view hides the sheet
  renderSheet();
  root.dataset.sheet = "open";
  $("tt-sheet").hidden = false;
  $("tt-sheet-title").focus();
}

export function closeSheet() {
  delete root.dataset.sheet;
  $("tt-sheet").hidden = true;
}
