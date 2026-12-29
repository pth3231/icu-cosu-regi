import type { Context } from "hono";
import { Hono } from "hono";
import { guard, mayWrite } from "../auth/session";
import { readTimeRows } from "../db/period-times";
import { deletePlan, findPlan, listPlans, purgePlansBefore, savePlan } from "../db/plans";
import type { Env } from "../env";
import { loadCatalog } from "../timetable/load";
import { validatePlan } from "../timetable/plan";
import { timesFrom } from "../timetable/schedule";
import { currentTerm, jstDate, KEEP_YEARS, TERM, termAge } from "../timetable/terms";

const MAX_BODY = 4096;
const NAME_MAX = 24;

export const plans = new Hono<Env>();

// Plans belong to the signed-in account, whatever its role: an admin is also a student.
plans.use(guard((c) => c.json({ error: "signed_out" }, 401)));

// The page says whose it is. After another account signs in, an open page must not read or write it.
plans.use(async (c, next) => {
  const page = c.req.header("x-plan-user");
  if (page !== undefined && page !== String(c.get("user").id))
    return c.json({ error: "other_account" }, 403);
  if (c.req.method !== "GET" && !(await mayWrite(c))) return c.json({ error: "too_many" }, 429);
  await next();
});

const address = (c: Context<Env>) => {
  const term = c.req.param("term") ?? "";
  const slot = c.req.param("slot") ?? "";
  return TERM.test(term) && /^[1-3]$/.test(slot) ? { term, slot: Number(slot) } : null;
};
const hasControlCharacter = (text: string) =>
  [...text].some((ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return code < 32 || code === 127;
  });
const bad = (c: Context<Env>) => c.json({ error: "bad_request" }, 400);
const stale = (c: Context<Env>) => c.json({ error: "stale" }, 409);

/** The signed-in account's plans, after deleting those past the retention limit. */
export async function accountPlans(c: Context<Env>) {
  const year = Number(currentTerm(jstDate(Date.now())).slice(0, 4));
  await purgePlansBefore(c.env.DB, c.get("user").id, String(year - KEEP_YEARS + 1));
  return listPlans(c.env.DB, c.get("user").id);
}

plans.get("/", async (c) => c.json({ plans: await accountPlans(c) }));

plans.put("/:term/:slot", async (c) => {
  const where = address(c);
  if (!where) return bad(c);
  // Nothing outside the retention window is stored, however the request was made.
  if (termAge(where.term, jstDate(Date.now())) !== "kept")
    return c.json({ error: "obsolete_term" }, 422);

  const raw = await c.req.text();
  if (raw.length > MAX_BODY) return c.json({ error: "too_large" }, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return bad(c);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return bad(c);
  const { name, courseIds, base, position, ...extra } = body as Record<string, unknown>;
  if (Object.keys(extra).length > 0) return bad(c);
  if (
    position !== undefined &&
    !(Number.isInteger(position) && (position as number) >= 0 && (position as number) <= 3)
  )
    return bad(c);
  if (base !== undefined && base !== null && typeof base !== "string") return bad(c);
  if (typeof name !== "string" || [...name.trim()].length > NAME_MAX || hasControlCharacter(name)) {
    return bad(c);
  }
  if (
    !Array.isArray(courseIds) ||
    !courseIds.every((id) => typeof id === "string" && id.length <= 32)
  ) {
    return bad(c);
  }

  // The base is the save time the student's copy was built on. A different stored copy means another device
  // or tab saved first, so the save is refused and the page reconciles. No base: no check (older pages).
  const userId = c.get("user").id;
  const stored = await findPlan(c.env.DB, userId, where.term, where.slot);
  if (base !== undefined && base !== (stored?.updatedAt ?? null)) return stale(c);

  // The catalog is a static file; read once per save.
  const loaded = await loadCatalog(c.env.ASSETS, c.req.url, where.term);
  if (!loaded.ok)
    return c.json({ error: loaded.reason }, loaded.reason === "unknown_term" ? 404 : 500);

  // No fallback to the official times: a read error is a 500, and the page tries again.
  const times = timesFrom(await readTimeRows(c.env.DB));
  const checked = validatePlan(courseIds as string[], loaded.catalog.courses, times);
  if (!checked.ok) return c.json({ error: "invalid_plan", errors: checked.errors }, 422);

  const next = { name: name.trim(), courseIds: courseIds as string[] };
  const place = (position as number | undefined) ?? null;
  if (
    stored &&
    stored.name === next.name &&
    stored.courseIds.join() === next.courseIds.join() &&
    (place === null || place === (stored.position ?? 0))
  )
    return c.json(stored);

  const saved = await savePlan(
    c.env.DB,
    userId,
    where.term,
    where.slot,
    next.name,
    next.courseIds,
    place,
    base as string | null | undefined,
  );
  return saved ? c.json(saved) : stale(c);
});

plans.delete("/:term/:slot", async (c) => {
  const where = address(c);
  if (!where) return bad(c);
  const base = c.req.query("base");
  const userId = c.get("user").id;
  // An empty base: the page knows of no saved plan, so there must be none.
  if (base === "") {
    if (await findPlan(c.env.DB, userId, where.term, where.slot)) return stale(c);
  } else {
    const deleted = await deletePlan(c.env.DB, userId, where.term, where.slot, base);
    if (base !== undefined && !deleted) return stale(c);
  }
  return c.body(null, 204);
});
