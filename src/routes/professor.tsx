import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { guard, requireUserPage } from "../auth/session";
import { getRequest, requestProfessorRole } from "../db/professor-requests";
import type { Env } from "../env";
import { Layout } from "../views/layout";
import { MessagePage } from "../views/message";
import { SignInAgain } from "../views/sign-in-again";

const MAX_BODY = 8 * 1024; // a note of 500 characters, each at most 9 bytes once encoded

export const professor = new Hono<Env>();

const RequestForm = ({ user, note = "" }: { user: string; note?: string }) => (
  <form method="post" action="/professor/request" class="panel mt-4 flex max-w-xl flex-col gap-4">
    <input type="hidden" name="user" value={user} />
    <label class="flex flex-col gap-2 font-medium">
      Note for the admin (optional, for example a link to your faculty page)
      <textarea name="note" maxlength={500} rows={3} class="field font-normal">
        {note}
      </textarea>
    </label>
    <button type="submit" class="btn btn-primary">
      Request the professor role
    </button>
  </form>
);

/** The form again as it was posted, to be sent once its account is signed in. */
const keepTyped = (c: Context<Env>, status: 401 | 403, user: string, note: string) =>
  c.html(
    <Layout title="Professor role" user={c.get("user")} tab="role">
      <h1 class="text-2xl font-bold tracking-tight">Professor role</h1>
      <SignInAgain otherAccount={status === 403} />
      <RequestForm user={user} note={note} />
    </Layout>,
    status,
  );

professor.get("/", requireUserPage, async (c) => {
  const user = c.get("user");
  const request = await getRequest(c.env.DB, user.id);
  return c.html(
    <Layout title="Professor role" user={user} tab="role">
      <h1 class="text-2xl font-bold tracking-tight">Professor role</h1>
      {user.role !== "student" ? (
        <p class="mt-3 max-w-prose">You are signed in as {user.role}.</p>
      ) : request?.status === "pending" ? (
        <p class="mt-3 max-w-prose">Your request is pending. The admin will review it.</p>
      ) : (
        <>
          {request?.status === "rejected" && (
            <p class="mt-3 max-w-prose">
              Your last request was rejected.
              {!request.mayAsk && " You can ask again a day after the decision."}
            </p>
          )}
          {(!request || request.mayAsk === 1) && <RequestForm user={String(user.id)} />}
        </>
      )}
    </Layout>,
  );
});

const requireUserKeepTyped = guard(async (c) => {
  const form = new URLSearchParams(await c.req.text());
  return keepTyped(c, 401, form.get("user") ?? "", form.get("note") ?? "");
});
const limit = bodyLimit({ maxSize: MAX_BODY, onError: (c) => c.text("Too large", 413) });

professor.post("/request", limit, requireUserKeepTyped, async (c) => {
  const body = await c.req.parseBody();
  const note = String(body.note ?? "");
  // The page says whose it is: after another account signs in, an open form must not count as theirs.
  if (body.user !== String(c.get("user").id))
    return keepTyped(c, 403, String(body.user ?? ""), note);
  const result = await requestProfessorRole(c.env.DB, c.get("user"), note);
  if ("ok" in result) return c.redirect("/professor", 303);
  const status = { not_student: 403, pending: 409, cooldown: 429 }[result.error] as 403 | 409 | 429;
  return c.html(
    <MessagePage
      title="Nothing was sent"
      text={
        {
          not_student: "Only students can ask for the professor role.",
          pending: "You already have a pending request.",
          cooldown: "Your last request was rejected. You can ask again a day after the decision.",
        }[result.error]
      }
      user={c.get("user")}
      tab="role"
      link={{ href: "/professor", text: "Back to the professor role" }}
    />,
    status,
  );
});
