// Plans in the browser: the localStorage draft, saving to the account, and what to show about it.
// The rules live in src/timetable/store.ts; this file only does storage and network.
import {
  adoptGuestPlans,
  type Conflict,
  type Draft,
  emptyStore,
  getPlan,
  keepMine,
  markSaved,
  markSent,
  type PlanRef,
  parseStore,
  pending,
  planKey,
  pruneObsolete,
  reconcile,
  type ServerPlan,
  type Store,
  unsavedOnly,
  useServer,
} from "../timetable/store";

const GUEST_KEY = "icu:timetable:v1";
const RETRY_MS = 30_000;
const RETRY_MAX_MS = 600_000;

let store: Store = emptyStore();
let key = GUEST_KEY; // where this page keeps the plans: per account once signed in
let canStore = true;
let who: Record<string, string> = {}; // says which account this page belongs to
let saving = false;
let pulling = false; // one read of the account at a time: a late older answer must not win
let again = false; // a save was asked for while one was running
let timer = 0; // a change waits for the pause to end
let saves = 0; // answered since the page was opened
let retryTimer = 0;
let retryMs = RETRY_MS;
let serverProblem = false; // the last call got a 5xx answer, or a 429: too many requests
let ended = false; // the account refused the session: drafts stay here until the student signs in again
let foreign = false; // the browser went to someone else, and this page holds the only copy of a plan
let mine: string | undefined; // the account this page was opened for, none for a guest
let noted: string | undefined; // whose browser it was when the page loaded
let loaded = false; // the saved plans were read once: until then nothing is sent, so nothing is overwritten
let onChange: () => void = () => {};
let onData: () => unknown = () => {};
let onRefused: (term: string) => unknown = () => {};
let ask: (c: Conflict) => Promise<"mine" | "saved"> = async () => "mine";
let told = false; // another tab stored something: the plans this page was opened with may be older
window.addEventListener("storage", () => {
  told = true;
});
const rejected = new Map<string, { sig: string; message: string }>(); // plan key -> why the account refused it
const waiting = new Set<string>(); // plan keys whose conflict the student has not answered yet

/** Where this browser keeps the plans of an account, or of a guest. */
export const keyOf = (id?: string | number) => (id ? `${GUEST_KEY}:u${id}` : GUEST_KEY);
/** The term this browser was left on, before "init" reads the plans. Throws when storage is blocked. */
export const lastTerm = (id?: number) =>
  parseStore(localStorage.getItem(keyOf(id))).active?.term ?? "";
export const current = () => store;
export const storageWorks = () => canStore;
/** True once this page has the account's saved plans. */
export const synced = () => loaded;
/** True while this page only keeps an unsaved plan for its account, and takes no edits. */
export const takenByOther = () => foreign;
const sig = (d: Draft) => JSON.stringify([d.name, d.courseIds, d.position ?? 0]);
/** Why the account refused this plan as it is now. */
const refusal = ({ term, slot }: PlanRef) => {
  const bad = rejected.get(planKey(term, slot));
  return bad?.sig === sig(getPlan(store, term, slot)) ? bad.message : undefined;
};

function persist() {
  try {
    localStorage.setItem(key, JSON.stringify(store));
    canStore = true;
  } catch {
    canStore = false; // private mode or a full disk: the plan lives in this page only
  }
  return canStore;
}

/** Shows the page of whoever has the browser now, unless a plan that exists nowhere else would go. */
function leave() {
  foreign = !canStore && pending(store).length > 0;
  if (!foreign) return window.location.reload();
  ended = true; // offers the sign-in, and reads the account again once the student is back
  onChange();
}

/** Another account signed in since this page loaded: show that account's page instead. */
async function otherAccount(res: Response) {
  if (res.status !== 403) return false;
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  if (body?.error !== "other_account") return false;
  leave();
  return true;
}

/** Whose browser this is now, as the last sign-in or sign-out noted it. "0" after a sign-out. */
export const browserUser = () => /(?:^|; )__Host-user=([^;]*)/.exec(document.cookie)?.[1];

/**
 * Someone signed out or into another account since this page loaded: what is typed here is not for
 * this page's account, so show the right page instead. A session that only ended does not count.
 */
function takenOver() {
  const now = browserUser();
  foreign = false;
  if (!mine || !now || now === mine || now === noted) return false;
  leave();
  return true;
}

/**
 * On a signed-out page: removes what this browser keeps of accounts, except what exists nowhere else.
 * True when unsaved plans of an account wait here.
 */
