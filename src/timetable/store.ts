// The browser's copy of the plans (localStorage) and the rules for merging it with the account's
// saved plans. Pure: storage and network live in src/client. No imports from the browser or Worker.

export type Draft = {
  name: string;
  courseIds: string[];
  savedAt: string | null;
  dirty: boolean;
  /** What was last sent to the account without an answer yet (see markSent). */
  sent?: string[];
};
export type Store = {
  v: 1;
  active: { term: string; slot: number } | null;
  plans: Record<string, Draft>;
};
export type ServerPlan = {
  term: string;
  slot: number;
  name: string;
  updatedAt: string;
  courseIds: string[];
};
export type PlanRef = { term: string; slot: number };
export type Conflict = PlanRef & { server: ServerPlan };

export const NAME_MAX = 24;
const MAX_IDS = 20;
const KEY = /^(\d{4}[SAW])\/([1-3])$/;
const TERM = /^\d{4}[SAW]$/;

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
): Store =>
  put(s, term, slot, {
    ...getPlan(s, term, slot),
    ...patch,
    ...(patch.name === undefined ? {} : { name: cleanName(patch.name) }),
    dirty: true,
  });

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

const SENT_KEPT = 5;
const signature = (d: { name: string; courseIds: string[] }) =>
  JSON.stringify([d.name, d.courseIds]);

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
  const { sent: _answered, ...rest } = cur;
  return put(s, term, slot, {
    ...rest,
    // An empty plan is deleted on the account: there is no copy to build on.
    savedAt: isBlank({ ...cur, ...saved }) ? null : saved.updatedAt,
    dirty: cur.dirty && !same(cur, sent),
  });
}

const fromServer = (p: ServerPlan): Draft => ({
  name: p.name,
  courseIds: [...p.courseIds],
  savedAt: p.updatedAt,
  dirty: false,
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
    if (!local || (isBlank(local) && !local.dirty)) plans[key] = fromServer(sp);
    else if (same(local, sp)) plans[key] = { ...local, savedAt: sp.updatedAt, dirty: false };
    else if (!local.dirty) {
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
    if (d.dirty && isBlank(d)) plans[key] = { ...d, savedAt: null, dirty: false };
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
    plans[key] = {
      name: cleanName(d.name),
      courseIds: ids,
      savedAt: d.savedAt,
      dirty: d.dirty,
      ...readSent(d.sent),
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
  return { v: 1, active, plans };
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
    account: { ...account, active: account.active ?? guest.active, plans: accountPlans },
    guest: { ...guest, plans: guestPlans },
  };
}
