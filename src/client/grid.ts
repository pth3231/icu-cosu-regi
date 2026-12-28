// The weekly grid and the notice above it.
import type { Course } from "../timetable/catalog";
import { blocksOf, clock, clockRange, gridShape, lanes, periodRows } from "../timetable/grid";
import { clashes, formatCredits, planClashes, totalCredits } from "../timetable/plan";
import { type Day, parseSlot, slotRange } from "../timetable/schedule";
import { formatPeriod, shortDay, termLabel } from "../timetable/terms";
import * as seen from "./changes";
import { $, button, courses, el, root } from "./dom";
import { closeSheet, renderSheet } from "./export";
import { renderList } from "./list";
import * as plans from "./plans";
import {
  cellRange,
  courseById,
  coursesOf,
  planCourses,
  planIds,
  state,
  takenAt,
  times,
} from "./state";

// The shortest period stays 45px tall, the smallest comfortable tap target.
const pxMin = () =>
  45 /
  Math.min(
    ...[...Object.values(times.normal), ...Object.values(times.super)].map(([s, e]) => e - s),
  );

const PX_MAX = 1.3;

let lastGrid = { key: "", ids: new Set<string>() }; // what the grid showed last, to animate only what is new

let px = 0.75; // pixels per minute on the grid, fitted to the space by renderPlan

const HEAD = 36; // height of the day header row, px
export let dragging = false;
let previewId = ""; // the course card hovered while a time is picked: its blocks show where it would go
export function setDragging(on: boolean) {
  dragging = on;
  if (on) previewId = "";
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
export function renderNotice(plan: Course[]) {
  const [pair] = planClashes(plan, times);
  const changed = seen.changes(state.term, coursesOf());
  const box = $("tt-notice");
  const key = JSON.stringify([state.term, pair?.map((c) => c.id), changed.map((c) => c.id)]);
  if ((box.dataset.key ?? "") === key) return; // unchanged: not announced again, and focus stays
  box.dataset.key = key;
  const open = (c: Course) => {
    const btn = button("tt-notice-course", c.code);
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
    const btn = button("btn btn-quiet", "See changes");
    btn.dataset.changes = "";
    parts.push(el("span", "", `${courses(changed.length)} changed`), btn);
  }
  box.replaceChildren(...parts);
}

/** The grid. While a card is dragged, `ghost` also shows where it would land, in green or red. */
export function renderPlan(ghost?: { course: Course; ok: boolean }) {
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
    credits.replaceChildren(el("b", "", formatCredits(totalCredits(plan))), " credits");
    summary.replaceChildren(`${courses(n)} `, credits);
  } else {
    summary.textContent = state.catalogTerms.includes(state.term)
      ? "No courses yet. Add one from the list."
      : saved
        ? `${saved} saved ${saved === 1 ? "course" : "courses"}, shown once this term has a course list.`
        : "No courses yet.";
  }

  // A phone's strip is too narrow to tap: this button beside the course list stands in for it.
  // CSS shows it while the picked cell has a strip.
  const only = $("tt-super-only");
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
    const th = el("th", "tt-day", shortDay(d));
    (th as HTMLTableCellElement).scope = "col";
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
      for (const t of [at.start, at.end]) th.appendChild(el("span", "tt-time", clock(t)));
    }
    (th as HTMLTableCellElement).scope = "row";
    tr.appendChild(th);
    for (const d of shape.days) {
      const td = el("td", "tt-cell");
      if (row.label !== "Lunch") {
        const period = Number(row.label);
        if (!takenAt(blocks, { day: d, period })) {
          const b = button("tt-cell-btn");
          Object.assign(b.dataset, { day: d, period });
          b.ariaPressed = String(
            state.slot?.day === d && state.slot.period === period && !state.slot.super,
          );
          b.ariaLabel = `${formatPeriod(d, period)}: show courses that fit`;
          td.appendChild(b);
        }
        // A super class has its own times, so it gets its own strip in the cell.
        if (parseSlot(`*${period}/${d}`) && !takenAt(blocks, { day: d, period, super: true })) {
          const b = button("tt-super-btn", "Super");
          Object.assign(b.dataset, { day: d, period, super: true });
          const at = cellRange({ day: d, period, super: true });
          b.ariaPressed = String(
            state.slot?.day === d && state.slot.period === period && !!state.slot.super,
          );
          b.ariaLabel = `Super ${clockRange(at)}, ${formatPeriod(d, period)}: show super courses that fit`;
          b.title = clockRange(at);
          td.appendChild(b);
          if (state.slot?.day === d && state.slot.period === period) {
            Object.assign(only.dataset, b.dataset, { super: String(!state.slot.super) });
            only.ariaPressed = b.ariaPressed;
          }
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
    const btn = button(`tt-block tt-c${colours.get(b.id)}`);
    if (lastGrid.key === key && !lastGrid.ids.has(b.id)) btn.classList.add("tt-new");
    btn.dataset.block = b.id;
    place(btn, b, shape, side[i]);
    if ((side[i]?.of ?? 1) > 1) btn.classList.add("tt-shared");
    // The name starts with the visible text (code, and "Super" when shown), as WCAG label-in-name asks.
    const shownText = b.super ? `${course.code} Super ${clockRange(b)}` : course.code;
    if (b.practice) btn.classList.add("tt-practice");
    const kind = b.practice ? " practice," : "";
    btn.ariaLabel = `${shownText}${kind} ${course.title}, ${shortDay(b.day)}. Details`;
    btn.title = clockRange(b);
    // A code wider than its block turns to a second line between its letters and its number.
    const code = el("span", "tt-block-code");
    code.replaceChildren(...course.code.split(/(\d.*)/));
    (code.firstChild as ChildNode).after(el("wbr"));
    // The space keeps the text "CODE Super" for the accessible-name check; flex layout ignores it.
    btn.replaceChildren(code, ...(b.super ? [" ", el("span", "tt-block-tag", "Super")] : []));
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
    pop.ariaHidden = "true"; // the toast announces it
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

export function pulse(id: string) {
  for (const b of $("tt-gridwrap").querySelectorAll<HTMLElement>(`[data-block="${id}"]`)) {
    b.classList.remove("tt-pulse");
    void b.offsetWidth;
    b.classList.add("tt-pulse");
    // One pulse only: the outline must not stay behind.
    window.setTimeout(() => b.classList.remove("tt-pulse"), 1000);
  }
}

/** The button that opened the details can go with its course, which leaves the focus nowhere useful. */
export function rescueFocus() {
  const at = document.activeElement;
  if (!at || at === document.body || at.closest("dialog:not([open]), [hidden]"))
    $("tt-plans").querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
}

/** Shows where a card's course would go while a time is picked. Only a card change re-renders the grid. */
export function previewCard(li: HTMLElement | null) {
  if (dragging) return; // the drag draws its own landing spot
  const hit = li?.dataset.id;
  const id = state.slot && hit && !planIds().includes(hit) ? hit : "";
  if (id === previewId) return;
  previewId = id;
  renderPlan();
}
