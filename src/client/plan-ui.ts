// The open plan: adding and removing courses, the plan bar and its dialogs. plans.ts saves them.
import type { Course } from "../timetable/catalog";
import { blocksOf, clockRange, refusalMessage } from "../timetable/grid";
import { canAdd } from "../timetable/plan";
import {
  addPlan,
  type Conflict,
  displayName,
  edit,
  getPlan,
  movePlan,
  removePlan,
  setActive,
  slotsOf,
} from "../timetable/store";
import { formatSlots, shortDay, termLabel } from "../timetable/terms";
import {
  $,
  button,
  closeDialog,
  courses,
  el,
  firstTap,
  onClick,
  onDismiss,
  onEsc,
  say,
} from "./dom";
import {
  closeCalendar,
  closeSheet,
  downloadCalendar,
  openCalendar,
  openSheet,
  toolOpener,
} from "./export";
import { dragging, pulse, renderPlan, rescueFocus } from "./grid";
import { renderList, syncButtons } from "./list";
import * as plans from "./plans";
import { draft, me, planCourses, planIds, slotNo, state, times } from "./state";

export let clashTimer = 0;

export function addCourse(c: Course) {
  const plan = planCourses();
  const result = canAdd(plan, c, times);
  if (!result.ok) {
    const shown = result.reason === "clash" && $("tt-plan").offsetParent !== null;
    say(refusalMessage(c, result, plan, times), shown);
    if (shown) {
      renderPlan({ course: c, ok: false }); // show where it would have gone, briefly
      clearTimeout(clashTimer);
      clashTimer = window.setTimeout(() => {
        clashTimer = 0;
        if (!dragging) renderPlan();
      }, 1800);
    }
    for (const id of result.with) pulse(id);
    return;
  }
  plans.change((s) => edit(s, state.term, slotNo(), { courseIds: [...planIds(), c.id] }));
  afterChange(`Added ${c.code}.`);
}

export function removeCourse(c: Course) {
  const blocks = document.querySelectorAll(`[data-block="${c.id}"]`);
  const { term } = state; // another plan may be open when the fade ends
  const slot = slotNo();
  const finish = () => {
    plans.change((s) =>
      edit(s, term, slot, {
        courseIds: getPlan(s, term, slot).courseIds.filter((id) => id !== c.id),
      }),
    );
    afterChange(`Removed ${c.code}.`);
    rescueFocus();
  };
  if (!blocks.length || matchMedia("(prefers-reduced-motion: reduce)").matches) return finish();
  for (const b of blocks) b.classList.add("tt-out"); // fade out first, then really remove
  window.setTimeout(finish, 190);
}

function afterChange(message: string) {
  say(message);
  renderPlan();
  if (state.slot) renderList();
  syncButtons();
}

export function openDetail(c: Course) {
  const dlg = $<HTMLDialogElement>("tt-detail");
  $("tt-detail-title").textContent = [c.code, c.section, c.title].filter(Boolean).join(" ");
  const rows: [string, string][] = [
    ["Japanese title", c.titleJa],
    ["Instructors", c.instructors.join(", ")],
    ["Times", formatSlots(c.slots, c.practice)],
    [
      "Hours",
      blocksOf([c], times)
        .map((b) => `${shortDay(b.day)} ${clockRange(b)}`)
        .join(", "),
    ],
    ["Credits", c.creditsText],
    ["Room", c.room],
    ["Mode", c.mode],
    ["Note", c.note],
  ];
  $("tt-detail-body").replaceChildren(
    ...rows.flatMap(([k, v]) => (v ? [el("dt", "", k), el("dd", "", v)] : [])),
  );
  dlg.dataset.id = c.id;
  $("tt-detail-remove").textContent = planIds().includes(c.id) ? "Remove from plan" : "Add to plan";
  $<HTMLAnchorElement>("tt-detail-ratings").href =
    `/ratings/course/${encodeURIComponent(c.code)}?term=${state.term}`;
  // The page links to /reports/new: only the query is the course's.
  $<HTMLAnchorElement>("tt-detail-report").search = `id=${c.id}&term=${state.term}`;
  dlg.showModal();
}

