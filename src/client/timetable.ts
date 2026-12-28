// The script of the timetable page: connects the controls and starts it.
import type { Day } from "../timetable/schedule";
import { jstDate, KEEP_YEARS, openingTerm, sortTerms } from "../timetable/terms";
import * as seen from "./changes";
import { $, closeDialog, fail, onBackdrop, onClick, onEsc, root, say } from "./dom";
import { wireDrag } from "./drag";
import { setView } from "./export";
import { dragging, previewCard, renderNotice, renderPlan, rescueFocus } from "./grid";
import { noCourses, refilter, renderList } from "./list";
import { addCourse, ask, openDetail, removeCourse, renderPlanBar, wireDraft } from "./plan-ui";
import * as plans from "./plans";
import {
  type Answer,
  courseById,
  coursesOf,
  get,
  loadCatalog,
  PAGE,
  planCourses,
  planIds,
  state,
  takeAnswer,
} from "./state";
import {
  addFromTerms,
  clearEnrolled,
  closeTerms,
  enrollFromTerms,
  focusChip,
  markFades,
  openChanges,
  openTerms,
  pickTerm,
  refreshTerms,
  removeFromTerms,
  showPlans,
  termsDialog,
  trackChanges,
  unknown,
} from "./terms";

function wire() {
  wireDrag();
  // The grid fits the room it has: redraw when that changes (window resize, view switch on a phone).
  let lastRoom = 0;
  new ResizeObserver(() => {
    const room = $("tt-gridwrap").clientHeight;
    if (Math.abs(room - lastRoom) < 2 || dragging) return;
    lastRoom = room;
    if (state.catalogs.has(state.term)) renderPlan();
  }).observe($("tt-gridwrap"));
  wireDraft();
  let timer = 0;
  const search = $<HTMLInputElement>("tt-text");
  state.text = search.value; // typed while the page was loading
  search.addEventListener("input", () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      state.text = search.value;
      refilter();
    }, 120);
  });
  onClick("tt-lang", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-lang]");
    if (!b) return;
    state.lang = b.dataset.lang as typeof state.lang;
    for (const x of $("tt-lang").querySelectorAll("button")) x.ariaPressed = String(x === b);
    refilter();
  });
  onClick("tt-list", (e) => {
    const target = e.target as HTMLElement;
    const b = target.closest<HTMLElement>("[data-add]");
    if (!b) {
      // Anywhere else on the card opens the details, so a course can be read before it is added.
      const info = courseById(target.closest<HTMLElement>("li[data-id]")?.dataset.id);
      if (info) openDetail(info);
      return;
    }
    const c = courseById(b.dataset.add);
    if (!c) return;
    if (planIds().includes(c.id)) removeCourse(c);
    else addCourse(c);
  });
  onClick("timetable", (e) => {
    const cell = (e.target as HTMLElement).closest<HTMLElement>("[data-period]");
    if (cell?.dataset.day) {
      const day = cell.dataset.day as Day;
      const period = Number(cell.dataset.period);
      // Tapping the picked cell again clears the time; any other cell picks it and shows the list.
      const isSuper = cell.dataset.super === "true";
      const same =
        state.slot?.day === day && state.slot.period === period && !!state.slot.super === isSuper;
      state.slot = same ? null : { day, period, super: isSuper };
      renderPlan();
      refilter();
      if (!same) setView("courses");
      return;
    }
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-block]");
    const c = courseById(b?.dataset.block);
    if (c) openDetail(c);
  });
  onClick("tt-notice", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (btn?.dataset.changes !== undefined) return openChanges();
    const c = courseById(btn?.dataset.course);
    if (c) openDetail(c);
  });
  const changesDlg = $<HTMLDialogElement>("tt-changes");
  const closeChanges = () =>
    closeDialog(changesDlg, () => {
      const btn = $("tt-notice").querySelector<HTMLElement>("[data-changes]");
      if (btn) btn.focus();
      else focusChip(); // dismissed: the button is gone
    });
  onClick("tt-changes-close", closeChanges);
  onClick("tt-changes-dismiss", () => {
    seen.dismissChanges(state.term, coursesOf());
    closeChanges();
    renderNotice(planCourses());
  });
  onBackdrop(changesDlg, closeChanges);
  onEsc(changesDlg, closeChanges);
  const dlg = $<HTMLDialogElement>("tt-detail");
  onClick("tt-detail-close", () => closeDialog(dlg));
  onClick("tt-detail-remove", () => {
    const c = courseById(dlg.dataset.id);
    closeDialog(dlg, rescueFocus); // it may close before or after the block is gone
    if (!c) return;
    if (planIds().includes(c.id)) removeCourse(c);
    else addCourse(c);
  });
  onBackdrop(dlg, () => closeDialog(dlg));
  const terms = termsDialog();
  for (const d of [dlg, terms]) onEsc(d, () => closeDialog(d));
  onClick("tt-edit-terms", openTerms);
  onClick("tt-add-go", addFromTerms);
  onClick("tt-remove", removeFromTerms);
  onClick("tt-enroll-go", enrollFromTerms);
  // A mouse has no sideways scroll: the wheel moves the term row.
  const chips = $("tt-terms");
  chips.addEventListener(
    "wheel",
    (e) => {
      if (chips.scrollWidth <= chips.clientWidth || !e.deltaY) return;
      chips.scrollLeft += e.deltaY;
      e.preventDefault();
    },
    { passive: false },
  );
  onClick("tt-enroll-clear", clearEnrolled);
  onClick("tt-terms-close", closeTerms);
  onBackdrop(terms, closeTerms);
  const cards = $("tt-list");
  const hovered = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>("li[data-id]");
  cards.addEventListener("mouseover", (e) => previewCard(hovered(e)));
  cards.addEventListener("focusin", (e) => previewCard(hovered(e)));
  cards.addEventListener("mouseleave", () => previewCard(null));
  cards.addEventListener("focusout", (e) => {
    if (!cards.contains(e.relatedTarget as Node | null)) previewCard(null);
  });
  onClick("tt-more", () => {
    state.shown += PAGE;
    renderList();
  });
  onClick("tt-terms", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-term]");
    if (b?.dataset.term) void pickTerm(b.dataset.term);
  });
  chips.addEventListener("scroll", () => markFades(chips), { passive: true });
  new ResizeObserver(() => markFades(chips)).observe(chips);
  for (const b of root.querySelectorAll<HTMLButtonElement>("[data-view-button]")) {
    b.addEventListener("click", () => setView(b.dataset.viewButton as "courses" | "plan"));
  }
}

