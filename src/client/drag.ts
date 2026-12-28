import type { Course } from "../timetable/catalog";
import { canAdd } from "../timetable/plan";
import { $, root } from "./dom";
import { renderPlan, setDragging } from "./grid";
import { addCourse, clashTimer, removeCourse } from "./plan-ui";
import { courseById, planCourses, times } from "./state";

// Pointer-based drag for mouse, pen and touch. A mouse drags after a few pixels, a finger after a
// long press (so scrolling still works). Taps and clicks are left alone: this only adds a path.

const MOUSE_DISTANCE = 6;
const HOLD_MS = 400;
const HOLD_SLOP = 8;

type DragOptions = {
  /** The element a pointerdown inside `root` starts dragging, or null to ignore it. */
  pick(target: HTMLElement): HTMLElement | null;
  /** Called once the drag really starts. Return false to refuse it. */
  start(item: HTMLElement): boolean | undefined;
  /** The element under the pointer changed (or null when over nothing). */
  over(item: HTMLElement, under: Element | null): void;
  drop(item: HTMLElement, under: Element | null): void;
  /** Always called at the end, dropped or not. */
  end(item: HTMLElement): void;
};

function makeDraggable(root: HTMLElement, o: DragOptions) {
  root.addEventListener("pointerdown", (down) => {
    if (down.button !== 0 || !down.isPrimary) return;
    const picked = o.pick(down.target as HTMLElement);
    if (!picked) return;
    const item: HTMLElement = picked;
    const touch = down.pointerType === "touch";
    let active = false;
    let ghost: HTMLElement | null = null;
    let holdTimer = 0;
    let last: Element | null = null;
    const from = { x: down.clientX, y: down.clientY };
    let at = { ...from };

    const move = (e: PointerEvent) => {
      at = { x: e.clientX, y: e.clientY };
      if (!active) {
        const far = Math.hypot(at.x - from.x, at.y - from.y);
        if (touch && far > HOLD_SLOP) return finish(false); // the finger is scrolling
        if (!touch && far > MOUSE_DISTANCE) begin();
        return;
      }
      if (ghost) ghost.style.transform = `translate(${at.x}px, ${at.y}px) translate(-50%, -50%)`;
      const under = underPoint(at.x, at.y);
      if (under !== last) {
        last = under;
        o.over(item, under);
      }
    };
    const stopScroll = (e: TouchEvent) => active && e.preventDefault();
    const key = (e: KeyboardEvent) => e.key === "Escape" && finish(false);

    function begin() {
      clearTimeout(holdTimer);
      if (o.start(item) === false) return finish(false);
      active = true;
      // A copy inside a plain fixed box. The copy keeps none of the original's grid position,
      // ids or data attributes, so it follows the pointer and nothing can find it by mistake.
      const r = item.getBoundingClientRect();
      const copy = item.cloneNode(true) as HTMLElement;
      for (const n of [copy, ...copy.querySelectorAll<HTMLElement>("*")]) {
        n.removeAttribute("id");
        for (const k of Object.keys(n.dataset)) delete n.dataset[k];
      }
      copy.style.cssText = "position:static;margin:0;width:100%;height:100%;";
      ghost = document.createElement("div");
      ghost.className = "tt-ghost-drag";
      ghost.setAttribute("aria-hidden", "true");
      ghost.style.width = `${r.width}px`;
      ghost.style.height = `${r.height}px`;
      ghost.appendChild(copy);
      document.body.appendChild(ghost);
      ghost.style.transform = `translate(${at.x}px, ${at.y}px) translate(-50%, -50%)`;
      item.classList.add("tt-dragging");
    }

    function finish(drop: boolean) {
      clearTimeout(holdTimer);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", cancel);
      document.removeEventListener("touchmove", stopScroll);
      document.removeEventListener("keydown", key);
      if (!active) return;
      const under = underPoint(at.x, at.y);
      ghost?.remove();
      item.classList.remove("tt-dragging");
      if (drop) o.drop(item, under);
      o.end(item);
      // A drag must not also count as a click on whatever is under the pointer.
      document.addEventListener("click", swallow, true);
      setTimeout(() => document.removeEventListener("click", swallow, true), 50);
    }
    const swallow = (c: Event) => {
      c.stopPropagation();
      c.preventDefault();
    };
    const up = () => finish(true);
    const cancel = () => finish(false);

    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", cancel);
    document.addEventListener("touchmove", stopScroll, { passive: false });
    document.addEventListener("keydown", key);
    if (touch) holdTimer = window.setTimeout(begin, HOLD_MS);
  });
}

// The dragged copy and the original never count as "under the pointer".
function underPoint(x: number, y: number): Element | null {
  return document.elementsFromPoint(x, y).find((el) => !el.closest(".tt-ghost-drag")) ?? null;
}

// Drag is an extra path. Tapping Add, Remove and the detail sheet always work.
export function wireDrag() {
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
      setDragging(!!course);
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
      setDragging(false);
      $("tt-trash").hidden = true;
      $("tt-trash").classList.remove("tt-over");
      $("tt-gridwrap").classList.remove("tt-over");
      if (kind === "add" && !clashTimer) renderPlan(); // a refused drop keeps its pop-up
      kind = null;
      course = undefined;
    },
  });
}
