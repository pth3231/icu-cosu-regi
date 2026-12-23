// The browser's copy of the plans (localStorage) and the rules for merging it with the account's
// saved plans. Pure: storage and network live in src/client. No imports from the browser or Worker.
import { sortTerms, termAge, termOrder } from "./terms";

export type Draft = {
  name: string;
  courseIds: string[];
  savedAt: string | null;
  dirty: boolean;
  /** What was last sent to the account without an answer yet (see markSent). */
  sent?: string[];
  /** The order in the plan bar (1 to 3). Absent means the order of the slots. */
  position?: number;
  /** Dirty only because the bar was reordered: the account's courses win over this copy's. */
  orderOnly?: boolean;
};
/** Which terms the student added, removed or enrolled in. Absent until the student changes the list. */
export type TermSettings = { added: string[]; removed: string[]; enrolled?: string };
export type Store = {
  v: 1;
  active: { term: string; slot: number } | null;
  plans: Record<string, Draft>;
  terms?: TermSettings;
};
export type ServerPlan = {
  term: string;
  slot: number;
  name: string;
  updatedAt: string;
  courseIds: string[];
  position?: number;
};
export type PlanRef = { term: string; slot: number };
export type Conflict = PlanRef & { server: ServerPlan };

export const NAME_MAX = 24;
const MAX_IDS = 20;
const KEY = /^(\d{4}[SAW])\/([1-3])$/;
const TERM = /^\d{4}[SAW]$/;
const MAX_TERMS = 60;
const ENROLLED = /^\d{4}[SA]$/; // a student enrols in April or September, never in December

export const emptyStore = (): Store => ({ v: 1, active: null, plans: {} });
export const planKey = (term: string, slot: number) => `${term}/${slot}`;
export const displayName = (slot: number, name: string) => name || `Plan ${slot}`;

const blank = (): Draft => ({ name: "", courseIds: [], savedAt: null, dirty: false });
export const getPlan = (s: Store, term: string, slot: number): Draft =>
  s.plans[planKey(term, slot)] ?? blank();

const same = (a: { name: string; courseIds: string[] }, b: { name: string; courseIds: string[] }) =>
  a.name === b.name &&
  a.courseIds.length === b.courseIds.length &&
  a.courseIds.every((id, i) => id === b.courseIds[i]);
const isBlank = (d: { name: string; courseIds: string[] }) =>
  d.name === "" && d.courseIds.length === 0;

const put = (s: Store, term: string, slot: number, d: Draft): Store => ({
  ...s,
  plans: { ...s.plans, [planKey(term, slot)]: d },
});

/** A change by the student: the plan becomes dirty (not saved to the account yet). */
export const edit = (
  s: Store,
  term: string,
  slot: number,
  patch: { name?: string; courseIds?: string[] },
): Store => {
  const { orderOnly: _moved, ...before } = getPlan(s, term, slot);
  const d = {
    ...before,
    ...patch,
    ...(patch.name === undefined ? {} : { name: cleanName(patch.name) }),
    dirty: true,
  };
  // Emptying a plan keeps its slot, unless it is the only one in use.
  const otherUsed = [1, 2, 3].some((n) => n !== slot && !isBlank(getPlan(s, term, n)));
  const keepSlot = !isBlank(before) && isBlank(d) && (slot !== 1 || otherUsed);
  return put(s, term, slot, keepSlot ? { ...d, name: `Plan ${slot}` } : d);
};

/** The plans in use, in bar order: by position, then by slot. Slot 1 alone when none is in use. */
export const slotsOf = (s: Store, term: string): number[] => {
  const used = [1, 2, 3].filter((n) => !isBlank(getPlan(s, term, n)));
  if (used.length === 0) return [1];
  const at = (n: number) => getPlan(s, term, n).position || n;
  return used.sort((a, b) => at(a) - at(b) || a - b);
};

/** Sets the positions to the given order. Only positions change; no plan's contents do. */
function renumber(s: Store, term: string, order: number[]): Store {
  let next = s;
  order.forEach((slot, i) => {
    const d = getPlan(next, term, slot);
    if ((d.position || slot) !== i + 1)
      next = put(next, term, slot, {
        ...d,
        position: i + 1,
        dirty: true,
        ...(!d.dirty || d.orderOnly ? { orderOnly: true } : {}),
      });
  });
  return next;
}

