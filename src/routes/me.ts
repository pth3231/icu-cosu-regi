import type { Context } from "hono";
import { Hono } from "hono";
import { guard } from "../auth/session";
import { readTimeRows } from "../db/period-times";
import type { Env } from "../env";
import { jstDate } from "../timetable/terms";
import { accountPlans } from "./plans";

/**
 * All the static timetable page has to ask the Worker: who is here, their plans, the period times and
 * the date. A guest, or a session that has ended, gets the same answer without a user and plans.
 */
async function visit(c: Context<Env>) {
  const user = c.get("session") && c.get("user");
  return c.json({
    user: user && { id: user.id, role: user.role },
    plans: user ? await accountPlans(c) : [],
    times: await readTimeRows(c.env.DB),
    today: jstDate(Date.now()),
  });
}

export const me = new Hono<Env>();
me.get("/", guard(visit), visit);
