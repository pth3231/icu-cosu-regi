// Small DOM helpers, the toast and the dialog behaviour of the timetable page.
import * as plans from "./plans";

export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export const root = $("timetable");

export const onClick = (id: string, fn: (e: MouseEvent) => void, opts?: AddEventListenerOptions) =>
  $(id).addEventListener("click", fn, opts);

export const courses = (n: number) => `${n} ${n === 1 ? "course" : "courses"}`;

export const fail = () => {
  $("tt-error").hidden = false;
};

export const el = (tag: string, cls = "", text = "") => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

export function button(cls: string, text = "") {
  const b = el("button", cls, text) as HTMLButtonElement;
  b.type = "button";
  return b;
}

/** `quiet`: read out by screen readers only, when the grid's own pop-up already shows it. */
export function say(message: string, quiet = false) {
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

/** Runs `close` on a tap beside the dialog. */
export const onBackdrop = (d: HTMLDialogElement, close: () => void) =>
  d.addEventListener("click", (e) => {
    if (e.target === d) close();
  });

/**
 * Fades a dialog out before closing it. Reduced motion closes at once. `after` runs once the dialog
 * is really closed, so the next dialog cannot be closed by this one's fade.
 */
export function closeDialog(d: HTMLDialogElement, after?: () => void) {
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
export function onEsc(d: HTMLDialogElement, close: () => void) {
  d.addEventListener("cancel", (e) => {
    e.preventDefault();
    close();
  });
}

/** Deleting takes two taps: the first one only asks for the second. The id ends in what it does. */
export function firstTap(id: "tt-remove" | "tt-clear" | "tt-delete") {
  const text = `Tap again to ${id.slice(3)}`;
  if ($(id).textContent === text) return false;
  $(id).textContent = text;
  return true;
}