export function renderPlanBar() {
  const ref = { term: state.term, slot: slotNo() };
  // The bar is rebuilt (also after every save): the focused button stays focused.
  const held = $("tt-plans").contains(document.activeElement)
    ? (document.activeElement as HTMLElement)
    : null;
  const again = held?.dataset.slot ? `[data-slot="${held.dataset.slot}"]` : held && `#${held.id}`;
  const more = $("tt-open-menu");
  more.hidden = false;
  more.ariaLabel = `Options for ${displayName(ref.slot, draft().name)}`;
  const slots = slotsOf(plans.current(), state.term);
  const add = button("tt-more-btn");
  add.id = "tt-new-plan";
  add.disabled = slots.length === 3;
  if (add.disabled) {
    add.textContent = "Max 3";
    add.ariaLabel = "New plan: at most 3 plans a term";
  } else {
    // The label also replaces the text for a screen reader.
    add.replaceChildren(el("span", "tt-long", "New plan"), el("span", "tt-short"));
    add.ariaLabel = "New plan";
  }
  $("tt-plans").replaceChildren(
    $("tt-plans").querySelector("legend") as HTMLElement,
    ...slots.map((n) => {
      const b = button("", displayName(n, getPlan(plans.current(), state.term, n).name));
      b.dataset.slot = String(n);
      b.ariaPressed = String(n === ref.slot);
      return b;
    }),
    add,
    more,
  );
  if (again) $("tt-plans").querySelector<HTMLButtonElement>(again)?.focus();
  const s = plans.status(ref);
  const line = $("tt-save");
  line.textContent = s.text;
  line.dataset.kind = s.kind;
  $("tt-save-now").hidden = !(s.kind === "dirty" || s.kind === "refused");
  const signIn = $<HTMLAnchorElement>("tt-sign-in");
  signIn.hidden = s.kind !== "ended";
  // Without storage the plan lives in this page only, so the page must stay open.
  signIn.target = plans.storageWorks() ? "" : "_blank";
}

/** Everything that depends on which plan is open or what the account sent. */
export function refreshAll() {
  $("tt-away").hidden = !!me; // the times came with no other call
  $("tt-offline").hidden = plans.synced();
  renderPlanBar();
  renderPlan();
  renderList();
}

function switchSlot(n: number) {
  plans.change((s) => setActive(s, state.term, n), { quiet: true });
  state.slot = null;
  refreshAll();
}

/** What the Options dialog was opened for: its plan and the plan's content at that time. */
let menuFor: { slot: number; content: string } | null = null;

const contentOf = (n: number) => {
  const d = getPlan(plans.current(), state.term, n);
  return JSON.stringify([d.name, d.courseIds]);
};

/** The plan the open dialog acts on, or null after closing it when that plan has changed since. */
function menuPlan(): number | null {
  // A second tap while the dialog is closing is not a second request.
  if ($("tt-menu").classList.contains("tt-closing")) return null;
  const t = menuFor;
  if (t && slotsOf(plans.current(), state.term).includes(t.slot) && contentOf(t.slot) === t.content)
    return t.slot;
  menuFor = null;
  closeMenuToOptions();
  say("This plan changed. Open Options again.");
  return null;
}

function openMenu() {
  const dlg = $<HTMLDialogElement>("tt-menu");
  menuFor = { slot: slotNo(), content: contentOf(slotNo()) };
  $<HTMLInputElement>("tt-name").value = draft().name;
  $<HTMLInputElement>("tt-name").placeholder = displayName(slotNo(), "");
  $("tt-clear").textContent = "Clear this plan";
  $("tt-delete").textContent = "Delete this plan";
  const order = slotsOf(plans.current(), state.term);
  const i = order.indexOf(slotNo());
  $<HTMLButtonElement>("tt-earlier").disabled = i <= 0;
  $<HTMLButtonElement>("tt-later").disabled = i < 0 || i >= order.length - 1;
  $<HTMLButtonElement>("tt-delete").disabled = order.length === 1;
  dlg.showModal();
}

export function ask(c: Conflict): Promise<"mine" | "saved"> {
  const dlg = $<HTMLDialogElement>("tt-conflict");
  const mine = getPlan(plans.current(), c.term, c.slot).courseIds.length;
  const saved = c.server.courseIds.length;
  $("tt-conflict-text").textContent =
    `${termLabel(c.term)}, ${displayName(c.slot, c.server.name)}: this device has ${courses(mine)} and your account has ${saved}. Which one should stay?`;
  return new Promise((resolve) => {
    const done = (choice: "mine" | "saved") => {
      dlg.onclose = null;
      closeDialog(dlg, () => resolve(choice));
    };
    // Set, not added: the next conflict replaces them, so none pile up.
    $("tt-keep-mine").onclick = () => done("mine");
    $("tt-use-saved").onclick = () => done("saved");
    dlg.oncancel = (e) => e.preventDefault(); // a choice is needed: Esc does nothing
    dlg.onclose = () => dlg.showModal(); // closed without an answer by any other route: open it again
    dlg.showModal();
  });
}

