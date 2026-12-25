import { calendarFile, TERM_DATES } from "../timetable/calendar";
import { type Catalog, type Course, validateCatalog } from "../timetable/catalog";
import { searchCourses } from "../timetable/filter";
import { blocksOf, clock, gridShape, lanes, periodRows, refusalMessage } from "../timetable/grid";
import {
  canAdd,
  clashes,
  formatCredits,
  planClashes,
  sheetRows,
  totalCredits,
} from "../timetable/plan";
import {
  type Day,
  OFFICIAL,
  parseSlot,
  slotRange,
  type TimeRow,
  timesFrom,
} from "../timetable/schedule";
import type { Change } from "../timetable/seen";
import {
  addPlan,
  addTerm,
  type Conflict,
  displayName,
  edit,
  getPlan,
  movePlan,
  removePlan,
  removeTerm,
  type ServerPlan,
  type Store,
  setActive,
  setEnrolled,
  shownTerms,
  slotsOf,
} from "../timetable/store";
import {
  formatPeriod,
  formatSlots,
  jstDate,
  KEEP_YEARS,
  openingTerm,
  sortTerms,
  termAge,
  termLabel,
} from "../timetable/terms";
import * as seen from "./changes";
import { makeDraggable } from "./drag";
import { downloadFile } from "./export";
import * as plans from "./plans";

const PAGE = 40;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const root = $("timetable");

/** The answer to the page's one personal call. Undefined when the Worker did not answer. */
let me:
  | {
      user: { id: number; role: string } | null;
      plans: ServerPlan[];
      times: TimeRow[]; // the saved ones: the official table applies to the rest
      today: string;
    }
  | undefined;
let times = OFFICIAL;

const state = {
  terms: [] as string[], // what the chips show: shownTerms of the plans store
  catalogTerms: [] as string[], // the terms that have a course list file (the index)
  term: "",
  catalogs: new Map<string, Catalog>(),
  text: "",
  lang: "" as "" | "E" | "J",
  shown: PAGE,
  slot: null as { day: Day; period: number; super?: boolean } | null,
};

// The shortest period stays 45px tall, the smallest comfortable tap target.
const pxMin = () =>
  45 /
  Math.min(
    ...[...Object.values(times.normal), ...Object.values(times.super)].map(([s, e]) => e - s),
  );
const PX_MAX = 1.3;
let lastGrid = { key: "", ids: new Set<string>() }; // what the grid showed last, to animate only what is new
let px = 0.75; // pixels per minute on the grid, fitted to the space by renderPlan
let dragging = false;
let previewId = ""; // the course card hovered while a time is picked: its blocks show where it would go
const HEAD = 36; // height of the day header row, px
const cellRange = (s: { day: Day; period: number; super?: boolean }) => ({
  ...slotRange({ day: s.day, period: s.period, super: !!s.super }, times),
  super: !!s.super,
});
/** True when a placed block overlaps the cell, so it cannot be picked. */
const takenAt = (
  blocks: { day: Day; start: number; end: number }[],
  s: { day: Day; period: number; super?: boolean },
) => {
  const r = cellRange(s);
  return blocks.some((b) => b.day === s.day && b.start < r.end && r.start < b.end);
};
const DAY_LABEL: Record<Day, string> = {
  M: "Mon",
  TU: "Tue",
  W: "Wed",
  TH: "Thu",
  F: "Fri",
  SA: "Sat",
};

const fail = () => {
  $("tt-error").hidden = false;
};

/** What the server answers, with its date. Null when there is no usable answer. */
async function get<T = unknown>(path: string, signal?: AbortSignal) {
  try {
    const res = await fetch(path, { signal });
    return res.ok ? { body: (await res.json()) as T, date: res.headers.get("date") ?? "" } : null;
  } catch {
    return null;
  }
}

/** One request per file for the whole visit. The files are static assets, so the browser cache keeps them too. */
async function loadCatalog(term: string): Promise<Catalog> {
  const cached = state.catalogs.get(term);
  if (cached) return cached;
  const v = validateCatalog((await get(`/catalog/${term}.json`))?.body);
  if (!v.ok) throw new Error("catalog");
  state.catalogs.set(term, v.catalog);
  return v.catalog;
}

const el = (tag: string, cls = "", text = "") => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

function card(c: Course): HTMLLIElement {
  const li = el("li", "tt-card") as HTMLLIElement;
  li.dataset.id = c.id;
  const head = el("p", "tt-card-head");
  head.appendChild(el("span", "tt-code", c.section ? `${c.code} ${c.section}` : c.code));
  head.appendChild(
    el("span", "tt-meta", `${formatCredits((c.creditsCounted && c.credits) || 0)} cr`),
  );
  if (c.lang) head.appendChild(el("span", "tt-meta", { E: "EN", J: "JP", O: "Other" }[c.lang]));
  li.appendChild(head);
  const title = el("p", "tt-title");
  const open = el("button", "tt-title-btn", c.title) as HTMLButtonElement;
  open.type = "button";
  open.setAttribute("aria-label", `Details ${c.code} ${c.title}`);
  title.appendChild(open);
  li.appendChild(title);
  const sub = [c.titleJa, c.instructors.join(", ")].filter(Boolean).join(" · ");
  if (sub) li.appendChild(el("p", "tt-sub", sub));
  li.appendChild(el("p", "tt-slots", formatSlots(c.slots, c.practice)));
  const b = el("button", "btn tt-add") as HTMLButtonElement;
  b.type = "button";
  b.dataset.add = c.id;
  li.appendChild(b);
  paintButton(li, c);
  return li;
}

const slotNo = () => {
  const listed = slotsOf(plans.current(), state.term);
  const active = plans.current().active?.slot;
  return active !== undefined && listed.includes(active) ? active : (listed[0] as number);
};
const draft = () => getPlan(plans.current(), state.term, slotNo());
const planIds = () => draft().courseIds;

const planCourses = (ids = planIds()): Course[] => {
  const catalog = state.catalogs.get(state.term);
  return ids.flatMap((id) => catalog?.courses.find((c) => c.id === id) ?? []);
};

function paintButton(li: HTMLElement, c: Course) {
  const b = li.querySelector<HTMLButtonElement>("[data-add]");
  if (!b) return;
  const inPlan = planIds().includes(c.id);
  b.textContent = inPlan ? "Remove" : "Add";
  b.setAttribute("aria-label", `${inPlan ? "Remove" : "Add"} ${c.code}`);
  b.classList.toggle("btn-quiet", inPlan);
  b.classList.toggle("btn-primary", !inPlan);
}