function forgetAccounts() {
  const kept = browserUser(); // its session ended with no sign-out: another tab may still show it
  let waits = false;
  for (const k of Object.keys(localStorage)) {
    const [, kind, id] = /^icu:(\w+):v1:u(\d+)$/.exec(k) ?? [];
    if (!id) continue;
    const copy = kind === "timetable" ? unsavedOnly(parseStore(localStorage.getItem(k))) : null;
    if (copy && pending(copy).length > 0) waits = true;
    if (id === kept) continue;
    if (copy) localStorage.setItem(k, JSON.stringify(copy));
    else localStorage.removeItem(k);
  }
  return waits;
}

/**
 * Tries again by itself, after twice the wait each time. Every open page does this, so the waits differ,
 * and a hidden page sends nothing until it is shown: they must not keep a server in trouble.
 */
function retryLater(again: () => unknown) {
  clearTimeout(retryTimer);
  const ms = retryMs;
  retryTimer = window.setTimeout(
    () => {
      // A success since then has reset the wait: leave it short.
      if (ms === retryMs) retryMs = Math.min(ms * 2, RETRY_MAX_MS);
      if (!document.hidden) again();
    },
    ms * (1 + Math.random() / 2),
  );
}

function noteAnswer({ status }: Response) {
  ended = status === 401;
  serverProblem = status >= 500 || status === 429;
  if (!serverProblem) retryMs = RETRY_MS;
}

// The server's date: a device clock set years ahead must not delete anyone's plans.
export const today = () => document.getElementById("timetable")?.dataset.today as string;

export function init(opts: {
  onChange: () => void;
  /** Called when plans were replaced by what the account holds, so the page must redraw everything. */
  onData: () => unknown;
  ask: (c: Conflict) => Promise<"mine" | "saved">;
  /** A signed-out page, and this browser holds unsaved plans of an account. */
  onWaiting: () => void;
  /** Terms whose schedules were deleted as too old. */
  onObsolete: (terms: string[]) => void;
  /** The account refused a plan of this term: the page's course list may be too old for it. */
  onRefused: (term: string) => unknown;
}) {
  onChange = opts.onChange;
  onData = opts.onData;
  onRefused = opts.onRefused;
  ask = opts.ask;
  mine = document.getElementById("timetable")?.dataset.user;
  key = keyOf(mine);
  if (mine) who = { "x-plan-user": mine };
  noted = browserUser();
  try {
    const guest = parseStore(localStorage.getItem(GUEST_KEY));
    if (key === GUEST_KEY) store = guest;
    else {
      // Unsaved guest plans move into the account; plans already on the server are dropped from the guest copy.
      const moved = adoptGuestPlans(guest, parseStore(localStorage.getItem(key)));
      store = moved.account;
      // The guest copy is only rewritten once the account copy is safely stored.
      if (persist()) {
        const left = pruneObsolete(moved.guest, today()).store;
        localStorage.setItem(GUEST_KEY, JSON.stringify(left));
      }
    }
    if (!mine && forgetAccounts()) opts.onWaiting();
  } catch {
    canStore = false;
  }
  window.addEventListener("online", () => void flush());
  // Another tab of this browser changed the plans: take its copy, so this page does not overwrite it.
  const take = (text: string | null) => {
    const theirs = parseStore(text);
    // Unsent changes that could not be stored are only here: they stay, next to the other tab's plans.
    const plans = { ...theirs.plans, ...(canStore ? {} : unsavedOnly(store)?.plans) };
    // The plans are shared between tabs; which one is on screen is this tab's own.
    store = pruneObsolete({ ...theirs, plans, active: store.active }, today()).store;
    onData();
  };
  window.addEventListener("storage", (e) => {
    if (e.key === key && e.storageArea === localStorage) take(e.newValue);
  });
  // Schedules past the retention limit are removed from this device; the account does its own.
  const aged = pruneObsolete(store, today());
  if (aged.store !== store) {
    store = aged.store;
    persist();
  }
  if (aged.dropped.length) opts.onObsolete(aged.dropped);
  // Leaving or hiding the page: send what is waiting now, not after the delay.
  window.addEventListener("pagehide", () => void flush(true));
  // A sign-out ends the session before "pagehide" fires, so what is waiting goes first, for 2 s at most.
  let going = false;
  document.addEventListener("submit", (e) => {
    const form = e.target as HTMLFormElement;
    if (!form.action.includes("/auth/") || pending(store).length === 0) return;
    e.preventDefault();
    if (going) return;
    going = true;
    void Promise.race([sendAll(), wait(2000)]).finally(() => {
      going = false;
      form.submit();
    });
  });
  // Closing the page would lose what only this page has.
  window.addEventListener("beforeunload", (e) => {
    if (!canStore && pending(store).length) e.preventDefault();
  });
  // Back from the browser's page cache: this page was not told what other pages stored meanwhile, nor
  // that the connection returned.
  window.addEventListener("pageshow", (e) => {
    if (!e.persisted || takenOver()) return;
    if (canStore) take(localStorage.getItem(key));
    if (!ended) void flush(); // else "visibilitychange" reads the account first
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && takenOver()) return;
    if (ended && !document.hidden)
      void pull(); // perhaps signed in again in another tab
    // A student who looks elsewhere after every course must not cost a save each time.
    else if (!timer || !canStore || saves < 3) void flush(document.hidden);
  });
}

