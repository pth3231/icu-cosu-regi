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
    <Layout title="Professor requests" signedIn>
      <h1 class="text-2xl font-semibold">Professor requests</h1>
      {pending.length === 0 ? (
        <p class="mt-2 text-stone-600">No pending requests.</p>
      ) : (
        <ul class="mt-4 flex flex-col gap-4">
          {pending.map((r) => (
            <li class="rounded border p-4">
              <p class="font-medium">{r.email}</p>
              <p class="text-sm text-stone-600">{r.note ?? "No note"}</p>
              <div class="mt-3 flex gap-3">
                <form method="post" action={`/admin/requests/${r.userId}/approve`}>
                  <button type="submit" class="rounded bg-stone-900 px-3 py-1 text-white">
                    Approve
                  </button>
                </form>
                <form method="post" action={`/admin/requests/${r.userId}/reject`}>
                  <button type="submit" class="rounded border px-3 py-1">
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