/** `quiet`: read out by screen readers only, when the grid's own pop-up already shows it. */
function say(message: string, quiet = false) {
  const t = $("tt-toast");
  if (message && plans.takenByOther()) message = "Nothing changed. Sign in again to edit.";
  clearTimeout(toastTimer);
  clearTimeout(toastHide);
  if (message) {
    t.classList.remove("tt-out");
    t.classList.toggle("sr-only", quiet);
    t.textContent = message;
    t.hidden = false;
    toastTimer = window.setTimeout(() => say(""), 5000);
  } else if (!t.hidden) {
    t.classList.add("tt-out"); // fade out, then hide
    toastHide = window.setTimeout(() => {
      t.hidden = true;
      t.classList.remove("tt-out");
    }, 200);
  }
}
let toastTimer = 0;
let toastHide = 0;

const afterClose = new Map<HTMLDialogElement, (() => void)[]>();
function runAfterClose(d: HTMLDialogElement) {
  const fns = afterClose.get(d) ?? [];
  afterClose.delete(d);
  for (const fn of fns) fn();
}

/**
 * Fades a dialog out before closing it. Reduced motion closes at once. `after` runs once the dialog
 * is really closed, so the next dialog cannot be closed by this one's fade.
 */
function closeDialog(d: HTMLDialogElement, after?: () => void) {
  if (after) afterClose.set(d, [...(afterClose.get(d) ?? []), after]);
  if (!d.open) return runAfterClose(d);
  if (d.classList.contains("tt-closing")) return;
  if (getComputedStyle(d).animationName === "none") {
    d.close();
    return runAfterClose(d);
  }
  d.classList.add("tt-closing");
  const done = () => {
    if (!d.classList.contains("tt-closing")) return;
    d.classList.remove("tt-closing");
    d.close();
    runAfterClose(d);
  };
  d.addEventListener("animationend", done, { once: true });
  window.setTimeout(() => d.classList.contains("tt-closing") && done(), 400);
}

/** Esc fades a dialog out too. */
function onEsc(d: HTMLDialogElement, close: () => void) {
  d.addEventListener("cancel", (e) => {
    e.preventDefault();
    close();
  });
}

function renderList() {
  const catalog = state.catalogs.get(state.term);
  if (!catalog) {
    // A term with no course list yet: nothing to add, and no fetch. A list still loading just waits.
    if (!state.catalogTerms.includes(state.term)) noCourseList();
    return;
  }
  const slot = state.slot ? cellRange(state.slot) : null;
  const found = searchCourses(
    catalog.courses,
    {
      text: state.text,
      lang: state.lang,
      slot,
      plan: planCourses(),
    },
    times,
  );
  const list = $("tt-list");
  list.replaceChildren(...found.slice(0, state.shown).map(card));
  $("tt-more").hidden = found.length <= state.shown;
  const n = found.length;
  const what = `${n} ${n === 1 ? "course" : "courses"}`;
  $("tt-count").textContent =
    n === 0
      ? state.slot
        ? "No course fits this time."
        : "No courses match."
      : state.slot
        ? `${what} fit this time`
        : what;
}

const COLOURS = 8;
/** A colour per course: picked from its code, moved on if another course in the plan has it. */
function courseColours(plan: Course[]) {
  const used = new Set<number>();
  return new Map(
    plan.map((c) => {
      let n = [...c.code].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 997, 0) % COLOURS;
      for (let i = 0; i < COLOURS && used.has(n); i++) n = (n + 1) % COLOURS;
      used.add(n);
      return [c.id, n] as const;
    }),
  );
}

/** Names the first pair of the plan that overlaps, and says how many courses changed since they were last dismissed. */
function renderNotice(plan: Course[]) {
  const [pair] = planClashes(plan, times);
  const changed = seen.changes(state.term, state.catalogs.get(state.term)?.courses ?? []);
  const box = $("tt-notice");
  const key = JSON.stringify([state.term, pair?.map((c) => c.id), changed.map((c) => c.id)]);
  if ((box.dataset.key ?? "") === key) return; // unchanged: not announced again, and focus stays
  box.dataset.key = key;
  if (!pair && !changed.length) return box.replaceChildren();
  const open = (c: Course) => {
    const btn = el("button", "tt-notice-course", c.code) as HTMLButtonElement;
    btn.type = "button";
    btn.dataset.course = c.id;
    return btn;
  };
  const parts: (Node | string)[] = [];
  if (pair)
    parts.push(
      open(pair[0]),
      " and ",
      open(pair[1]),
      el("span", "", " now overlap. Remove one."),
      ...(root.dataset.user ? [el("span", "", " Changes are not saved until then.")] : []),
    );
  if (changed.length) {
    const btn = el("button", "btn btn-quiet", "See changes") as HTMLButtonElement;
    btn.type = "button";
    btn.dataset.changes = "";
    parts.push(
      el("span", "", `${changed.length} ${changed.length === 1 ? "course" : "courses"} changed`),
      btn,
    );
  }
  box.replaceChildren(...parts);
}

