import { Hono } from "hono";
import { requireUser, requireUserPage } from "../auth/session";
import { getRequest, requestProfessorRole } from "../db/professor-requests";
import type { Env } from "../env";
import { Layout } from "../views/layout";

export const professor = new Hono<Env>();

professor.get("/", requireUserPage, async (c) => {
  const user = c.get("user");
  const request = await getRequest(c.env.DB, user.id);
  return c.html(
    <Layout title="Professor role" signedIn>
      <h1 class="text-2xl font-semibold">Professor role</h1>
      {user.role !== "student" ? (
        <p class="mt-2">You are signed in as {user.role}.</p>
      ) : request?.status === "pending" ? (
        <p class="mt-2">Your request is pending. The admin will review it.</p>
      ) : (
        <>
          {request?.status === "rejected" && (
            <p class="mt-2">Your last request was rejected. You can ask again after a day.</p>
          )}
          <form method="post" action="/professor/request" class="mt-4 flex flex-col gap-3">
            <label class="flex flex-col gap-1">
              Note for the admin (optional, for example a link to your faculty page)
              <textarea name="note" maxlength={500} rows={3} class="border px-2 py-1" />
            </label>
            <button type="submit" class="w-fit rounded bg-stone-900 px-3 py-1 text-white">
              Request the professor role
            </button>
          </form>
        </>
      )}
    </Layout>,
  );
});

professor.post("/request", requireUser, async (c) => {
  const body = await c.req.parseBody();
  const result = await requestProfessorRole(c.env.DB, c.get("user"), String(body.note ?? ""));
  if ("ok" in result) return c.redirect("/professor", 303);
  const status = { not_student: 403, pending: 409, cooldown: 429 }[result.error] as 403 | 409 | 429;
  return c.text(
    {
      not_student: "Only students can ask for the professor role.",
      pending: "You already have a pending request.",
      cooldown: "Please wait a day after a rejection before asking again.",
    }[result.error],
    status,
  );
});
