import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import type { Child } from "hono/jsx";
import { guard, requireUser, requireUserPage, signedOut } from "../auth/session";
import { decideReport, listOpenReports, REPORT_KINDS } from "../db/course-reports";
import { readTimeRows, resetTimes, saveTimes } from "../db/period-times";
import {
  countWaiting,
  listForReview,
  type ReviewAction,
  type ReviewPost,
  reviewPost,
} from "../db/posts";
import { listProfessors, setName } from "../db/professor-names";
import { decide, listPending } from "../db/professor-requests";
import type { Env } from "../env";
import { FLAG_REASONS, isPerson } from "../ratings/rules";
import type { Catalog } from "../timetable/catalog";
import { clock } from "../timetable/grid";
import { loadCatalog } from "../timetable/load";
import {
  checkTimes,
  OFFICIAL,
  parseClock,
  type TimeError,
  type TimeRow,
  timeRows,
  timesFrom,
} from "../timetable/schedule";
import { currentTerm, jstDate, TERM, termLabel } from "../timetable/terms";
import { Layout } from "../views/layout";
import { MessagePage } from "../views/message";
import { SignInAgain } from "../views/sign-in-again";

const adminOnly = createMiddleware<Env>(async (c, next) => {
  const user = c.get("user");
  if (user.role === "admin") return next();
  return c.html(
    <MessagePage
      title="Admins only"
      text="Your account cannot open this page."
      user={user}
      link={{ href: "/timetable", text: "Back to the timetable" }}
    />,
    403,
  );
});

export const admin = new Hono<Env>();

const BackHome = () => (
  <a href="/admin" class="btn btn-quiet mt-3">
    Admin tools
  </a>
);

const Tool = ({ href, name, waiting }: { href: string; name: string; waiting?: number }) => (
  <li>
    <a href={href} class="btn btn-quiet w-full justify-between gap-3">
      {name}
      {waiting !== undefined && <span class="font-normal text-ink-soft">{waiting} waiting</span>}
    </a>
  </li>
);

// Every admin page is linked from here; tests/admin-home.test.ts fails for one that is not.
admin.get("/", requireUserPage, adminOnly, async (c) => {
  const { requests, comments, reports } = await countWaiting(c.env.DB);
  return c.html(
    <Layout title="Admin tools" user={c.get("user")} tab="role">
      <h1 class="text-2xl font-bold tracking-tight">Admin tools</h1>
      <h2 class="mt-6 text-lg font-bold">To review</h2>
      <ul class="mt-3 grid gap-3 md:grid-cols-3">
        <Tool href="/admin/requests" name="Professor requests" waiting={requests} />
        <Tool href="/admin/moderation" name="Reported comments" waiting={comments} />
        <Tool href="/admin/course-reports" name="Course reports" waiting={reports} />
      </ul>
      <h2 class="mt-8 text-lg font-bold">Settings</h2>
      <ul class="mt-3 grid gap-3 md:grid-cols-3">
        <Tool href="/admin/professors" name="Professor names" />
        <Tool href="/admin/times" name="Period times" />
      </ul>
    </Layout>,
  );
});