/** The grid. While a card is dragged, `ghost` also shows where it would land, in green or red. */
function renderPlan(ghost?: { course: Course; ok: boolean }) {
  const plan = planCourses();
  const saved = planIds().length; // with the courses the list does not know
  if (root.dataset.sheet) {
    if (saved) renderSheet();
    else {
      closeSheet(); // first: the grid gets its room back
      rescueFocus();
    }
  }
  renderNotice(plan); // first: it takes room from the grid
  const blocks = blocksOf(plan, times);
  const at = plans.current().active;
  const key = `${state.term}/${at?.slot ?? 1}`;
  const ghostBlocks = ghost ? blocksOf([ghost.course], times) : [];
  // A placed course that now covers the picked cell ends the filter: there is no other way to clear it.
  if (state.slot && takenAt(blocks, state.slot)) {
    state.slot = null;
    renderList();
  }
  if (!state.slot) previewId = "";
  const preview =
    !ghost && state.slot && previewId && !plan.some((c) => c.id === previewId)
      ? courseById(previewId)
      : undefined;
  const previewBlocks = preview ? blocksOf([preview], times) : [];
  const shape = gridShape([...blocks, ...ghostBlocks, ...previewBlocks], times);
  const rows = periodRows(times, shape);
  // Fit the grid to the room it has, so the frame does not scroll. It scrolls inside only on tiny screens.
  const room = $("tt-gridwrap").clientHeight;
  const fit = room > 0 ? (room - HEAD - 12) / (shape.end - shape.start) : 0.75;
  px = Math.max(pxMin(), Math.min(PX_MAX, fit));
  const n = plan.length;
  $<HTMLButtonElement>("tt-open-calendar").disabled = n === 0;
  $<HTMLButtonElement>("tt-open-sheet").disabled = saved === 0;
  $<HTMLButtonElement>("tt-menu-calendar").disabled = n === 0;
  $<HTMLButtonElement>("tt-menu-sheet").disabled = saved === 0;
  const summary = $("tt-summary");
  if (n) {
    const credits = el("span", "tt-credits");
    credits.appendChild(el("b", "", formatCredits(totalCredits(plan))));
    credits.appendChild(document.createTextNode(" credits"));
    summary.replaceChildren(
      document.createTextNode(`${n} ${n === 1 ? "course" : "courses"} `),
      credits,
    );
  } else {
    summary.textContent = state.catalogTerms.includes(state.term)
      ? "No courses yet. Add one from the list."
      : saved
        ? `${saved} saved ${saved === 1 ? "course" : "courses"}, shown once this term has a course list.`
        : "No courses yet.";
  }

  const table = el("table", "tt-grid") as HTMLTableElement;
  table.appendChild(el("caption", "sr-only", `Weekly timetable, ${termLabel(state.term)}`));
  const head = el("tr");
  head.style.height = `${HEAD}px`;
  head.appendChild(el("td", "tt-corner"));
  // Super periods do not follow the rows. Their own start and end times get lines and a column.
  const marks = new Map<number, { edge: "start" | "end"; days: Set<Day> }>();
  for (const b of [...blocks, ...ghostBlocks]) {
    if (!b.super) continue;
    for (const [at, edge] of [
      [b.start, "start"],
      [b.end, "end"],
    ] as const) {
      const mark = marks.get(at) ?? { edge, days: new Set<Day>() };
      mark.days.add(b.day);
      marks.set(at, mark);
    }
  }
  // A time that is already a row line (15:25, 18:15) needs no line of its own.
  for (const [start] of Object.values(times.normal)) marks.delete(start);
  for (const d of shape.days) {
    const th = el("th", "tt-day", DAY_LABEL[d]);
    th.setAttribute("scope", "col");
    head.appendChild(th);
  }
  const thead = el("thead");
  thead.appendChild(head);
  table.appendChild(thead);
  const body = el("tbody");
  for (const row of rows) {
    const tr = el("tr", row.label === "Lunch" ? "tt-lunch" : "");
    tr.style.height = `${(row.end - row.start) * px}px`;
    const th = el("th", "tt-period");
    th.appendChild(el(row.label === "Lunch" ? "span" : "b", "", row.label));
    if (row.label !== "Lunch") {
      // The row also covers the break after the class, so print the class times, not the row's.
      const at = slotRange({ day: "M", period: Number(row.label), super: false }, times);
      th.appendChild(el("span", "tt-time", clock(at.start)));
      th.appendChild(el("span", "tt-time", clock(at.end)));
    }
    th.setAttribute("scope", "row");
    tr.appendChild(th);
    for (const d of shape.days) {
      const td = el("td", "tt-cell");
      if (row.label !== "Lunch") {
        const period = Number(row.label);
        if (!takenAt(blocks, { day: d, period })) {
          const b = el("button", "tt-cell-btn") as HTMLButtonElement;
          b.type = "button";
          b.dataset.day = d;
          b.dataset.period = String(period);
          b.setAttribute(
            "aria-pressed",
            String(state.slot?.day === d && state.slot.period === period && !state.slot.super),
          );
          b.setAttribute("aria-label", `${formatPeriod(d, period)}: show courses that fit`);
          td.appendChild(b);
        }
        // A super class has its own times, so it gets its own strip in the cell.
        if (parseSlot(`*${period}/${d}`) && !takenAt(blocks, { day: d, period, super: true })) {
          const b = el("button", "tt-super-btn", "Super") as HTMLButtonElement;
          b.type = "button";
          b.dataset.day = d;
          b.dataset.period = String(period);
          b.dataset.super = "true";
          const at = cellRange({ day: d, period, super: true });
          b.setAttribute(
            "aria-pressed",
            String(state.slot?.day === d && state.slot.period === period && !!state.slot.super),
          );
          b.setAttribute(
            "aria-label",
            `Super ${clock(at.start)} to ${clock(at.end)}, ${formatPeriod(d, period)}: show super courses that fit`,
          );
          b.title = `${clock(at.start)} to ${clock(at.end)}`;
          td.appendChild(b);
        }
      }
      tr.appendChild(td);
    }
    body.appendChild(tr);
  }
  table.appendChild(body);

  const layer = el("div", "tt-blocks");
  layer.style.top = `${HEAD}px`;
  const colours = courseColours(plan);
  const side = lanes(blocks);
  for (const [i, b] of blocks.entries()) {
    const course = plan.find((c) => c.id === b.id) as Course;
    const btn = el("button", `tt-block tt-c${colours.get(b.id)}`) as HTMLButtonElement;
    if (lastGrid.key === key && !lastGrid.ids.has(b.id)) btn.classList.add("tt-new");
    btn.type = "button";
    btn.dataset.block = b.id;
    place(btn, b, shape, side[i]);
    if ((side[i]?.of ?? 1) > 1) btn.classList.add("tt-shared");
    // The name starts with the visible text (code, and "Super" when shown), as WCAG label-in-name asks.
    const shownText = b.super
      ? `${course.code} Super ${clock(b.start)} to ${clock(b.end)}`
      : course.code;
    if (b.practice) btn.classList.add("tt-practice");
    const kind = b.practice ? " practice," : "";
    btn.setAttribute(
      "aria-label",
      `${shownText}${kind} ${course.title}, ${DAY_LABEL[b.day]}. Details`,
    );
    btn.title = `${clock(b.start)} to ${clock(b.end)}`;
    btn.appendChild(el("span", "tt-block-code", course.code));
    // The space keeps the text "CODE Super" for the accessible-name check; flex layout ignores it.
    if (b.super) {
      btn.appendChild(document.createTextNode(" "));
      btn.appendChild(el("span", "tt-block-tag", "Super"));
    }
    layer.appendChild(btn);
  }
  for (const b of ghostBlocks) {
    const g = el(
      "div",
      `tt-ghost-slot ${ghost?.ok ? "tt-ghost-ok" : "tt-ghost-bad"}`,
      ghost?.ok ? "Fits" : "",
    );
    place(g, b, shape);
    layer.appendChild(g);
  }
  if (preview) {
    // Drawn as plain boxes, not buttons: the card is only previewed, and it is not added.
    const colour = courseColours([...plan, preview]).get(preview.id);
    for (const b of previewBlocks) {
      const p = el("div", `tt-block tt-preview tt-c${colour}`, preview.code);
      place(p, b, shape);
      layer.appendChild(p);
    }
  }
  // A clash: placed courses fade back, and a small pop-up says what is in the way.
  const clash = ghost && !ghost.ok ? ghostBlocks[0] : undefined;
  $("tt-gridwrap").classList.toggle("tt-clashing", !!clash);
  if (clash && ghost) {
    const codes = clashes(plan, ghost.course, times).map((c) => c.code);
    const pop = el("div", "tt-pop", `Overlaps ${codes.join(", ")}`);
    pop.setAttribute("aria-hidden", "true"); // the toast announces it
    const col = shape.days.indexOf(clash.day);
    pop.dataset.edge = col === 0 ? "start" : col === shape.days.length - 1 ? "end" : "";
    pop.style.left = `${((col + 0.5) / shape.days.length) * 100}%`;
    pop.style.top = `${Math.max((clash.start - shape.start) * px, 34)}px`;
    layer.appendChild(pop);
  }
  const inner = el("div", "tt-gridinner");
  if (lastGrid.key !== key) inner.classList.add("tt-swap");
  lastGrid = { key, ids: new Set(blocks.map((b) => b.id)) };
  inner.classList.toggle("tt-marked", marks.size > 0); // leaves room for the times beside the table
  const sheet = el("div", "tt-sheet");
  sheet.appendChild(table);
  inner.appendChild(sheet);
  // Lines sit over the table and under the blocks.
  for (const [at, { edge, days }] of [...marks].sort((x, y) => x[0] - y[0])) {
    const line = el("div", "tt-superline");
    line.dataset.edge = edge;
    line.style.top = `${HEAD + (at - shape.start) * px}px`;
    line.appendChild(el("span", "", clock(at)));
    // The dashes cover only the day cells that hold a super class.
    for (const d of days) {
      const dash = el("i", "tt-superdash");
      const width = `(100% - var(--tt-mark)) / ${shape.days.length}`;
      dash.style.left = `calc(${width} * ${shape.days.indexOf(d)})`;
      dash.style.width = `calc(${width})`;
      line.appendChild(dash);
    }
    inner.appendChild(line);
  }
  inner.appendChild(layer);
  // The grid is rebuilt (also when its size changes): the focused course or cell stays focused.
  const wrap = $("tt-gridwrap");
  const held = wrap.contains(document.activeElement) ? document.activeElement?.ariaLabel : null;
  wrap.replaceChildren(inner);
  if (held)
    [...wrap.querySelectorAll("button")]
      .find((b) => b.ariaLabel === held)
      ?.focus({ preventScroll: true });
}

