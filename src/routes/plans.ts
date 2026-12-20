import type { Context } from "hono";
import { Hono } from "hono";
import { requireUser } from "../auth/session";
import { deletePlan, listPlans, savePlan } from "../db/plans";
import type { Env } from "../env";
import { validateCatalog } from "../timetable/catalog";
import { validatePlan } from "../timetable/plan";

const TERM = /^\d{4}[SAW]$/;
const MAX_BODY = 4096;
const NAME_MAX = 24;

export const plans = new Hono<Env>();

// Plans belong to the signed-in account, whatever its role: an admin is also a student.
plans.use(requireUser);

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

plans.get("/", async (c) => c.json({ plans: await listPlans(c.env.DB, c.get("user").id) }));

plans.put("/:term/:slot", async (c) => {
  const where = address(c);
  if (!where) return bad(c);

  const raw = await c.req.text();
  if (raw.length > MAX_BODY) return c.json({ error: "too_large" }, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return bad(c);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return bad(c);
  const { name, courseIds, ...extra } = body as Record<string, unknown>;
  if (Object.keys(extra).length > 0) return bad(c);
  if (typeof name !== "string" || [...name.trim()].length > NAME_MAX || hasControlCharacter(name)) {
    return bad(c);
  }
  if (
    !Array.isArray(courseIds) ||
    !courseIds.every((id) => typeof id === "string" && id.length <= 32)
  ) {
    return bad(c);
  }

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

  const checked = validatePlan(courseIds as string[], catalog.catalog.courses);
  if (!checked.ok) return c.json({ error: "invalid_plan", errors: checked.errors }, 422);

  return c.json(
    await savePlan(
      c.env.DB,
      c.get("user").id,
      where.term,
      where.slot,
      name.trim(),
      courseIds as string[],
    ),
  );
});

plans.delete("/:term/:slot", async (c) => {
  const where = address(c);
  if (!where) return bad(c);
  await deletePlan(c.env.DB, c.get("user").id, where.term, where.slot);
  return c.body(null, 204);
});