/** A change by the student or a move between plans. Saved to the browser at once, to the account soon. */
export function change(fn: (s: Store) => Store, opts: { quiet?: boolean } = {}) {
  if (takenOver() && !(foreign && opts.quiet)) return; // looking at the other plans stays possible
  store = fn(store);
  persist();
  onChange();
  if (!opts.quiet) schedule();
}

function flushIn(ms: number) {
  clearTimeout(timer);
  timer = window.setTimeout(() => void flush(), ms);
}

/**
 * Sends the change once the student pauses: for 5 s, then 20 s, 80 s and 320 s as more saves were sent,
 * so a plan costs few requests unless its changes are over 320 s apart. The browser keeps the draft
 * meanwhile. Leaving the page sends it at once, and so does hiding it until 3 saves were sent.
 * Without storage only this page has it: 1 s.
 */
function schedule() {
  if (mine) flushIn(canStore ? 5000 * 4 ** Math.min(saves, 3) : 1000);
}

const wait = (ms: number) => new Promise((done) => window.setTimeout(done, ms));

/** Sends every change, also one made after the save now on its way. */
async function sendAll() {
  while (pulling || saving) await wait(50);
  await flush(true);
}

async function push(ref: PlanRef): Promise<"ok" | "retry" | "rejected"> {
  const key = planKey(ref.term, ref.slot);
  const sent = { ...getPlan(store, ref.term, ref.slot) };
  const empty = sent.name === "" && sent.courseIds.length === 0;
  const url = `/api/plans/${ref.term}/${ref.slot}`;
  const base = sent.savedAt; // the copy this draft was built on: the server refuses the save if it moved
  store = markSent(store, ref.term, ref.slot);
  persist();
  let res: Response;
  try {
    // keepalive: the request still arrives if the page is closed right after it leaves.
    res = await fetch(empty ? `${url}?base=${encodeURIComponent(base ?? "")}` : url, {
      method: empty ? "DELETE" : "PUT",
      keepalive: true,
      headers: { ...who, "content-type": "application/json" },
      body: empty
        ? undefined
        : JSON.stringify({
            name: sent.name,
            courseIds: sent.courseIds,
            position: sent.position ?? 0,
            base,
          }),
    });
  } catch {
    if (navigator.onLine) retryLater(flush); // offline: the "online" event tries again
    return "retry";
  }
  noteAnswer(res);
  if (!serverProblem) saves++; // an outage must not make the next change wait longer
  if (await otherAccount(res)) return "retry";
  if (res.status === 409) {
    await pull(); // another device or tab saved first: reconcile, which asks or uploads
    return "retry";
  }
  if (res.status === 422 || res.status === 400 || res.status === 404) {
    rejected.set(key, { sig: sig(sent), message: await refusalText(res) });
    if (res.status === 422) {
      await onRefused(ref.term);
      again = true; // sent once more if the newest course list changed the plan
    }
    return "rejected";
  }
  if (!res.ok) return "retry"; // the session ended, or a server error
  foreign = false;
  rejected.delete(key);
  const saved: ServerPlan = empty
    ? { ...ref, name: "", courseIds: [], updatedAt: new Date().toISOString() }
    : ((await res.json()) as ServerPlan);
  store = markSaved(store, ref.term, ref.slot, saved, sent);
  persist();
  return "ok";
}

