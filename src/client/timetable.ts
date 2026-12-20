import { type Catalog, type Course, validateCatalog } from "../timetable/catalog";
import { searchCourses } from "../timetable/filter";
import { currentTerm, formatSlots, sortTerms, termLabel } from "../timetable/terms";

const PAGE = 40;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const root = $("timetable");

const state = {
  terms: [] as string[],
  term: "",
  catalogs: new Map<string, Catalog>(),
  text: "",
  lang: "" as "" | "E" | "J",
  shown: PAGE,
};

function fail(message: string) {
  const box = $("tt-error");
  box.textContent = message;
  box.hidden = false;
}

/** One request per file for the whole visit. The files are static assets, so the browser cache keeps them too. */
async function loadCatalog(term: string): Promise<Catalog> {
  const cached = state.catalogs.get(term);
  if (cached) return cached;
  const res = await fetch(`/catalog/${term}.json`);
  if (!res.ok) throw new Error("catalog");
  const v = validateCatalog(await res.json());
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
  head.appendChild(el("span", "tt-meta", `${c.creditsCounted ? c.credits : 0} cr`));
  if (c.lang) head.appendChild(el("span", "tt-meta", { E: "EN", J: "JP", O: "Other" }[c.lang]));
  li.appendChild(head);
  li.appendChild(el("p", "tt-title", c.title));
  if (c.titleJa) li.appendChild(el("p", "tt-sub", c.titleJa));
  if (c.instructors.length) li.appendChild(el("p", "tt-sub", c.instructors.join(", ")));
  li.appendChild(el("p", "tt-slots", formatSlots(c.slots)));
  return li;
}

function renderList() {
  const catalog = state.catalogs.get(state.term);
  if (!catalog) return;
  const found = searchCourses(catalog.courses, { text: state.text, lang: state.lang });
  const list = $("tt-list");
  list.replaceChildren(...found.slice(0, state.shown).map(card));
  $("tt-more").hidden = found.length <= state.shown;
  const n = found.length;
  $("tt-count").textContent =
    n === 0 ? "No courses match." : `${n} ${n === 1 ? "course" : "courses"}`;
  $("tt-status").textContent = $("tt-count").textContent;
}

function renderTerms() {
  const box = $("tt-terms");
  box.replaceChildren(
    ...state.terms.map((t) => {
      const b = el("button", "", termLabel(t)) as HTMLButtonElement;
      b.type = "button";
      b.dataset.term = t;
      b.setAttribute("aria-pressed", String(t === state.term));
      return b;
    }),
  );
}

async function pickTerm(term: string) {
  state.term = term;
  state.shown = PAGE;
  renderTerms();
  try {
    await loadCatalog(term);
    $("tt-error").hidden = true;
    renderList();
  } catch {
    $("tt-list").replaceChildren();
    $("tt-count").textContent = "";
    fail("The course list could not be loaded. Check your connection and reload the page.");
  }
}

function setView(view: "courses" | "plan") {
  root.dataset.view = view;
  for (const b of root.querySelectorAll<HTMLButtonElement>("[data-view-button]")) {
    b.setAttribute("aria-pressed", String(b.dataset.viewButton === view));
  }
}

function wire() {
  let timer = 0;
  $<HTMLInputElement>("tt-text").addEventListener("input", (e) => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      state.text = (e.target as HTMLInputElement).value;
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
  $("tt-more").addEventListener("click", () => {
    state.shown += PAGE;
    renderList();
  });
  $("tt-terms").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-term]");
    if (b?.dataset.term) void pickTerm(b.dataset.term);
  });
  for (const b of root.querySelectorAll<HTMLButtonElement>("[data-view-button]")) {
    b.addEventListener("click", () => setView(b.dataset.viewButton as "courses" | "plan"));
  }
}

async function start() {
  wire();
  try {
    const res = await fetch("/catalog/index.json");
    if (!res.ok) throw new Error("index");
    const index = (await res.json()) as { terms: { term: string }[] };
    state.terms = sortTerms(index.terms.map((t) => t.term));
  } catch {
    fail("The course list could not be loaded. Check your connection and reload the page.");
    return;
  }
  if (state.terms.length === 0) {
    $("tt-count").textContent = "No course list has been published yet.";
    return;
  }
  const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
  const now = currentTerm(today);
  await pickTerm(state.terms.includes(now) ? now : (state.terms.at(-1) ?? ""));
}

void start();