function place(
  node: HTMLElement,
  b: { day: Day; start: number; end: number },
  shape: { days: Day[]; start: number },
  { lane, of } = { lane: 0, of: 1 },
) {
  node.style.top = `${(b.start - shape.start) * px}px`;
  node.style.height = `${(b.end - b.start) * px}px`;
  // The first of several lanes is held by its right edge, so its minimum width grows away from the next.
  const first = lane === 0 && of > 1;
  const edge = ((shape.days.indexOf(b.day) + (first ? 1 : lane) / of) / shape.days.length) * 100;
  if (first) node.style.right = `${100 - edge}%`;
  else node.style.left = `${edge}%`;
  node.style.width = `${100 / shape.days.length / of}%`;
}

function syncButtons() {
  const catalog = state.catalogs.get(state.term);
  for (const li of $("tt-list").querySelectorAll<HTMLElement>("li[data-id]")) {
    const c = catalog?.courses.find((x) => x.id === li.dataset.id);
    if (c) paintButton(li, c);
  }
}

function pulse(id: string) {
  for (const b of $("tt-gridwrap").querySelectorAll<HTMLElement>(`[data-block="${id}"]`)) {
    b.classList.remove("tt-pulse");
    void b.offsetWidth;
    b.classList.add("tt-pulse");
    // One pulse only: the outline must not stay behind.
    window.setTimeout(() => b.classList.remove("tt-pulse"), 1000);
  }
}

const setCourses = (courseIds: string[]) =>
  plans.change((s) => edit(s, state.term, slotNo(), { courseIds }));

let clashTimer = 0;

function addCourse(c: Course) {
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
  setCourses([...planIds(), c.id]);
  afterChange(`Added ${c.code}.`);
}

/** The button that opened the details can go with its course, which leaves the focus nowhere useful. */
function rescueFocus() {
  const at = document.activeElement;
  if (!at || at === document.body || at.closest("dialog:not([open]), [hidden]"))
    $("tt-plans").querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
}