admin.get("/requests", requireUserPage, adminOnly, async (c) => {
  const pending = await listPending(c.env.DB);
  return c.html(
    <Layout title="Professor requests" user={c.get("user")} tab="role">
      <h1 class="text-2xl font-bold tracking-tight">Professor requests</h1>
      <BackHome />
      {pending.length === 0 ? (
        <p class="mt-4 text-ink-soft">No pending requests.</p>
      ) : (
        <ul class="mt-4 grid gap-4 md:grid-cols-2">
          {pending.map((r) => (
            <li class="panel">
              <p class="font-medium">{r.email}</p>
              <p class="mt-1 break-words text-sm text-ink-soft">{r.note ?? "No note"}</p>
              <div class="mt-3 flex gap-3">
                <form method="post" action={`/admin/requests/${r.userId}/approve`}>
                  <button type="submit" class="btn btn-primary" aria-label={`Approve ${r.email}`}>
                    Approve
                  </button>
                </form>
                <form method="post" action={`/admin/requests/${r.userId}/reject`}>
                  <button type="submit" class="btn btn-quiet" aria-label={`Reject ${r.email}`}>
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
  if (done) return c.redirect("/admin/requests", 303);
  return c.html(
    <MessagePage
      title="Nothing was changed"
      text="This request was already decided or is gone."
      user={c.get("user")}
      tab="role"
      link={{ href: "/admin/requests", text: "Back to professor requests" }}
    />,
    404,
  );
});

const MAX_TIMES = 2048;
const MAX_RESET = 64;

type Period = { super: boolean; period: number };
const keyOf = (p: Period) => `${p.super ? "s" : "n"}${p.period}`;
const nameOf = (p: Period) => `${p.super ? "Super" : "Period"} ${p.period}`;
const TIME_FIELDS = timeRows(OFFICIAL).flatMap((r) => [`${keyOf(r)}_start`, `${keyOf(r)}_end`]);

const formOf = (rows: TimeRow[]) => {
  const input = (m: number) => clock(m).padStart(5, "0");
  return new URLSearchParams(
    rows.flatMap((r) => [
      [`${keyOf(r)}_start`, input(r.start)],
      [`${keyOf(r)}_end`, input(r.end)],
    ]),
  );
};

/** The posted form, or the refusal. It must hold each of `names` once and nothing else. */
async function readForm(c: Context<Env>, names: string[], max: number) {
  const raw = await c.req.text();
  if (raw.length > max) return c.text("Too large", 413);
  const form = new URLSearchParams(raw);
  const isForm = /^application\/x-www-form-urlencoded\b/i.test(c.req.header("content-type") ?? "");
  return isForm && [...form].length === names.length && names.every((n) => form.has(n))
    ? form
    : c.text("Bad request", 400);
}

const errorText = ({ period, reason }: TimeError) =>
  ({
    range: "Enter both times as HH:MM.",
    short: "The end must be at least 30 minutes after the start.",
    overlap: `The start must not be before period ${period - 1} ends.`,
    lunch: "Leave at least 40 minutes for lunch after period 3.",
  })[reason];

const TimeInput = ({
  label,
  name,
  form,
  describedby,
  invalid,
}: {
  label: string;
  name: string;
  form: URLSearchParams;
  describedby: string;
  invalid: boolean;
}) => (
  <label class="flex min-w-0 flex-1 flex-col gap-1 text-sm font-medium">
    {label}
    <input
      type="time"
      name={name}
      value={form.get(name) ?? ""}
      required
      aria-describedby={describedby}
      aria-invalid={invalid ? "true" : undefined}
      class="field font-normal"
    />
  </label>
);

const TimesPage = ({
  user,
  edited,
  form,
  errors = [],
  done,
}: {
  /** Absent when the session ended before the form was sent, and then so is `edited`. */
  user?: Env["Variables"]["user"];
  edited?: boolean;
  form: URLSearchParams;
  errors?: TimeError[];
  done?: string;
}) => (
  <Layout title="Period times" user={user} tab="role">
    <h1 class="text-2xl font-bold tracking-tight">Period times</h1>
    {done && (
      <p role="status" class="mt-4 rounded-2xl bg-sunken px-4 py-3 font-medium">
        {done}
      </p>
    )}
    {user ? (
      <p class="mt-2 text-ink-soft">
        {edited ? "Edited times are in use." : "The official times are in use."}
      </p>
    ) : (
      <SignInAgain />
    )}
    <BackHome />
    {errors.length > 0 && (
      <div role="alert" class="tt-error" tabindex={-1} autofocus>
        <h2 class="text-lg font-bold">Nothing was saved. Fix these times:</h2>
        <ul>
          {errors.map((e) => (
            <li>
              <a
                href={`#${keyOf(e)}`}
                class="inline-flex min-h-11 items-center underline underline-offset-4"
              >
                {nameOf(e)}: {errorText(e)}
              </a>
            </li>
          ))}
        </ul>
      </div>
    )}
    <form method="post" action="/admin/times" class="mt-4">
      <div class="grid gap-4 md:grid-cols-2">
        {timeRows(OFFICIAL).map((r) => {
          const key = keyOf(r);
          const mine = errors.filter((e) => keyOf(e) === key);
          const field = {
            form,
            describedby: `${key}_hint${mine.length ? ` ${key}_error` : ""}`,
            invalid: mine.length > 0,
          };
          return (
            <fieldset id={key} class="panel min-w-0 scroll-mt-20">
              <legend class="px-2 font-semibold">{nameOf(r)}</legend>
              <div class="flex gap-3">
                <TimeInput label="Start" name={`${key}_start`} {...field} />
                <TimeInput label="End" name={`${key}_end`} {...field} />
              </div>
              <p id={`${key}_hint`} class="mt-2 text-sm text-ink-soft">
                Official: {clock(r.start)} to {clock(r.end)}
              </p>
              {mine.length > 0 && (
                <p id={`${key}_error`} class="mt-1 text-sm font-medium text-danger">
                  {mine.map(errorText).join(" ")}
                </p>
              )}
            </fieldset>
          );
        })}
      </div>
      <p id="save_note" class="mt-4 max-w-prose text-ink-soft">
        Saved plans may start to clash when the times change.
      </p>
      <button type="submit" class="btn btn-primary mt-2" aria-describedby="save_note">
        Save times
      </button>
    </form>
    <form method="post" action="/admin/times/reset" class="panel mt-8 max-w-xl">
      <h2 class="text-lg font-bold">Reset</h2>
      <label class="flex min-h-11 items-center gap-3">
        <input
          type="checkbox"
          name="confirm"
          value="yes"
          required
          class="size-5 flex-none accent-ink"
        />
        I want the official times back
      </label>
      <button type="submit" class="btn btn-quiet mt-2">
        Reset times
      </button>
    </form>
  </Layout>
);

const DONE = new Map([
  ["saved", "Times saved."],
  ["reset", "The official times are back."],
]);

admin.get("/times", requireUserPage, adminOnly, async (c) => {
  const rows = await readTimeRows(c.env.DB);
  return c.html(
    <TimesPage
      user={c.get("user")}
      edited={rows.length > 0}
      form={formOf(timeRows(timesFrom(rows)))}
      done={DONE.get(c.req.query("done") ?? "")}
    />,
  );
});

const requireUserKeepTyped = guard(async (c) => {
  const form = await readForm(c, TIME_FIELDS, MAX_TIMES);
  return form instanceof Response ? signedOut(c) : c.html(<TimesPage form={form} />, 401);
});
const timesLimit = bodyLimit({ maxSize: MAX_TIMES, onError: (c) => c.text("Too large", 413) });

admin.post("/times", timesLimit, requireUserKeepTyped, adminOnly, async (c) => {
  const form = await readForm(c, TIME_FIELDS, MAX_TIMES);
  if (form instanceof Response) return form;
  // A text that is not a time becomes NaN, which `checkTimes` reports as out of range.
  const minutes = (name: string) => parseClock(form.get(name) ?? "") ?? Number.NaN;
  const times = timesFrom(
    timeRows(OFFICIAL).map((r) => ({
      ...r,
      start: minutes(`${keyOf(r)}_start`),
      end: minutes(`${keyOf(r)}_end`),
    })),
  );
  const errors = checkTimes(times);
  if (errors.length > 0) {
    const edited = (await readTimeRows(c.env.DB)).length > 0;
    return c.html(
      <TimesPage user={c.get("user")} edited={edited} form={form} errors={errors} />,
      422,
    );
  }
  await saveTimes(c.env.DB, times);
  return c.redirect("/admin/times?done=saved", 303);
});

admin.post("/times/reset", requireUser, adminOnly, async (c) => {
  const form = await readForm(c, ["confirm"], MAX_RESET);
  if (form instanceof Response) return form;
  if (form.get("confirm") !== "yes") return c.text("Bad request", 400);
  await resetTimes(c.env.DB);
  return c.redirect("/admin/times?done=reset", 303);
});

const MAX_NAME = 2048; // a name of 100 characters, each at most 9 bytes once encoded

/** Every person the term lists as an instructor, sorted. */
const peopleOf = ({ courses }: Catalog) =>
  [...new Set(courses.flatMap((course) => course.instructors))].filter(isPerson).sort();

admin.get("/professors", requireUserPage, adminOnly, async (c) => {
  const term = currentTerm(jstDate(Date.now()));
  const [professors, loaded] = await Promise.all([
    listProfessors(c.env.DB),
    loadCatalog(c.env.ASSETS, c.req.url, term),
  ]);
  return c.html(
    <Layout title="Professor names" user={c.get("user")} tab="role">
      <h1 class="text-2xl font-bold tracking-tight">Professor names</h1>
      <p class="mt-2 max-w-prose text-ink-soft">
        Check who a professor is before you link a name. A professor with a name can choose to show
        it on a reply.
      </p>
      <BackHome />
      {professors.length === 0 ? (
        <p class="mt-4 text-ink-soft">No professors yet.</p>
      ) : (
        <ul class="mt-4 grid gap-4 md:grid-cols-2">
          {professors.map(({ id, email, name }) => (
            <li class="panel min-w-0">
              <p class="font-medium wrap-anywhere">{email}</p>
              {name ? (
                <>
                  <p class="mt-1 text-ink-soft wrap-anywhere">Name: {name}</p>
                  <details>
                    <summary class="w-fit py-3 font-medium">Remove the name</summary>
                    <form method="post" action={`/admin/professors/${id}/name`}>
                      <input type="hidden" name="name" value="" />
                      <input type="hidden" name="term" value={term} />
                      <p class="text-ink-soft">
                        The replies that show this name lose it. This cannot be undone.
                      </p>
                      <button
                        type="submit"
                        class="btn btn-quiet mt-2"
                        aria-label={`Remove the name now from ${email}`}
                      >
                        Remove the name now
                      </button>
                    </form>
                  </details>
                </>
              ) : (
                <form
                  method="post"
                  action={`/admin/professors/${id}/name`}
                  aria-label={`Name of ${email}`}
                  class="mt-3 grid gap-3"
                >
                  <label class="font-medium">
                    Name in the course list
                    <input
                      name="name"
                      required
                      maxlength={100}
                      list="names"
                      autocomplete="off"
                      class="field mt-1 font-normal"
                    />
                  </label>
                  <label class="font-medium">
                    Term that lists the name
                    <input
                      name="term"
                      value={term}
                      required
                      pattern={TERM.source}
                      title="For example 2026A"
                      class="field mt-1 font-normal"
                    />
                  </label>
                  <button
                    type="submit"
                    class="btn btn-primary"
                    aria-label={`Link the name to ${email}`}
                  >
                    Link the name
                  </button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
      <datalist id="names">
        {loaded.ok && peopleOf(loaded.catalog).map((name) => <option value={name} />)}
      </datalist>
    </Layout>,
  );
});

admin.post("/professors/:id{[0-9]+}/name", requireUser, adminOnly, async (c) => {
  const refuse = (status: 400 | 404 | 409 | 503, text: string) =>
    c.html(
      <MessagePage
        title="Nothing was changed"
        text={text}
        user={c.get("user")}
        tab="role"
        link={{ href: "/admin/professors", text: "Back to professor names" }}
      />,
      status,
    );
  const form = await readForm(c, ["name", "term"], MAX_NAME);
  if (form instanceof Response) return form;
  const name = form.get("name") ?? "";
  const term = form.get("term") ?? "";
  if (!TERM.test(term)) return refuse(400, "Write the term like 2026A.");
  if (name) {
    const loaded = await loadCatalog(c.env.ASSETS, c.req.url, term);
    if (!loaded.ok && loaded.reason === "catalog_unavailable") {
      return refuse(503, "The course list cannot be read. Try again later.");
    }
    if (!loaded.ok || !peopleOf(loaded.catalog).includes(name)) {
      return refuse(400, `The course list of ${term} has no instructor with exactly this name.`);
    }
  }
  const result = await setName(c.env.DB, Number(c.req.param("id")), name);
  if (result === "taken") return refuse(409, "This name is linked to another professor.");
  if (result === "missing") return refuse(404, "This account is not a professor.");
  return c.redirect("/admin/professors", 303);
});

const reasonsText = (reasons: string) =>
  Object.entries(FLAG_REASONS)
    .filter(([key]) => reasons.split(",").includes(key))
    .map(([, text]) => text)
    .join(", ");

const ReviewButton = ({
  post,
  action,
  children,
}: {
  post: ReviewPost;
  action: ReviewAction;
  children: string;
}) => (
  <form method="post" action={`/admin/posts/${post.id}/${action}`}>
    <button
      type="submit"
      class={`btn ${action === "hide" ? "btn-primary" : "btn-quiet"}`}
      aria-label={`${children}: ${post.kind} by ${post.email}`}
    >
      {children}
    </button>
  </form>
);

const ReviewList = ({
  title,
  posts,
  children,
}: {
  title: string;
  posts: ReviewPost[];
  /** The buttons of a post. */
  children: (post: ReviewPost) => Child;
}) => (
  <>
    <h2 class="mt-8 text-lg font-bold">{title}</h2>
    <ul class="mt-3 grid gap-4 md:grid-cols-2">
      {posts.map((post) => (
        <li class="panel min-w-0">
          <p class="font-medium wrap-anywhere">{post.email}</p>
          <p class="mt-1 text-sm text-ink-soft wrap-anywhere">
            {post.kind === "comment" ? "Comment" : "Reply"} on {post.code}, {post.name}
          </p>
          <p class="mt-3 whitespace-pre-wrap wrap-anywhere">{post.body}</p>
          <p class="mt-3 text-sm text-ink-soft">
            {post.reports} {post.reports === 1 ? "report" : "reports"}
            {post.reasons && `: ${reasonsText(post.reasons)}`}
          </p>
          <div class="mt-3 flex flex-wrap gap-3">{children(post)}</div>
        </li>
      ))}
    </ul>
  </>
);

admin.get("/moderation", requireUserPage, adminOnly, async (c) => {
  const { reported, hidden } = await listForReview(c.env.DB);
  return c.html(
    <Layout title="Reported comments" user={c.get("user")} tab="role">
      <h1 class="text-2xl font-bold tracking-tight">Reported comments</h1>
      <p class="mt-2 max-w-prose text-ink-soft">
        Hiding takes the text off every page. Dismissing keeps it, and the same people cannot report
        it again.
      </p>
      <BackHome />
      {reported.length + hidden.length === 0 && <p class="panel mt-4">Nothing to review</p>}
      {reported.length > 0 && (
        <ReviewList title="Reported" posts={reported}>
          {(post) => (
            <>
              <ReviewButton post={post} action="hide">
                Hide
              </ReviewButton>
              <ReviewButton post={post} action="dismiss">
                Dismiss
              </ReviewButton>
            </>
          )}
        </ReviewList>
      )}
      {hidden.length > 0 && (
        <ReviewList title="Hidden" posts={hidden}>
          {(post) => (
            <ReviewButton post={post} action="unhide">
              Show again
            </ReviewButton>
          )}
        </ReviewList>
      )}
    </Layout>,
  );
});

admin.post(
  "/posts/:id{[0-9]{1,16}}/:action{hide|unhide|dismiss}",
  requireUser,
  adminOnly,
  async (c) => {
    const action = c.req.param("action") as ReviewAction;
    if (await reviewPost(c.env.DB, Number(c.req.param("id")), action)) {
      return c.redirect("/admin/moderation", 303);
    }
    return c.html(
      <MessagePage
        title="Nothing was changed"
        text="This comment or reply is gone."
        user={c.get("user")}
        tab="role"
        link={{ href: "/admin/moderation", text: "Back to reported comments" }}
      />,
      404,
    );
  },
);

const DECIDED = new Map([
  [
    "accepted",
    "Accepted. The course list is not changed yet: run the catalog update job with dry run off.",
  ],
  ["rejected", "Rejected."],
]);

admin.get("/course-reports", requireUserPage, adminOnly, async (c) => {
  const open = await listOpenReports(c.env.DB);
  const done = DECIDED.get(c.req.query("done") ?? "");
  return c.html(
    <Layout title="Course reports" user={c.get("user")} tab="role">
      <h1 class="text-2xl font-bold tracking-tight">Course reports</h1>
      <p class="mt-2 max-w-prose text-ink-soft">
        Accepting only records your decision. The course list changes when the catalog update job
        reads ICUMap again, so run it by hand after you accept.
      </p>
      {done && (
        <p role="status" class="mt-4 rounded-2xl bg-sunken px-4 py-3 font-medium">
          {done}
        </p>
      )}
      <BackHome />
      {open.length === 0 ? (
        <p class="panel mt-4">Nothing to review</p>
      ) : (
        <ul class="mt-4 grid gap-4 md:grid-cols-2">
          {open.map((r) => {
            const about = `report of ${r.code}, ${termLabel(r.term)}`;
            return (
              <li class="panel min-w-0">
                <p class="font-medium wrap-anywhere">
                  {r.code}, {termLabel(r.term)} ({r.term}), no. {r.courseId}
                </p>
                <p class="mt-1 text-sm text-ink-soft">{REPORT_KINDS[r.kind]}</p>
                <p class="mt-3 whitespace-pre-wrap wrap-anywhere">{r.detail}</p>
                <div class="mt-3 flex flex-wrap gap-3">
                  <form method="post" action={`/admin/course-reports/${r.id}/accept`}>
                    <button type="submit" class="btn btn-primary" aria-label={`Accept ${about}`}>
                      Accept
                    </button>
                  </form>
                  <form method="post" action={`/admin/course-reports/${r.id}/reject`}>
                    <button type="submit" class="btn btn-quiet" aria-label={`Reject ${about}`}>
                      Reject
                    </button>
                  </form>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Layout>,
  );
});

admin.post(
  "/course-reports/:id{[0-9]{1,16}}/:decision{accept|reject}",
  requireUser,
  adminOnly,
  async (c) => {
    const decision = c.req.param("decision") === "accept" ? "accepted" : "rejected";
    if (await decideReport(c.env.DB, Number(c.req.param("id")), decision)) {
      return c.redirect(`/admin/course-reports?done=${decision}`, 303);
    }
    return c.html(
      <MessagePage
        title="Nothing was changed"
        text="This report was already decided or is gone."
        user={c.get("user")}
        tab="role"
        link={{ href: "/admin/course-reports", text: "Back to course reports" }}
      />,
      404,
    );
  },
);