/** A new plan in the lowest free slot at the end of the bar, or null at the limit of three. */
export function addPlan(s: Store, term: string): { store: Store; slot: number } | null {
  const listed = slotsOf(s, term);
  if (listed.length === 3) return null;
  let next = s;
  for (const n of listed) {
    const d = getPlan(next, term, n);
    if (isBlank(d)) next = put(next, term, n, { ...d, name: `Plan ${n}`, dirty: true });
  }
  next = renumber(next, term, listed);
  const slot = [1, 2, 3].find((n) => !listed.includes(n)) as number;
  const taken = new Set(listed.map((n) => displayName(n, getPlan(next, term, n).name)));
  const name = ["Plan 1", "Plan 2", "Plan 3"].find((n) => !taken.has(n)) as string;
  next = edit(next, term, slot, { name });
  const d = getPlan(next, term, slot);
  return { store: put(next, term, slot, { ...d, position: listed.length + 1 }), slot };
}

/**
 * Deletes a plan by blanking its own slot. The other plans keep their names and contents; only the
 * order of the rest is closed up.
 */
export function removePlan(s: Store, term: string, slot: number): Store {
  const listed = slotsOf(s, term);
  if (listed.length === 1 || !listed.includes(slot)) return s;
  const { position: _moved, orderOnly: _order, ...rest } = getPlan(s, term, slot);
  const cleared = put(s, term, slot, { ...rest, name: "", courseIds: [], dirty: true });
  return renumber(
    cleared,
    term,
    listed.filter((n) => n !== slot),
  );
}

/** Swaps the plan with its neighbour in bar order. Unchanged at the ends. */
export function movePlan(s: Store, term: string, slot: number, by: -1 | 1): Store {
  const order = slotsOf(s, term);
  const i = order.indexOf(slot);
  const j = i + by;
  if (i < 0 || j < 0 || j >= order.length) return s;
  [order[i], order[j]] = [order[j] as number, order[i] as number];
  return renumber(s, term, order);
}

export const setActive = (s: Store, term: string, slot: number): Store => ({
  ...s,
  active: { term, slot },
});

/** The plans that still have to reach the account, in order. */
export function pending(s: Store): PlanRef[] {
  return Object.entries(s.plans)
    .filter(([, d]) => d.dirty)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k]) => ({ term: k.slice(0, 5), slot: Number(k.slice(6)) }));
}

/**
 * What a browser keeps of an account that is no longer signed in on it: the unsaved plans and the
 * term list, which exist nowhere else. Null when nothing is left.
 */
export function unsavedOnly(s: Store): Store | null {
  const plans = Object.fromEntries(Object.entries(s.plans).filter(([, d]) => d.dirty));
  return Object.keys(plans).length || s.terms ? { ...s, plans } : null;
}

const SENT_KEPT = 5;
// The position joins the mark only when set, so marks stored before it existed still match.
const signature = (d: { name: string; courseIds: string[]; position?: number }) =>
  JSON.stringify(d.position ? [d.name, d.courseIds, d.position] : [d.name, d.courseIds]);
const samePosition = (a: { position?: number }, b: { position?: number }) =>
  (a.position ?? 0) === (b.position ?? 0);

/**
 * Noted before a save leaves. If the page is gone before the answer, the account's newer copy is then
 * recognised as this device's own write, not as someone else's.
 */
export const markSent = (s: Store, term: string, slot: number): Store => {
  const d = getPlan(s, term, slot);
  // A retry does not forget what went before it: any of them may be what the account now holds.
  const sent = [...new Set([...(d.sent ?? []), signature(d)])].slice(-SENT_KEPT);
  return put(s, term, slot, { ...d, sent });
};

/** The account accepted `sent`. The plan is clean only if the student did not change it meanwhile. */
export function markSaved(
  s: Store,
  term: string,
  slot: number,
  saved: ServerPlan,
  sent: Draft,
): Store {
  const cur = getPlan(s, term, slot);
  const { sent: _answered, orderOnly, ...rest } = cur;
  const dirty = cur.dirty && !(same(cur, sent) && samePosition(cur, sent));
  return put(s, term, slot, {
    ...(dirty && orderOnly ? { orderOnly } : {}),
    ...rest,
    // An empty plan is deleted on the account: there is no copy to build on.
    savedAt: isBlank({ ...cur, ...saved }) ? null : saved.updatedAt,
    dirty,
  });
}

