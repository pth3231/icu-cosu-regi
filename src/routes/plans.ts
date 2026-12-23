import type { Context } from "hono";
import { Hono } from "hono";
import { requireUser } from "../auth/session";
import { readTimeRows } from "../db/period-times";
import { deletePlan, listPlans, purgePlansBefore, savedAtOf, savePlan } from "../db/plans";
import type { Env } from "../env";
import { validateCatalog } from "../timetable/catalog";
import { validatePlan } from "../timetable/plan";
import { timesFrom } from "../timetable/schedule";

import { currentTerm, jstDate, KEEP_YEARS, termAge } from "../timetable/terms";

const TERM = /^\d{4}[SAW]$/;
const MAX_BODY = 4096;
const NAME_MAX = 24;

export const plans = new Hono<Env>();

// Plans belong to the signed-in account, whatever its role: an admin is also a student.
plans.use(requireUser);

// The page says whose it is. After another account signs in, an open page must not read or write it.
plans.use(async (c, next) => {
  const page = c.req.header("x-plan-user");
  if (page !== undefined && page !== String(c.get("user").id))
    return c.json({ error: "other_account" }, 403);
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

/**
 * The save time the student's copy was built on. A different stored copy means another device or tab
 * saved first, so the save is refused and the page reconciles. No base: no check (older pages).
 * shortcut: read then write, so two saves in the same instant can both pass; upgrade to a conditional write.
 */
async function isStale(
  c: Context<Env>,
  where: { term: string; slot: number },
  base: string | null | undefined,
) {
  if (base === undefined) return false;
  return (await savedAtOf(c.env.DB, c.get("user").id, where.term, where.slot)) !== base;
}

plans.get("/", async (c) => {
  const year = Number(currentTerm(jstDate(Date.now())).slice(0, 4));
  await purgePlansBefore(c.env.DB, c.get("user").id, String(year - KEEP_YEARS + 1));
  return c.json({ plans: await listPlans(c.env.DB, c.get("user").id) });
});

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

  if (await isStale(c, where, base as string | null | undefined)) return stale(c);

  // The catalog is a static file; the Worker reads it only here, once per save.
  if (!c.env.ASSETS) {
    throw new Error(
      "ASSETS binding is missing: restart the dev server and check the assets block in wrangler.jsonc",
    );
  }
  const file = await c.env.ASSETS.fetch(new URL(`/catalog/${where.term}.json`, c.req.url));
  if (!file.ok) return c.json({ error: "unknown_term" }, 404);
  const catalog = validateCatalog(await file.json());
  if (!catalog.ok) return c.json({ error: "catalog_unavailable" }, 500);

  // No fallback to the official times: a read error is a 500, and the page tries again.
  const times = timesFrom(await readTimeRows(c.env.DB));
  const checked = validatePlan(courseIds as string[], catalog.catalog.courses, times);
  if (!checked.ok) return c.json({ error: "invalid_plan", errors: checked.errors }, 422);

  return c.json(
    await savePlan(
      c.env.DB,
      c.get("user").id,
      where.term,
      where.slot,
      name.trim(),
      courseIds as string[],
      (position as number | undefined) ?? null,
    ),
  );
});

plans.delete("/:term/:slot", async (c) => {
  const where = address(c);
  if (!where) return bad(c);
  const raw = c.req.query("base");
  if (raw !== undefined && (await isStale(c, where, raw === "" ? null : raw))) return stale(c);
  await deletePlan(c.env.DB, c.get("user").id, where.term, where.slot);
  return c.body(null, 204);
});
