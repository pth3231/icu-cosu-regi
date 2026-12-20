import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { requireUser, requireUserPage } from "../auth/session";
import { decide, listPending } from "../db/professor-requests";
import type { Env } from "../env";
import { Layout } from "../views/layout";

const adminOnly = createMiddleware<Env>(async (c, next) =>
  c.get("user").role === "admin" ? next() : c.text("Admins only", 403),
);

export const admin = new Hono<Env>();

admin.get("/requests", requireUserPage, adminOnly, async (c) => {
  const pending = await listPending(c.env.DB);
  return c.html(
    <Layout title="Professor requests" user={c.get("user")} tab="role">
      <h1 class="text-2xl font-bold tracking-tight">Professor requests</h1>
      {pending.length === 0 ? (
        <p class="mt-2 text-ink-soft">No pending requests.</p>
      ) : (
        <ul class="mt-4 grid gap-4 md:grid-cols-2">
          {pending.map((r) => (
            <li class="panel">
              <p class="font-medium">{r.email}</p>
              <p class="mt-1 break-words text-sm text-ink-soft">{r.note ?? "No note"}</p>
              <div class="mt-3 flex gap-3">
                <form method="post" action={`/admin/requests/${r.userId}/approve`}>
                  <button type="submit" class="btn btn-primary">
                    Approve
                  </button>
                </form>
                <form method="post" action={`/admin/requests/${r.userId}/reject`}>
                  <button type="submit" class="btn btn-quiet">
                    Reject
                  </button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Layout>,
  );
});

admin.post("/requests/:id/:decision{approve|reject}", requireUser, adminOnly, async (c) => {
  const decision = c.req.param("decision") === "approve" ? "approved" : "rejected";
  const done = await decide(c.env.DB, Number(c.req.param("id")), decision);
  return done ? c.redirect("/admin/requests", 303) : c.text("No pending request", 404);
});