const fromServer = (p: ServerPlan): Draft => ({
  name: p.name,
  courseIds: [...p.courseIds],
  savedAt: p.updatedAt,
  dirty: false,
  ...(p.position ? { position: p.position } : {}),
});
export const useServer = (s: Store, p: ServerPlan): Store => put(s, p.term, p.slot, fromServer(p));
/** The student keeps this device's copy over a newer saved one: it will overwrite on the next save. */
export const keepMine = (s: Store, p: ServerPlan): Store =>
  put(s, p.term, p.slot, { ...getPlan(s, p.term, p.slot), savedAt: p.updatedAt, dirty: true });

/**
 * Merge with the saved plans on sign-in or page load. Empty or older local copies give way to the
 * server. A dirty copy is sent first unless the server changed after the last sync, and then the
 * student chooses. A guest draft that was never synced and differs from a saved plan also asks.
 */
export function reconcile(
  s: Store,
  server: ServerPlan[],
): { store: Store; upload: PlanRef[]; conflicts: Conflict[] } {
  const plans = { ...s.plans };
  const upload: PlanRef[] = [];
  const conflicts: Conflict[] = [];
  const seen = new Set<string>();

  for (const sp of server) {
    const key = planKey(sp.term, sp.slot);
    seen.add(key);
    const local = plans[key];
    const ref = { term: sp.term, slot: sp.slot };
    // Nothing here that the account lacks: no plan, or a new one that never got a course.
    const nothing =
      local &&
      !local.savedAt &&
      !local.courseIds.length &&
      sp.courseIds.length > 0 &&
      !local.sent?.includes(signature(sp)); // our unanswered save deleted it: it stays deleted
    if (!local || nothing || (isBlank(local) && !local.dirty)) plans[key] = fromServer(sp);
    else if (local.orderOnly && !same(local, sp)) {
      const position = local.position ?? 0;
      plans[key] = { ...fromServer(sp), position, dirty: true, orderOnly: true };
      upload.push(ref);
    } else if (same(local, sp) && samePosition(local, sp))
      plans[key] = { ...local, savedAt: sp.updatedAt, dirty: false };
    else if (same(local, sp) && !local.dirty)
      plans[key] = fromServer(sp); // only the order differs
    else if (same(local, sp)) {
      plans[key] = { ...local, savedAt: sp.updatedAt };
      upload.push(ref);
    } else if (!local.dirty) {
      if (!local.savedAt || sp.updatedAt > local.savedAt) plans[key] = fromServer(sp);
    } else if (local.sent?.includes(signature(sp))) {
      plans[key] = { ...local, savedAt: sp.updatedAt };
      upload.push(ref);
    } else if (local.savedAt !== null && sp.updatedAt <= local.savedAt) {
      plans[key] = { ...local, savedAt: sp.updatedAt };
      upload.push(ref);
    } else conflicts.push({ ...ref, server: sp });
  }

  for (const [key, d] of Object.entries(plans)) {
    if (seen.has(key)) continue;
    const m = KEY.exec(key);
    if (!m) continue;
    if (d.orderOnly && d.savedAt !== null)
      delete plans[key]; // a new order is no reason to restore a plan deleted elsewhere
    else if (d.dirty && isBlank(d)) plans[key] = { ...d, savedAt: null, dirty: false };
    else if (d.dirty) {
      plans[key] = { ...d, savedAt: null }; // the account has no copy: the save creates one
      upload.push({ term: m[1] as string, slot: Number(m[2]) });
    } else if (d.savedAt !== null) delete plans[key]; // removed from the account on another device
  }
  return { store: { ...s, plans }, upload, conflicts };
}

/** A plan name: control characters become spaces, the ends are trimmed, and it is cut to NAME_MAX. */
export const cleanName = (name: string): string => {
  const cleaned = [...name]
    .map((ch) => ((ch.codePointAt(0) ?? 0) < 32 || ch === "\u007f" ? " " : ch))
    .join("")
    .trim();
  return [...cleaned].slice(0, NAME_MAX).join("");
};