let shown = "";

/** Puts the header, tab bar and notes of a role in place. */
function showNav(role = "guest") {
  if (role === shown) return; // replacing it would take the keyboard focus away
  shown = role;
  const own = $<HTMLTemplateElement>(`nav-${role}`).content.cloneNode(true) as DocumentFragment;
  for (const part of ["header", ".tabbar"])
    document.querySelector(part)?.replaceWith(own.querySelector(part) as Element);
  for (const e of root.querySelectorAll<HTMLElement>("[data-guest]")) e.hidden = role !== "guest";
}

async function start(): Promise<void> {
  const browser = plans.browserUser();
  const noted = Number(browser) || undefined;
  showNav(noted ? "student" : undefined); // most visitors are; the answer puts it right
  const terms = get<{ terms: { term: string }[]; majors?: string }>("/catalog/index.json");
  // While the Worker answers, fetch the course list the page will most likely open on.
  terms
    .then((index) => {
      const all = index?.body.terms.map((t) => t.term) ?? [];
      // The device's date will do here: a wrong guess costs one static file.
      const day = jstDate(Date.now());
      if (all.length) return loadCatalog(openingTerm(all, plans.lastTerm(noted), day));
    })
    .catch(() => {}); // no guess (storage blocked): the list is fetched below, where a problem is told
  const [answer, index] = await Promise.all([
    get<Answer>("/api/me", { signal: AbortSignal.timeout(8000) }),
    terms,
  ]);
  // Signed out or into another account meanwhile: the answer may be about the last one.
  if (plans.browserUser() !== browser) return start();
  const body = answer?.body;
  if (body) showNav(body.user?.role);
  // Never the device's date: with a wrong clock, plans would be removed as too old.
  const today = body?.today ?? (index?.date && jstDate(Date.parse(index.date)));
  if (!today || !index?.body?.terms) {
    noCourses();
    return fail();
  }
  takeAnswer(body);
  const user = body ? body.user?.id : noted; // no answer: the plans of whoever used this browser last
  root.dataset.today = today;
  root.dataset.signedIn = String(!!user);
  if (user) root.dataset.user = String(user);
  wire(); // not sooner: a change before the stored plans are read would overwrite them
  if (index.body.majors) {
    const row = $("tt-majors");
    row.hidden = false; // before the list is drawn, so that the list does not move
    import(root.dataset.majors as string)
      .then((script: typeof import("./majors")) =>
        script.open((keep) => {
          state.ofMajors = keep;
          refilter();
        }),
      )
      .catch(() => {
        row.textContent = "The major filter is unavailable.";
      });
  }
  seen.open(root.dataset.user);
  plans.init({
    onChange: () => {
      refreshTerms();
      // A course added now is known on the next visit. Not with a list too old for the plans.
      if (!unknown(state.term).length) trackChanges(state.term);
      renderPlanBar();
    },
    onData: () => {
      refreshTerms();
      const gone = state.term && state.catalogTerms.length && !state.terms.includes(state.term);
      // Removed or hidden elsewhere: move on rather than keep adding to it.
      if (gone) void pickTerm(state.terms.at(-1) as string);
      else if (state.catalogs.has(state.term) || !state.catalogTerms.includes(state.term)) {
        return showPlans(state.term);
      }
    },
    onRefused: (term) => showPlans(term, true),
    ask,
    onWaiting: () => {
      $("tt-signin-note").hidden = true;
      $("tt-waiting").hidden = false;
    },
    onObsolete: (terms) =>
      say(
        `${terms.join(", ")}: schedule obsolete (over ${KEEP_YEARS} years old), so it was removed.`,
      ),
  });
  state.catalogTerms = sortTerms(index.body.terms.map((t) => t.term));
  refreshTerms();
  if (state.terms.length === 0) {
    $("tt-count").textContent = "No course list has been published yet.";
    return;
  }
  const remembered = plans.current().active?.term ?? "";
  await pickTerm(openingTerm(state.terms, remembered, plans.today()));
  // Already fetched when the page was hidden before this point: these plans may be older by now.
  if (!plans.synced()) await plans.pull(body?.plans);
}

void start();
