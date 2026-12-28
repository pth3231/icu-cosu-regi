import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { guard, requireUser, requireUserPage } from "../auth/session";
import { readTimeRows, resetTimes, saveTimes } from "../db/period-times";
import { decide, listPending } from "../db/professor-requests";
import type { Env } from "../env";
import { clock } from "../timetable/grid";
import {
  checkTimes,
  OFFICIAL,
  parseClock,
  type TimeError,
  type TimeRow,
  timeRows,
  timesFrom,
} from "../timetable/schedule";
import { Layout } from "../views/layout";
import { SignInAgain } from "../views/sign-in-again";

const adminOnly = createMiddleware<Env>(async (c, next) => {
  const user = c.get("user");
  if (user.role === "admin") return next();
  return c.html(
    <Layout title="Admins only" user={user}>
      <h1 class="text-2xl font-bold tracking-tight">Admins only</h1>
      <p class="mt-2 text-ink-soft">Your account cannot open this page.</p>
      <a href="/timetable" class="btn btn-primary mt-6">
        Back to the timetable
      </a>
    </Layout>,
    403,
  );
});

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
      <a href="/admin/times" class="btn btn-quiet mt-6">
        Period times
      </a>
    </Layout>,
  );
});

admin.post("/requests/:id/:decision{approve|reject}", requireUser, adminOnly, async (c) => {
  const decision = c.req.param("decision") === "approve" ? "approved" : "rejected";
  const done = await decide(c.env.DB, Number(c.req.param("id")), decision);
  return done ? c.redirect("/admin/requests", 303) : c.text("No pending request", 404);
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
    <a href="/admin/requests" class="btn btn-quiet mt-3">
      Professor requests
    </a>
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
  return form instanceof Response
    ? c.text("Sign in required", 401)
    : c.html(<TimesPage form={form} />, 401);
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