/** The marks of unanswered saves. An earlier version stored a single one. */
const readSent = (v: unknown) => {
  const list = (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string");
  return list.length ? { sent: list.slice(-SENT_KEPT) } : {};
};

/** Reads what was stored. Anything that is not the right shape is dropped, never trusted. */
export function parseStore(text: string | null): Store {
  if (!text) return emptyStore();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return emptyStore();
  }
  const o = raw as {
    v?: unknown;
    active?: { term?: unknown; slot?: unknown };
    plans?: Record<string, unknown>;
  };
  if (!o || typeof o !== "object" || o.v !== 1 || !o.plans || typeof o.plans !== "object")
    return emptyStore();
  const plans: Record<string, Draft> = {};
  for (const [key, v] of Object.entries(o.plans)) {
    const d = v as Partial<Draft> | null;
    if (!KEY.test(key) || !d || typeof d !== "object") continue;
    const ids = d.courseIds;
    if (
      typeof d.name !== "string" ||
      [...d.name].length > NAME_MAX ||
      !Array.isArray(ids) ||
      ids.length > MAX_IDS ||
      !ids.every((id) => typeof id === "string" && id.length > 0 && id.length <= 32) ||
      !(d.savedAt === null || typeof d.savedAt === "string") ||
      typeof d.dirty !== "boolean"
    )
      continue;
    const position = d.position === 1 || d.position === 2 || d.position === 3 ? d.position : 0;
    plans[key] = {
      name: cleanName(d.name),
      courseIds: ids,
      savedAt: d.savedAt,
      dirty: d.dirty,
      ...readSent(d.sent),
      ...(position ? { position } : {}),
      ...(d.orderOnly === true ? { orderOnly: true } : {}),
    };
  }
  const a = o.active;
  const active =
    a &&
    typeof a.term === "string" &&
    TERM.test(a.term) &&
    typeof a.slot === "number" &&
    [1, 2, 3].includes(a.slot)
      ? { term: a.term, slot: a.slot }
      : null;
  const terms = readTerms((o as { terms?: unknown }).terms);
  return { v: 1, active, plans, ...(terms ? { terms } : {}) };
}

const isTermList = (v: unknown): v is string[] =>
  Array.isArray(v) &&
  v.length <= MAX_TERMS &&
  v.every((t) => typeof t === "string" && TERM.test(t)) &&
  new Set(v).size === v.length;

/** Settings from storage, or undefined when absent or invalid (a bad copy is dropped, not repaired). */
function readTerms(v: unknown): TermSettings | undefined {
  if (!v || typeof v !== "object") return undefined;
  const t = v as Partial<Record<keyof TermSettings, unknown>>;
  if (!isTermList(t.added) || !isTermList(t.removed)) return undefined;
  if (t.enrolled !== undefined && (typeof t.enrolled !== "string" || !ENROLLED.test(t.enrolled)))
    return undefined;
  return {
    added: t.added,
    removed: t.removed,
    ...(typeof t.enrolled === "string" ? { enrolled: t.enrolled } : {}),
  };
}

/**
 * On sign-in the guest copy's unsaved plans move into the account copy. A guest plan saved in a
 * signed-in visit is already on the server, so it is dropped. A clean account draft gives way to an
 * unsaved guest draft, which then goes through reconcile like any other. A dirty account draft is
 * unsynced work, so both copies stay. A blank guest draft stays in the guest copy.
 */
export function adoptGuestPlans(guest: Store, account: Store): { account: Store; guest: Store } {
  const accountPlans: Record<string, Draft> = { ...account.plans };
  const guestPlans: Record<string, Draft> = {};
  for (const [key, d] of Object.entries(guest.plans)) {
    if (d.savedAt !== null && !d.dirty) continue; // the account already has it
    const held = accountPlans[key];
    if (isBlank(d)) guestPlans[key] = d;
    else if (!held) accountPlans[key] = d;
    else if (!held.dirty) accountPlans[key] = { ...d, dirty: true };
    else guestPlans[key] = d;
  }
  return {
    account: {
      ...account,
      active: account.active ?? guest.active,
      plans: accountPlans,
      ...(account.terms || !guest.terms ? {} : { terms: guest.terms }),
    },
    guest: { ...guest, plans: guestPlans },
  };
}

const nextTerm = (t: string) => {
  const year = Number(t.slice(0, 4));
  if (t.endsWith("S")) return `${year}A`;
  if (t.endsWith("A")) return `${year}W`;
  return `${year + 1}S`;
};
const hasPlan = (s: Store, term: string) =>
  Object.entries(s.plans).some(([k, d]) => k.startsWith(`${term}/`) && !isBlank(d));