function newPlan() {
  const added = addPlan(plans.current(), state.term);
  if (!added) return;
  plans.change(() => setActive(added.store, state.term, added.slot));
  state.slot = null;
  say("Plan added.");
  refreshAll();
  document.querySelector<HTMLButtonElement>(`#tt-plans [data-slot="${added.slot}"]`)?.focus();
}

/** Closes the Options dialog and puts focus on the Options button, which the bar re-rendered. */
function closeMenuToOptions() {
  const menu = $<HTMLDialogElement>("tt-menu");
  if (menu.classList.contains("tt-closing")) return; // a tool chosen just before keeps the focus
  closeDialog(menu, () => $("tt-open-menu").focus());
}

/** Swaps the plan the dialog was opened for with its neighbour and keeps it open. */
function movePlanBy(by: -1 | 1) {
  const from = menuPlan();
  if (from === null) return;
  plans.change((s) => setActive(movePlan(s, state.term, from, by), state.term, from));
  refreshAll();
  closeMenuToOptions();
  say("Plan moved.");
}

export function wireDraft() {
  onClick("tt-plans", (e) => {
    const t = e.target as HTMLElement;
    const b = t.closest<HTMLButtonElement>("[data-slot]");
    if (b?.dataset.slot) switchSlot(Number(b.dataset.slot));
    else if (t.closest("#tt-new-plan")) newPlan();
    else if (t.closest("#tt-open-menu")) openMenu();
  });
  const menu = $<HTMLDialogElement>("tt-menu");
  for (const id of ["tt-menu-close", "tt-menu-close-end"]) onClick(id, closeMenuToOptions);
  onEsc(menu, closeMenuToOptions);
  // A tool opens once the menu has faded out: two dialogs never overlap.
  for (const [id, open] of [
    ["tt-menu-calendar", openCalendar],
    ["tt-menu-sheet", openSheet],
  ] as const)
    onClick(id, () => {
      if (menuPlan() !== null) closeDialog(menu, open);
    });
  onClick("tt-name-save", () => {
    const slot = menuPlan();
    if (slot === null) return;
    const name = $<HTMLInputElement>("tt-name").value.trim();
    plans.change((s) => edit(s, state.term, slot, { name }));
    closeMenuToOptions();
    refreshAll();
  });
  onClick("tt-clear", () => {
    const slot = menuPlan();
    if (slot === null) return;
    if (firstTap("tt-clear")) return;
    plans.change((s) => edit(s, state.term, slot, { name: "", courseIds: [] }));
    closeMenuToOptions();
    say("Plan cleared.");
    refreshAll();
  });
  onClick("tt-earlier", () => movePlanBy(-1));
  onClick("tt-later", () => movePlanBy(1));
  onClick("tt-delete", () => {
    const slot = menuPlan();
    if (slot === null) return;
    if (firstTap("tt-delete")) return;
    // The plan that now sits where the deleted one was, or the last one.
    const at = slotsOf(plans.current(), state.term).indexOf(slot);
    const next = removePlan(plans.current(), state.term, slot);
    const left = slotsOf(next, state.term);
    plans.change(() => setActive(next, state.term, left[Math.min(at, left.length - 1)] as number));
    refreshAll();
    closeMenuToOptions();
    say("Plan deleted.");
  });
  onClick("tt-save-now", () => void plans.flush());
  onClick("tt-open-calendar", openCalendar);
  onClick("tt-cal-download", downloadCalendar);
  onClick("tt-cal-close", closeCalendar);
  onClick("tt-open-sheet", openSheet);
  onClick("tt-sheet-print", () => window.print());
  onClick("tt-sheet-back", () => {
    closeSheet();
    toolOpener("tt-open-sheet").focus();
  });
  const cal = $<HTMLDialogElement>("tt-calendar");
  onDismiss(cal, closeCalendar);
}