function removeCourse(c: Course) {
  const blocks = document.querySelectorAll(`[data-block="${c.id}"]`);
  const finish = () => {
    setCourses(planIds().filter((id) => id !== c.id));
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

/** Shows where a card's course would go while a time is picked. Only a card change re-renders the grid. */
function previewCard(li: HTMLElement | null) {
  if (dragging) return; // the drag draws its own landing spot
  const hit = li?.dataset.id;
  const id = state.slot && hit && !planIds().includes(hit) ? hit : "";
  if (id === previewId) return;
  previewId = id;
  renderPlan();
}

const courseById = (id: string | undefined) =>
  state.catalogs.get(state.term)?.courses.find((c) => c.id === id);

function openDetail(c: Course) {
  const dlg = $<HTMLDialogElement>("tt-detail");
  $("tt-detail-title").textContent = `${c.code}${c.section ? ` ${c.section}` : ""} ${c.title}`;
  const rows: [string, string][] = [
    ["Japanese title", c.titleJa],
    ["Instructors", c.instructors.join(", ")],
    ["Times", formatSlots(c.slots, c.practice)],
    [
      "Hours",
      blocksOf([c], times)
        .map((b) => `${DAY_LABEL[b.day]} ${clock(b.start)} to ${clock(b.end)}`)
        .join(", "),
    ],
    ["Credits", c.creditsText],
    ["Room", c.room],
    ["Mode", c.mode],
    ["Note", c.note],
  ];
  const dl = $("tt-detail-body");
  dl.replaceChildren();
  for (const [k, v] of rows) {
    if (!v) continue;
    dl.appendChild(el("dt", "", k));
    dl.appendChild(el("dd", "", v));
  }
  dlg.dataset.id = c.id;
  $("tt-detail-remove").textContent = planIds().includes(c.id) ? "Remove from plan" : "Add to plan";
  dlg.showModal();
}

function renderPlanBar() {
  const ref = { term: state.term, slot: slotNo() };
  // The bar is rebuilt (also after every save): the focused button stays focused.
  const held = $("tt-plans").contains(document.activeElement)
    ? (document.activeElement as HTMLElement)
    : null;
  const again = held?.dataset.slot ? `[data-slot="${held.dataset.slot}"]` : held && `#${held.id}`;
  const more = $("tt-open-menu");
  more.hidden = false;
  more.setAttribute("aria-label", `Options for ${displayName(ref.slot, draft().name)}`);
  $("tt-plans").replaceChildren(
    $("tt-plans").querySelector("legend") as HTMLElement,
    ...slotsOf(plans.current(), state.term).map((n) => {
      const b = el(
        "button",
        "",
        displayName(n, getPlan(plans.current(), state.term, n).name),
      ) as HTMLButtonElement;
      b.type = "button";
      b.dataset.slot = String(n);
      b.setAttribute("aria-pressed", String(n === ref.slot));
      return b;
    }),
    (() => {
      const full = slotsOf(plans.current(), state.term).length === 3;
      const b = el("button", "tt-more-btn") as HTMLButtonElement;
      b.type = "button";
      b.id = "tt-new-plan";
      b.disabled = full;
      if (full) {
        b.textContent = "Max 3";
        b.setAttribute("aria-label", "New plan: at most 3 plans a term");
      } else {
        const short = el("span", "tt-short", "+");
        short.setAttribute("aria-hidden", "true");
        b.appendChild(el("span", "tt-long", "New plan"));
        b.appendChild(short);
        b.setAttribute("aria-label", "New plan");
      }
      return b;
    })(),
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
function refreshAll() {
  $("tt-away").hidden = !!me || plans.synced();
  renderPlanBar();
  renderPlan();
  renderList();
  syncButtons();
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

function ask(c: Conflict): Promise<"mine" | "saved"> {
  const dlg = $<HTMLDialogElement>("tt-conflict");
  const mine = getPlan(plans.current(), c.term, c.slot).courseIds.length;
  const saved = c.server.courseIds.length;
  $("tt-conflict-text").textContent =
    `${termLabel(c.term)}, ${displayName(c.slot, c.server.name)}: this device has ${mine} ${mine === 1 ? "course" : "courses"} and your account has ${saved}. Which one should stay?`;
  return new Promise((resolve) => {
    let answered = false;
    const done = (choice: "mine" | "saved") => {
      answered = true;
      closeDialog(dlg, () => resolve(choice));
    };
    $("tt-keep-mine").addEventListener("click", () => done("mine"), { once: true });
    $("tt-use-saved").addEventListener("click", () => done("saved"), { once: true });
    dlg.addEventListener("cancel", (e) => e.preventDefault()); // a choice is needed: Esc does nothing
    dlg.addEventListener("close", () => {
      if (!answered) dlg.showModal(); // closed without an answer by any other route: open it again
    });
    dlg.showModal();
  });
}

/** A newer catalog may have dropped courses a saved plan still lists. */
function pruneUnknown(term: string) {
  const catalog = state.catalogs.get(term);
  if (!catalog) return; // no list loaded: every saved id is kept
  const known = new Set(catalog.courses.map((c) => c.id));
  let removed = 0;
  for (const n of [1, 2, 3]) {
    const ids = getPlan(plans.current(), term, n).courseIds;
    const keep = ids.filter((id) => known.has(id));
    if (keep.length === ids.length) continue;
    removed += ids.length - keep.length;
    plans.change((s) => edit(s, term, n, { courseIds: keep }));
  }
  // Storage that works shows the courses in the change notice instead.
  if (removed && !seen.works()) {
    say(
      `${removed} ${removed === 1 ? "course" : "courses"} in your plans ${removed === 1 ? "is" : "are"} no longer offered and ${removed === 1 ? "was" : "were"} removed.`,
    );
  }
}

/** Every course in any plan of the term: its changes are kept, whichever plan it is in. */
function termPlanned(term: string): string[] {
  const s = plans.current();
  return slotsOf(s, term).flatMap((n) => getPlan(s, term, n).courseIds);
}

/** Takes the snapshot of the term's plans. Only with its course list loaded, so a failed load keeps the old one. */
function trackChanges(term: string) {
  const catalog = state.catalogs.get(term);
  if (catalog) seen.track(term, termPlanned(term), catalog.courses);
}

const CHANGE_LABEL: Record<Change["fields"][number]["field"], string> = {
  time: "Time",
  room: "Room",
  instructors: "Instructors",
  credits: "Credits",
};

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
    const text = `${CHANGE_LABEL[f.field]}: Was ${show(f.before)}. Now ${show(f.after)}.`;
    lines.push(el("p", "", text));
  }
  const overlap = overlapping(ch.id);
  if (overlap.length) lines.push(el("p", "", `Now overlaps ${overlap.join(", ")}`));
  li.replaceChildren(...lines);
  return li;
}

// The Course changes dialog: what changed in the open term's plans since the notice was dismissed.
function openChanges() {
  const catalog = state.catalogs.get(state.term)?.courses ?? [];
  $("tt-changes-list").replaceChildren(...seen.changes(state.term, catalog).map(changeItem));
  $<HTMLDialogElement>("tt-changes").showModal();
}

function renderTerms() {
  const box = $("tt-terms");
  box.replaceChildren(
    ...state.terms.map((t) => {
      const b = el("button", "", t) as HTMLButtonElement;
      b.type = "button";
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
  const fade = 32;
  if (r.left < box.left + fade) row.scrollLeft -= box.left + fade - r.left;
  else if (r.right > box.right - fade) row.scrollLeft += r.right - box.right + fade;
}

/** A fade shows on an edge only when there are chips past that edge. */
function markFades(row: HTMLElement) {
  const padEnd = Number.parseFloat(getComputedStyle(row).paddingRight) || 0; // not content
  row.classList.toggle("more-start", row.scrollLeft > 1);
  row.classList.toggle("more-end", row.scrollLeft + row.clientWidth < row.scrollWidth - padEnd - 1);
}

/** The chips: the student's terms, without any past the retention limit. */
const visibleTerms = (s: Store) =>
  shownTerms(s, state.catalogTerms).filter((t) => termAge(t, plans.today()) !== "obsolete");

function refreshTerms() {
  const next = visibleTerms(plans.current());
  if (next.join() === state.terms.join()) return;
  state.terms = next;
  renderTerms();
}

function noCourseList() {
  const msg = `No course list for ${termLabel(state.term)} yet.`;
  const li = el("li", "tt-empty", msg);
  $("tt-list").replaceChildren(li);
  $("tt-more").hidden = true;
  $("tt-count").textContent = msg;
}

let picks = 0;
let listed = ""; // the term whose list was last shown

async function pickTerm(term: string) {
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
  try {
    await loadCatalog(term);
    if (pick !== picks) return; // a later click won
    listed = term;
    $("tt-error").hidden = true;
    trackChanges(term); // before pruneUnknown: a course it removes is still reported
    pruneUnknown(term);
    refreshAll();
  } catch {
    if (pick !== picks) return;
    // Show the last list again rather than a blank page. With none yet, keep the chosen term.
    if (listed && state.terms.includes(listed)) {
      Object.assign(state, before, { term: listed });
      plans.change((s) => setActive(s, listed, slotNo()), { quiet: true });
      renderTerms();
      refreshAll();
    }
    // Nothing to fall back to: never leave another term's courses on screen under this one.
    if (listed !== state.term) {
      $("tt-list").replaceChildren();
      $("tt-more").hidden = true;
      $("tt-count").textContent = "";
      refreshAll();
    }
    fail();
  }
}

// The Terms dialog: add, remove and enrolment. It acts on the term it was opened for.
let termFor: { term: string; content: string } | null = null;
const termsDialog = () => $<HTMLDialogElement>("tt-terms-dialog");
const termMsg = (text: string) => {
  $("tt-terms-msg").textContent = text;
};
const focusChip = () => $("tt-terms").querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();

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
    named.push(`${displayName(n, d.name)} (${count} ${count === 1 ? "course" : "courses"})`);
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

function openTerms() {
  const dlg = termsDialog();
  termFor = { term: state.term, content: termContent(state.term) };
  termMsg("");
  $("tt-remove").textContent = "Remove this term";
  $<HTMLButtonElement>("tt-remove").disabled = state.terms.length <= 1;
  $("tt-remove-text").textContent = removeText(state.term);
  showEnrolled();
  dlg.showModal();
}

function yearOf(input: HTMLInputElement): number | null {
  const year = Number(input.value);
  return Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : null;
}

function addFromTerms() {
  const t = termPlan();
  if (t === null) return;
  const year = yearOf($<HTMLInputElement>("tt-add-year"));
  if (year === null) return termMsg("Enter a year from 2000 to 2100.");
  const term = `${year}${$<HTMLElement & { value: string }>("tt-add-season").value}`;
  const age = termAge(term, plans.today());
  if (age === "obsolete")
    return termMsg(`The ${term} schedule is obsolete: it is over ${KEEP_YEARS} years old.`);
  if (age === "future") return termMsg(`${term} is more than ${KEEP_YEARS} years ahead.`);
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

function removeFromTerms() {
  const t = termPlan();
  if (t === null) return;
  const b = $<HTMLButtonElement>("tt-remove");
  if (b.textContent !== "Tap again to remove") {
    b.textContent = "Tap again to remove";
    return;
  }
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

function enrollFromTerms() {
  const t = termPlan();
  if (t === null) return;
  const year = yearOf($<HTMLInputElement>("tt-enroll-year"));
  if (year === null) return termMsg("Enter a year from 2000 to 2100.");
  const term = `${year}${$<HTMLElement & { value: string }>("tt-enroll-season").value}`;
  if (termAge(term, plans.today()) === "future")
    return termMsg(`${term} is more than ${KEEP_YEARS} years ahead.`);
  plans.change((s) => setEnrolled(s, term));
  // Earlier terms may have dropped out of the list: move to the enrolled term if so.
  if (!state.terms.includes(state.term)) void pickTerm(term);
  closeDialog(termsDialog(), () => $("tt-edit-terms").focus());
}

function clearEnrolled() {
  if (termPlan() === null) return;
  plans.change((s) => setEnrolled(s, null));
  closeDialog(termsDialog(), () => $("tt-edit-terms").focus());
}

function setView(view: "courses" | "plan") {
  closeSheet();
  root.dataset.view = view;
  for (const b of root.querySelectorAll<HTMLButtonElement>("[data-view-button]")) {
    b.setAttribute("aria-pressed", String(b.dataset.viewButton === view));
  }
}

// Drag is an extra path. Tapping Add, Remove and the detail sheet always work.
function wireDrag() {
  let kind: "add" | "remove" | null = null;
  let course: Course | undefined;
  const inside = (under: Element | null, id: string) => !!under?.closest(`#${id}`);
  makeDraggable(root, {
    pick(target) {
      // A card can be grabbed anywhere, its Add/Remove button included: a drag swallows the click.
      return target.closest<HTMLElement>("li.tt-card, .tt-block");
    },
    start(item) {
      if (item.matches(".tt-block")) {
        kind = "remove";
        course = courseById(item.dataset.block);
        $("tt-trash").hidden = false;
      } else {
        kind = "add";
        course = courseById(item.dataset.id);
        if ($("tt-plan").offsetParent === null) return false; // the grid is not on screen (phone)
        const verdict = course ? canAdd(planCourses(), course, times) : null;
        // Only a time clash has a place on the grid to show; a duplicate or a full plan is told on drop.
        if (course && verdict && (verdict.ok || verdict.reason === "clash")) {
          renderPlan({ course, ok: verdict.ok });
        }
      }
      dragging = !!course;
      if (dragging) previewId = "";
      return course ? undefined : false;
    },
    over(_item, under) {
      $("tt-gridwrap").classList.toggle("tt-over", kind === "add" && inside(under, "tt-gridwrap"));
      $("tt-trash").classList.toggle("tt-over", kind === "remove" && inside(under, "tt-trash"));
    },
    drop(_item, under) {
      if (!course) return;
      if (kind === "add" && inside(under, "tt-gridwrap")) addCourse(course);
      if (kind === "remove" && inside(under, "tt-trash")) removeCourse(course);
    },
    end() {
      dragging = false;
      $("tt-trash").hidden = true;
      $("tt-trash").classList.remove("tt-over");
      $("tt-gridwrap").classList.remove("tt-over");
      if (kind === "add" && !clashTimer) renderPlan(); // a refused drop keeps its pop-up
      kind = null;
      course = undefined;
    },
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

/** The button a tool's dialog gives the focus back to: the three dots on a phone, where the tool's own button is hidden. */
function toolOpener(id: "tt-open-calendar" | "tt-open-sheet") {
  return $(id).offsetParent ? $(id) : $("tt-open-menu");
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

function wireDraft() {
  $("tt-plans").addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const b = t.closest<HTMLButtonElement>("[data-slot]");
    if (b?.dataset.slot) switchSlot(Number(b.dataset.slot));
    else if (t.closest("#tt-new-plan")) newPlan();
    else if (t.closest("#tt-open-menu")) openMenu();
  });
  const menu = $<HTMLDialogElement>("tt-menu");
  for (const id of ["tt-menu-close", "tt-menu-close-end"])
    $(id).addEventListener("click", closeMenuToOptions);
  onEsc(menu, closeMenuToOptions);
  // A tool opens once the menu has faded out: two dialogs never overlap.
  for (const [id, open] of [
    ["tt-menu-calendar", openCalendar],
    ["tt-menu-sheet", openSheet],
  ] as const)
    $(id).addEventListener("click", () => {
      if (menuPlan() !== null) closeDialog(menu, open);
    });
  $("tt-name-save").addEventListener("click", () => {
    const slot = menuPlan();
    if (slot === null) return;
    const name = $<HTMLInputElement>("tt-name").value.trim();
    plans.change((s) => edit(s, state.term, slot, { name }));
    closeMenuToOptions();
    refreshAll();
  });
  $("tt-clear").addEventListener("click", () => {
    const slot = menuPlan();
    if (slot === null) return;
    const b = $("tt-clear");
    if (b.textContent !== "Tap again to clear") {
      b.textContent = "Tap again to clear";
      return;
    }
    plans.change((s) => edit(s, state.term, slot, { name: "", courseIds: [] }));
    closeMenuToOptions();
    say("Plan cleared.");
    refreshAll();
  });
  $("tt-earlier").addEventListener("click", () => movePlanBy(-1));
  $("tt-later").addEventListener("click", () => movePlanBy(1));
  $("tt-delete").addEventListener("click", () => {
    const slot = menuPlan();
    if (slot === null) return;
    const b = $("tt-delete");
    if (b.textContent !== "Tap again to delete") {
      b.textContent = "Tap again to delete";
      return;
    }
    // The plan that now sits where the deleted one was, or the last one.
    const at = slotsOf(plans.current(), state.term).indexOf(slot);
    const next = removePlan(plans.current(), state.term, slot);
    const left = slotsOf(next, state.term);
    plans.change(() => setActive(next, state.term, left[Math.min(at, left.length - 1)] as number));
    refreshAll();
    closeMenuToOptions();
    say("Plan deleted.");
  });
  $("tt-save-now").addEventListener("click", () => void plans.flush());
  $("tt-open-calendar").addEventListener("click", openCalendar);
  $("tt-cal-download").addEventListener("click", () =>
    downloadFile(`icu-${state.term}-plan${slotNo()}.ics`, calendarText, "text/calendar"),
  );
  $("tt-cal-close").addEventListener("click", closeCalendar);
  $("tt-open-sheet").addEventListener("click", openSheet);
  $("tt-sheet-print").addEventListener("click", () => window.print());
  $("tt-sheet-back").addEventListener("click", () => {
    closeSheet();
    toolOpener("tt-open-sheet").focus();
  });
  const cal = $<HTMLDialogElement>("tt-calendar");
  cal.addEventListener("click", (e) => {
    if (e.target === cal) closeCalendar(); // a tap on the backdrop
  });
  onEsc(cal, closeCalendar);
}

// The Calendar dialog: the plan as a calendar file. The file is built when the dialog opens.
let calendarText = "";

function openCalendar() {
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
  if (!saved) blocked.textContent = "Period times could not be loaded. Reload to export.";
  else if (!made) blocked.textContent = `${termLabel(state.term)} has no class dates yet.`;
  else blocked.textContent = "No course in this plan has a weekly class to export.";
  $<HTMLDialogElement>("tt-calendar").showModal();
}

function closeCalendar() {
  closeDialog($<HTMLDialogElement>("tt-calendar"), () => toolOpener("tt-open-calendar").focus());
}

// The registration sheet: the plan as a printable table. It replaces the grid and the course list.
function renderSheet() {
  const term = state.term;
  const slot = slotNo();
  const plan = planCourses();
  const rows = sheetRows(planIds(), state.catalogs.get(term)?.courses ?? []);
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

function openSheet() {
  setView("plan"); // paper is as narrow as a phone, where the other view hides the sheet
  renderSheet();
  root.dataset.sheet = "open";
  $("tt-sheet").hidden = false;
  $("tt-sheet-title").focus();
}

function closeSheet() {
  delete root.dataset.sheet;
  $("tt-sheet").hidden = true;
}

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
      state.shown = PAGE;
      renderList();
    }, 120);
  });
  $("tt-lang").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-lang]");
    if (!b) return;
    state.lang = b.dataset.lang as typeof state.lang;
    for (const x of $("tt-lang").querySelectorAll("button"))
      x.setAttribute("aria-pressed", String(x === b));
    state.shown = PAGE;
    renderList();
  });
  $("tt-list").addEventListener("click", (e) => {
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
  $("tt-gridwrap").addEventListener("click", (e) => {
    const cell = (e.target as HTMLElement).closest<HTMLElement>("[data-period]");
    if (cell?.dataset.day) {
      const day = cell.dataset.day as Day;
      const period = Number(cell.dataset.period);
      // Tapping the picked cell again clears the time; any other cell picks it and shows the list.
      const isSuper = cell.dataset.super === "true";
      const same =
        state.slot?.day === day && state.slot.period === period && !!state.slot.super === isSuper;
      state.slot = same ? null : { day, period, super: isSuper };
      state.shown = PAGE;
      renderPlan();
      renderList();
      if (!same) setView("courses");
      return;
    }
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-block]");
    const c = courseById(b?.dataset.block);
    if (c) openDetail(c);
  });
  $("tt-notice").addEventListener("click", (e) => {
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
  $("tt-changes-close").addEventListener("click", closeChanges);
  $("tt-changes-dismiss").addEventListener("click", () => {
    seen.dismissChanges(state.term, state.catalogs.get(state.term)?.courses ?? []);
    closeChanges();
    renderNotice(planCourses());
  });
  changesDlg.addEventListener("click", (e) => {
    if (e.target === changesDlg) closeChanges(); // a tap on the backdrop
  });
  onEsc(changesDlg, closeChanges);
  const dlg = $<HTMLDialogElement>("tt-detail");
  $("tt-detail-close").addEventListener("click", () => closeDialog(dlg));
  $("tt-detail-remove").addEventListener("click", () => {
    const c = courseById(dlg.dataset.id);
    closeDialog(dlg, rescueFocus); // it may close before or after the block is gone
    if (!c) return;
    if (planIds().includes(c.id)) removeCourse(c);
    else addCourse(c);
  });
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) closeDialog(dlg); // a tap on the backdrop
  });
  const terms = termsDialog();
  for (const d of [dlg, terms]) onEsc(d, () => closeDialog(d));
  $("tt-edit-terms").addEventListener("click", openTerms);
  $("tt-add-go").addEventListener("click", addFromTerms);
  $("tt-remove").addEventListener("click", removeFromTerms);
  $("tt-enroll-go").addEventListener("click", enrollFromTerms);
  // A mouse has no sideways scroll: the wheel moves the term row.
  $("tt-terms").addEventListener(
    "wheel",
    (e) => {
      const row = $("tt-terms");
      if (row.scrollWidth <= row.clientWidth || !e.deltaY) return;
      row.scrollLeft += e.deltaY;
      e.preventDefault();
    },
    { passive: false },
  );
  $("tt-enroll-clear").addEventListener("click", clearEnrolled);
  $("tt-terms-close").addEventListener("click", () => {
    if (terms.classList.contains("tt-closing")) return; // a second tap while closing does nothing
    closeDialog(terms, () => $("tt-edit-terms").focus());
  });
  terms.addEventListener("click", (e) => {
    if (e.target === terms) closeDialog(terms, () => $("tt-edit-terms").focus()); // a tap on the backdrop
  });
  const cards = $("tt-list");
  const hovered = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>("li[data-id]");
  cards.addEventListener("mouseover", (e) => previewCard(hovered(e)));
  cards.addEventListener("focusin", (e) => previewCard(hovered(e)));
  cards.addEventListener("mouseleave", () => previewCard(null));
  cards.addEventListener("focusout", (e) => {
    if (!cards.contains(e.relatedTarget as Node | null)) previewCard(null);
  });
  $("tt-more").addEventListener("click", () => {
    state.shown += PAGE;
    renderList();
  });
  const chips = $("tt-terms");
  chips.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-term]");
    if (b?.dataset.term) void pickTerm(b.dataset.term);
  });
  chips.addEventListener("scroll", () => markFades(chips), { passive: true });
  new ResizeObserver(() => markFades(chips)).observe(chips);
  for (const b of root.querySelectorAll<HTMLButtonElement>("[data-view-button]")) {
    b.addEventListener("click", () => setView(b.dataset.viewButton as "courses" | "plan"));
  }
}