/**
 * The terms the timetable offers, oldest first: the catalog's, the added ones and any holding a plan,
 * less the removed ones. Terms before the enrolled term drop out, and the enrolled term runs on to
 * the latest one. A term holding a plan is always shown. Never empty: falls back to the latest
 * catalog term.
 */
export function shownTerms(s: Store, catalogTerms: string[]): string[] {
  const t = s.terms ?? { added: [], removed: [] };
  const planned = Object.entries(s.plans)
    .filter(([, d]) => !isBlank(d))
    .map(([k]) => k.slice(0, 5));
  const all = new Set([...catalogTerms, ...t.added, ...planned]);
  if (t.enrolled) {
    const latest = sortTerms([...all]).at(-1) ?? t.enrolled;
    const end = termOrder(latest) > termOrder(t.enrolled) ? latest : t.enrolled;
    for (let x = t.enrolled; termOrder(x) <= termOrder(end); x = nextTerm(x)) all.add(x);
  }
  const shown = sortTerms([...all]).filter(
    (x) =>
      hasPlan(s, x) ||
      (!t.removed.includes(x) && (!t.enrolled || termOrder(x) >= termOrder(t.enrolled))),
  );
  return shown.length ? shown : sortTerms(catalogTerms).slice(-1);
}

/** Adds a term to the list, or null when it is already shown or the list is full. */
export function addTerm(s: Store, term: string, catalogTerms: string[]): Store | null {
  if (shownTerms(s, catalogTerms).includes(term)) return null;
  const t = s.terms ?? { added: [], removed: [] };
  const added = [...new Set([...t.added, term])];
  if (added.length > MAX_TERMS) return null;
  return {
    ...s,
    terms: { ...t, added, removed: t.removed.filter((x) => x !== term) },
  };
}

/**
 * Removes a term: its plans are blanked (the account copy then loses their courses on the next
 * save), and the term is listed as removed. Other terms are untouched.
 */
export function removeTerm(s: Store, term: string): Store {
  let next = s;
  for (const slot of [1, 2, 3]) {
    const d = getPlan(s, term, slot);
    if (isBlank(d)) continue;
    next = put(next, term, slot, {
      name: "",
      courseIds: [],
      savedAt: d.savedAt,
      dirty: true,
      ...(d.sent ? { sent: d.sent } : {}),
    });
  }
  const t = next.terms ?? { added: [], removed: [] };
  return {
    ...next,
    terms: {
      ...t,
      added: t.added.filter((x) => x !== term),
      removed: [...t.removed.filter((x) => x !== term), term].slice(-MAX_TERMS), // oldest dropped
    },
  };
}

/** Sets the term the student enrolled in (April or September), or clears it with null. */
export function setEnrolled(s: Store, term: string | null): Store {
  const t = s.terms ?? { added: [], removed: [] };
  if (term === null) {
    const { enrolled: _cleared, ...rest } = t;
    return { ...s, terms: rest };
  }
  if (!ENROLLED.test(term)) return s;
  // Saying "I started in this term" also brings it back if it had been removed.
  return { ...s, terms: { ...t, removed: t.removed.filter((r) => r !== term), enrolled: term } };
}

/**
 * Removes everything held for terms past the retention limit. The account deletes its own copies, so
 * nothing is queued to be sent. The enrolled term stays: it is one value, not a schedule.
 */
export function pruneObsolete(s: Store, today: string): { store: Store; dropped: string[] } {
  const old = (term: string) => termAge(term, today) === "obsolete";
  const dropped = [
    ...new Set(
      Object.entries(s.plans)
        .filter(([k, d]) => old(k.slice(0, 5)) && !isBlank(d))
        .map(([k]) => k.slice(0, 5)),
    ),
  ];
  const plans = Object.entries(s.plans).filter(([k]) => !old(k.slice(0, 5)));
  const t = s.terms;
  const stale =
    plans.length !== Object.keys(s.plans).length ||
    !!(t && [...t.added, ...t.removed].some(old)) ||
    !!(s.active && old(s.active.term));
  if (!stale) return { store: s, dropped };
  return {
    store: {
      ...s,
      plans: Object.fromEntries(plans),
      active: s.active && !old(s.active.term) ? s.active : null,
      ...(t
        ? {
            terms: {
              ...t,
              added: t.added.filter((x) => !old(x)),
              removed: t.removed.filter((x) => !old(x)),
            },
          }
        : {}),
    },
    dropped,
  };
}
