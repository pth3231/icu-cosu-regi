// The major filter of the course list. Its own script: the page loads it only when there are majors.
import { ofMajors } from "../timetable/filter";
import { validateMajors } from "../timetable/majors";
import { $, button, el } from "./dom";
import type { refilter as Refilter } from "./list";

/**
 * Adds the filter to the page. Throws when the file is missing or broken, and then adds nothing.
 * The page hands over its `refilter`: this script has its own copy of the modules, with their own state.
 */
export async function open(refilter: typeof Refilter) {
  const res = await fetch("/catalog/majors.json");
  const file = validateMajors(res.ok && (await res.json()));
  if (!file.ok) throw new Error(file.errors[0]);
  const { majors, courses } = file.data;

  const opener = button("", "Major");
  opener.ariaExpanded = "false";
  opener.setAttribute("aria-controls", "tt-majors-panel");
  const clear = button("", "Clear");
  clear.ariaLabel = "Clear majors";
  clear.hidden = true;

  const panel = el("fieldset", "tt-fieldset");
  panel.id = "tt-majors-panel";
  panel.hidden = true;
  const boxes = majors.map(({ id, name }) => {
    const box = el("input", "size-5 flex-none accent-ink") as HTMLInputElement;
    box.type = "checkbox";
    box.value = id;
    const label = el("label", "flex min-h-11 items-center gap-3");
    label.replaceChildren(box, name);
    panel.appendChild(label);
    return box;
  });
  panel.insertAdjacentElement("afterbegin", el("legend", "sr-only", "Majors"));

  const pick = () => {
    const picked = boxes.filter((b) => b.checked).map((b) => b.value);
    opener.textContent = picked.length ? `Major (${picked.length})` : "Major";
    clear.hidden = !picked.length;
    refilter((all) => ofMajors(all, picked, courses));
  };
  panel.addEventListener("change", pick);
  clear.addEventListener("click", () => {
    for (const b of boxes) b.checked = false;
    opener.focus(); // the button is about to go
    pick();
  });
  opener.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    opener.ariaExpanded = String(!panel.hidden);
  });
  const row = $("tt-majors");
  row.replaceChildren(opener, clear);
  row.parentElement?.insertAdjacentElement("afterend", panel);
}