/** Takes the period times, or those of the last visit when the Worker did not answer. */
function takeTimes() {
  const key = "icu:times:v1";
  if (me) times = timesFrom(me.times);
  try {
    if (me) localStorage.setItem(key, JSON.stringify(me.times));
    else times = timesFrom(JSON.parse(localStorage.getItem(key) ?? "[]"));
  } catch {
    // Nothing usable is stored: the official times stay.
  }
}

/** Puts the header and tab bar of a role in place. */
function showNav(role = "guest") {
  const own = $<HTMLTemplateElement>(`nav-${role}`).content.cloneNode(true) as DocumentFragment;
  for (const part of ["header", ".tabbar"])
    document.querySelector(part)?.replaceWith(own.querySelector(part) as Element);
}

async function start() {
  const noted = Number(plans.browserUser()) || undefined;
  if (noted) showNav("student"); // most visitors are; the answer puts it right
  const [answer, index] = await Promise.all([
    get<typeof me>("/api/me", AbortSignal.timeout(8000)),
    get<{ terms: { term: string }[] }>("/catalog/index.json"),
  ]);
  me = answer?.body;
  if (me) showNav(me.user?.role);
  // Never the device's date: with a wrong clock, plans would be removed as too old.
  const today = me?.today ?? (index?.date && jstDate(Date.parse(index.date)));
  if (!today || !index?.body?.terms) return fail();
  takeTimes();
  const user = me ? me.user?.id : noted; // no answer: the plans of whoever used this browser last
  root.dataset.today = today;
  root.dataset.signedIn = String(!!user);
  if (user) root.dataset.user = String(user);
  for (const e of root.querySelectorAll<HTMLElement>("[data-guest]")) e.hidden = !!user;
  wire(); // not sooner: a change before the stored plans are read would overwrite them
  seen.open(root.dataset.user);
  plans.init({
    onChange: () => {
      refreshTerms();
      trackChanges(state.term); // a course added now is known on the next visit
      renderPlanBar();
    },
    onData: () => {
      refreshTerms();
      const gone = state.term && state.catalogTerms.length && !state.terms.includes(state.term);
      // Removed or hidden elsewhere: move on rather than keep adding to it.
      if (gone) void pickTerm(state.terms.at(-1) as string);
      else if (state.catalogs.has(state.term) || !state.catalogTerms.includes(state.term)) {
        trackChanges(state.term);
        pruneUnknown(state.term);
        refreshAll();
      }
    },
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
  if (!plans.synced()) await plans.pull(me?.plans);
}

void start();