async function refusalText(res: Response): Promise<string> {
  if (res.status === 404) return "this term's course list is not available";
  try {
    const body = (await res.json()) as { error?: string; errors?: { reason: string }[] };
    if (body.error === "obsolete_term") return "this term's schedule is obsolete, reload the page";
    const reasons = new Set((body.errors ?? []).map((e) => e.reason));
    if (reasons.has("unknown")) return "a course is no longer offered; reload the page";
    if (reasons.has("clash"))
      return "two courses overlap in time; reload the page if no overlap is shown";
    if (reasons.has("duplicate")) return "the same course is in the plan twice";
    if (reasons.has("no_time")) return "a course has no set time";
  } catch {
    // fall through to the general text
  }
  return "the plan is not valid";
}

/** Sends every dirty plan. Stops quietly when offline; the next try is on reconnect or the next change. */
export async function flush(leaving = false): Promise<void> {
  clearTimeout(timer);
  timer = 0;
  if (!mine || !navigator.onLine) return;
  if (!loaded) return pull(); // which sends what is ahead
  if (saving) {
    again = true;
    return;
  }
  saving = true;
  onChange();
  const sent: Promise<string>[] = [];
  try {
    for (const ref of pending(store)) {
      if (waiting.has(planKey(ref.term, ref.slot)) || refusal(ref)) continue;
      const answer = push(ref);
      sent.push(answer);
      // On leaving, the page may be gone before the first answer: every plan goes at once.
      if (!leaving && (await answer) === "retry") break;
    }
    await Promise.all(sent);
  } finally {
    saving = false;
    onChange();
    if (again) {
      again = false;
      flushIn(1000);
    }
    // A server problem is usually brief: try again by itself, once at a time.
    if (serverProblem && pending(store).length > 0) retryLater(flush);
  }
}

/**
 * Merges the account's saved plans, asks about differences and sends what is ahead. The page gives the
 * plans it opened with; without them, or once another tab stored something, they are fetched.
 */
export async function pull(given?: ServerPlan[]) {
  if (!mine || pulling) return;
  pulling = true;
  let merged = false;
  try {
    merged = await merge(given);
  } finally {
    pulling = false;
  }
  if (!merged) return;
  await flush();
  onData();
}

async function fetchPlans(): Promise<ServerPlan[] | null> {
  try {
    const res = await fetch("/api/plans", { headers: who });
    noteAnswer(res);
    if (await otherAccount(res)) return null;
    if (res.ok) return ((await res.json()) as { plans: ServerPlan[] }).plans;
    if (serverProblem) retryLater(pull);
    onChange();
  } catch {
    if (navigator.onLine) retryLater(pull); // offline: the "online" event tries again
  }
  return null;
}

async function merge(given?: ServerPlan[]): Promise<boolean> {
  const plans = given && !told ? given : await fetchPlans();
  if (!plans) return false;
  loaded = true;
  const r = reconcile(store, plans);
  store = r.store;
  persist();
  for (const c of r.conflicts) waiting.add(planKey(c.term, c.slot));
  await onData(); // takes out what is no longer offered, before it is sent
  for (const c of r.conflicts) {
    const choice = await ask(c);
    store = choice === "mine" ? keepMine(store, c.server) : useServer(store, c.server);
    waiting.delete(planKey(c.term, c.slot));
    persist();
    onData();
  }
  return true;
}

export type Status = {
  kind: "guest" | "saved" | "dirty" | "saving" | "choose" | "refused" | "ended";
  text: string;
};

/** What to tell the student about the plan they are looking at. */
export function status(ref: PlanRef): Status {
  const d = getPlan(store, ref.term, ref.slot);
  if (!mine) {
    return {
      kind: "guest",
      text: canStore ? "Saved on this device only" : "Not kept: this browser blocks storage",
    };
  }
  if (foreign) {
    const text = "Not saved: this page is for another account. Sign in to it again";
    return { kind: "ended", text };
  }
  if (waiting.has(planKey(ref.term, ref.slot)))
    return { kind: "choose", text: "Choose which version to keep" };
  const why = refusal(ref);
  if (d.dirty && why) return { kind: "refused", text: `Not saved: ${why}` };
  if (ended) {
    const text = !d.dirty
      ? "Signed out. Sign in again to save changes"
      : canStore
        ? "Kept on this device. Sign in again to save"
        : "Not saved. Sign in again and keep this page open";
    return { kind: "ended", text };
  }
  if (d.dirty && saving) return { kind: "saving", text: "Saving…" };
  if (d.dirty && serverProblem) {
    return { kind: "dirty", text: "Not saved yet (server problem, trying again)" };
  }
  if (d.dirty)
    return { kind: "dirty", text: navigator.onLine ? "Not saved yet" : "Not saved yet (offline)" };
  return { kind: "saved", text: d.savedAt ? "Saved" : "Empty" };
}
