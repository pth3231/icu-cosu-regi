import type { Context } from "hono";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { guard, requireUserPage } from "../auth/session";
import { listPlans, type SavedPlan } from "../db/plans";
import { byCode, deleteTerm, listRecords, saveTerm, type TermRecord } from "../db/records";
import type { Env } from "../env";
import {
  checkRows,
  MAX_ROWS,
  MAX_TERMS,
  type Post,
  parsePost,
  type Row,
  type RowError,
  rowsFromPlan,
  summarize,
  termsToRecord,
} from "../records/rules";
import { loadCatalog } from "../timetable/load";
import { formatCredits } from "../timetable/plan";
import { displayName } from "../timetable/store";
import { currentTerm, jstDate, termLabel, termOrder } from "../timetable/terms";
import { Layout } from "../views/layout";
import { SignInAgain } from "../views/sign-in-again";

const MAX_BODY = 64 * 1024;
const BLANK_ROWS = 5;
const TERM = /^(20\d\d|2100)[SAW]$/;
const FORM = /^application\/x-www-form-urlencoded\b/i;

const thisTerm = () => currentTerm(jstDate(Date.now()));
const hasStarted = (term: string) => termOrder(term) <= termOrder(thisTerm());
const canRecord = (term: string) => term === "other" || (TERM.test(term) && hasStarted(term));
const label = (term: string) => (term === "other" ? "Transfer and other credits" : termLabel(term));
const creditText = (n: number) => `${formatCredits(n)} ${n === 1 ? "credit" : "credits"}`;

export const records = new Hono<Env>();

/** A short page for a request that cannot be answered. */
const refuse = (c: Context<Env>, status: ContentfulStatusCode, title: string, text: string) =>
  c.html(
    <Layout title={title} user={c.get("user") ?? c.get("session")} tab="records">
      <h1 class="text-2xl font-bold tracking-tight">{title}</h1>
      <p class="mt-2 text-ink-soft">{text}</p>
      <a href="/records" class="btn btn-primary mt-5">
        Back to records
      </a>
    </Layout>,
    status,
  );

const RecordedTerm = ({ term, entries }: TermRecord) => (
  <section class="panel">
    <div class="flex items-center justify-between gap-4">
      <div>
        <h3 class="font-semibold">{label(term)}</h3>
        <p class="text-sm text-ink-soft">{creditText(summarize(entries).earned)} passed</p>
      </div>
      <a href={`/records/${term}`} class="btn btn-quiet">
        Edit <span class="sr-only">{label(term)}</span>
      </a>
    </div>
    <table class="record-table">
      <thead>
        <tr>
          <th scope="col">Code</th>
          <th scope="col">Title</th>
          <th scope="col">Credits</th>
          <th scope="col">Result</th>
        </tr>
      </thead>
      <tbody>
        {entries.map((e) => (
          <tr>
            <td class="font-semibold">{e.code}</td>
            <td>{e.title}</td>
            <td>
              {formatCredits(e.credits)}
              <span class="md:hidden"> credits</span>
              {!e.creditsCounted && ", not counted"}
            </td>
            <td>{e.result === "passed" ? "Passed" : "Not passed"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </section>
);

/** One term with a plan and no record: a button for each plan, in the order of the plan bar. */
const TermToRecord = ({ term, plans }: { term: string; plans: SavedPlan[] }) => (
  <section class="mt-4">
    <h3 class="font-semibold">
      {label(term)}{" "}
      {term === thisTerm() && (
        <span class="ml-2 rounded-full bg-sunken px-2 py-0.5 text-sm font-medium">
          Current term
        </span>
      )}
    </h3>
    <div class="mt-2 flex flex-wrap gap-2">
      {plans
        .filter((p) => p.term === term)
        .sort((a, b) => (a.position ?? a.slot) - (b.position ?? b.slot))
        .map((p) => (
          <a href={`/records/${term}?from=${p.slot}`} class="btn btn-quiet wrap-anywhere">
            From {displayName(p.slot, p.name)} <span class="sr-only">{label(term)}</span>
          </a>
        ))}
    </div>
  </section>
);

records.get("/", requireUserPage, async (c) => {
  const user = c.get("user");
  const [recorded, saves] = await Promise.all([
    listRecords(c.env.DB, user.id),
    listPlans(c.env.DB, user.id),
  ]);
  const plans = saves.filter((p) => p.courseIds.length > 0);
  const waiting = termsToRecord(
    plans.map((p) => p.term),
    recorded.map((t) => t.term),
    jstDate(Date.now()),
  );
  const total = summarize(recorded.flatMap((t) => t.entries));
  const saved = c.req.query("saved") ?? "";
  // Newest first, with `other` still last.
  const shown = [
    ...recorded.filter((t) => t.term !== "other").reverse(),
    ...recorded.filter((t) => t.term === "other"),
  ];
  return c.html(
    <Layout title="Records" user={user} tab="records">
      <h1 class="text-2xl font-bold tracking-tight">Records</h1>
      <p class="mt-1 text-ink-soft">The courses you have taken. Only you can see them.</p>
      {canRecord(saved) && (
        <p role="status" class="mt-4 rounded-2xl bg-sunken px-4 py-3 font-medium">
          {label(saved)} {recorded.some((t) => t.term === saved) ? "saved." : "deleted."}
        </p>
      )}
      <div class="mt-6 grid items-start gap-6 lg:grid-cols-[1.6fr_1fr]">
        <div class="flex min-w-0 flex-col gap-4">
          {recorded.length === 0 && waiting.length === 0 && (
            <section class="panel">
              <h2 class="text-lg font-semibold">No records yet</h2>
              <p class="mt-1 text-ink-soft">Add a term to start your credit total.</p>
            </section>
          )}
          {recorded.length > 0 && (
            <section>
              <p class="text-2xl font-bold">{creditText(total.earned)} passed</p>
              {total.notCounted > 0 && (
                <p class="text-ink-soft">
                  {formatCredits(total.notCounted)} more marked not counted
                </p>
              )}
              {total.repeated.length > 0 && (
                <p class="text-ink-soft">Passed more than once: {total.repeated.join(", ")}</p>
              )}
            </section>
          )}
          {waiting.length > 0 && (
            <section class="panel">
              <h2 class="text-lg font-semibold">To record</h2>
              <p class="mt-1 text-ink-soft">Only plans saved to your account appear here.</p>
              {waiting.map((term) => (
                <TermToRecord term={term} plans={plans} />
              ))}
            </section>
          )}
          {recorded.length > 0 && <h2 class="text-lg font-semibold">Recorded</h2>}
          {shown.map((t) => (
            <RecordedTerm {...t} />
          ))}
        </div>
        <div class="flex flex-col gap-3">
          <form action="/records/open" class="panel flex flex-col gap-4">
            <h2 class="text-lg font-semibold">Add a term</h2>
            <label class="font-medium">
              Academic year
              <input
                name="year"
                type="number"
                min="2000"
                max={thisTerm().slice(0, 4)}
                value={thisTerm().slice(0, 4)}
                required
                aria-describedby="year-hint"
                class="field mt-1 font-normal"
              />
            </label>
            <p id="year-hint" class="-mt-3 text-sm text-ink-soft">
              The year it starts in April. January to March belong to the year before.
            </p>
            <label class="font-medium">
              Season
              <select name="season" class="field mt-1 font-normal">
                <option value="S">Spring</option>
                <option value="A">Autumn</option>
                <option value="W">Winter</option>
              </select>
            </label>
            <button type="submit" class="btn btn-primary">
              Open
            </button>
          </form>
          <a href="/records/other" class="btn btn-quiet">
            Add transfer or other credits
          </a>
          <a href="/timetable" class="btn btn-quiet">
            Plan the next term
          </a>
        </div>
      </div>
    </Layout>,
  );
});

records.get("/open", requireUserPage, (c) => {
  const term = `${c.req.query("year") ?? ""}${c.req.query("season") ?? ""}`;
  if (!TERM.test(term)) {
    return refuse(c, 400, "Unknown term", "Choose a year from 2000 to 2100 and a season.");
  }
  if (!hasStarted(term)) {
    return refuse(c, 422, "This term has not finished", "Record it when its classes end.");
  }
  return c.redirect(`/records/${term}`, 303);
});

const problem = ({ field, reason }: RowError) => {
  if (reason === "required") return `Enter the ${field}.`;
  if (reason === "duplicate") return "This code is already used in this term.";
  if (field === "credits") return "Use a number from 0 to 30, such as 3, 1.5 or 1/3.";
  if (reason === "too_long") return `Use at most ${field === "code" ? 16 : 200} characters.`;
  return `The ${field} has a character that cannot be saved. Type it again.`;
};

const TextField = ({
  name,
  row,
  value,
  errors,
}: {
  name: RowError["field"];
  row: number;
  value: string;
  errors: RowError[];
}) => {
  const id = `${name}-${row}`;
  const error = errors.find((e) => e.row === row && e.field === name);
  return (
    <div class={name === "credits" ? "" : "record-wide"}>
      <label for={id} class="font-medium capitalize md:sr-only">
        {name}
      </label>
      <input
        id={id}
        name={`${name}.${row}`}
        value={value}
        class="field"
        aria-invalid={error && "true"}
        aria-describedby={error && `${id}-error`}
      />
      {error && (
        <p id={`${id}-error`} class="mt-1 text-sm font-medium text-danger">
          {problem(error)}
        </p>
      )}
    </div>
  );
};

const CheckField = ({ name, text, checked }: { name: string; text: string; checked: boolean }) => (
  <label class="record-check">
    <input type="checkbox" name={name} checked={checked} class="size-5 accent-ink" />
    <span class="md:sr-only">{text}</span>
  </label>
);

const blankRow: Row = {
  code: "",
  title: "",
  credits: "",
  counted: true,
  result: "passed",
  remove: false,
};

type Filled = { rows: Row[]; note?: string };

/** Form rows from one of the account's saved plans, and what the student must type by hand. */
async function fillFromPlan(c: Context<Env>, term: string, slot: number): Promise<Filled> {
  const plans = await listPlans(c.env.DB, c.get("user").id);
  const plan = plans.find((p) => p.term === term && p.slot === slot);
  if (!plan?.courseIds.length) {
    return { rows: [], note: "This plan is empty or no longer saved. Type the courses by hand." };
  }
  const loaded = await loadCatalog(c.env.ASSETS, c.req.url, term);
  if (!loaded.ok) {
    const note = "The course list of this term cannot be read. Type the courses by hand.";
    return { rows: [], note };
  }
  const { rows, missing } = rowsFromPlan(plan.courseIds, loaded.catalog.courses);
  if (missing.length === 0) return { rows };
  const gone = `registration number ${missing.join(", ")}`;
  return { rows, note: `No longer in the course list: ${gone}. Type what is missing by hand.` };
}

const termForm = (
  c: Context<Env>,
  term: string,
  stored: TermRecord | undefined,
  /** What was typed, when the save was refused, and why. */
  refused?: {
    status: 401 | 403 | 409 | 422;
    rows: Row[];
    errors?: RowError[];
    message?: string;
    /** The account the page was made for, when nobody or somebody else is signed in now. */
    owner?: string;
  },
  filled: Filled = { rows: [] },
) => {
  const rows: Row[] = refused?.rows ?? [
    ...(stored?.entries ?? []).map((e) => ({
      ...blankRow,
      code: e.code,
      title: e.title,
      credits: formatCredits(e.credits),
      counted: e.creditsCounted,
      result: e.result,
    })),
    ...filled.rows,
    ...Array<Row>(BLANK_ROWS).fill(blankRow),
  ];
  const errors = refused?.errors ?? [];
  return c.html(
    <Layout title={label(term)} user={c.get("user")} tab="records">
      <a href="/records" class="inline-flex min-h-11 items-center underline underline-offset-4">
        All records
      </a>
      <h1 class="text-2xl font-bold tracking-tight">{label(term)}</h1>
      {refused?.owner !== undefined && <SignInAgain otherAccount={refused.status === 403} />}
      {refused && refused.owner === undefined && (
        <div role="alert" class="tt-error">
          <p>{refused.message ?? "Nothing was saved. Correct these fields:"}</p>
          {errors.length > 0 && (
            <ul>
              {errors.map((e) => (
                <li>
                  <a
                    href={`#${e.field}-${e.row}`}
                    class="inline-flex min-h-11 items-center underline underline-offset-4"
                  >
                    Course {e.row + 1}, {e.field}: {problem(e)}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {filled.note && <p class="mt-4 rounded-2xl bg-sunken px-4 py-3 font-medium">{filled.note}</p>}
      <div class="mt-3 max-w-prose text-ink-soft">
        <p>No course code? Type a short label, such as TRANSFER-1.</p>
        {rows.some((r) => !r.counted) && (
          <p>This course runs over several terms. Tick Counts in total only in its last term.</p>
        )}
        {rows.length < MAX_ROWS && <p>Need more rows? Save, then edit the term again.</p>}
      </div>
      {/* No autocomplete: on Back the browser would put old fields into the rows and `base` of today. */}
      <form method="post" action={`/records/${term}`} autocomplete="off" class="panel mt-4">
        <input type="hidden" name="user" value={refused?.owner ?? String(c.get("user").id)} />
        <input type="hidden" name="base" value={stored?.updatedAt ?? ""} />
        <div class="record-head" aria-hidden="true">
          <span>Code</span>
          <span>Title</span>
          <span>Credits</span>
          <span>Counts in total</span>
          <span>Result</span>
          <span>Remove</span>
        </div>
        {rows.slice(0, MAX_ROWS).map((r, i) => (
          <fieldset class="record-row">
            <legend class="font-semibold md:sr-only">Course {i + 1}</legend>
            <TextField name="code" row={i} value={r.code} errors={errors} />
            <TextField name="title" row={i} value={r.title} errors={errors} />
            <TextField name="credits" row={i} value={r.credits} errors={errors} />
            <CheckField name={`counted.${i}`} text="Counts in total" checked={r.counted} />
            <div>
              <label for={`result-${i}`} class="font-medium md:sr-only">
                Result
              </label>
              <select id={`result-${i}`} name={`result.${i}`} class="field">
                <option value="passed" selected={r.result === "passed"}>
                  Passed
                </option>
                <option value="not_passed" selected={r.result === "not_passed"}>
                  Not passed
                </option>
              </select>
            </div>
            <CheckField name={`remove.${i}`} text="Remove" checked={r.remove} />
          </fieldset>
        ))}
        <button type="submit" name="intent" value="save" class="btn btn-primary mt-5">
          Save
        </button>
        {stored && (
          <details class="mt-4">
            <summary class="w-fit py-3 font-medium">Delete this term</summary>
            <p class="text-ink-soft">All its courses are deleted. This cannot be undone.</p>
            <button type="submit" name="intent" value="delete" class="btn btn-quiet mt-2">
              Delete {label(term)}
            </button>
          </details>
        )}
      </form>
    </Layout>,
    refused?.status ?? 200,
  );
};

records.get("/:term", requireUserPage, async (c) => {
  const term = c.req.param("term");
  if (!canRecord(term)) return c.notFound();
  const from = c.req.query("from");
  if (from !== undefined && !/^[1-3]$/.test(from)) {
    return refuse(c, 400, "Unknown plan", "Choose a plan from the records page.");
  }
  const recorded = await listRecords(c.env.DB, c.get("user").id);
  const stored = recorded.find((t) => t.term === term);
  // A recorded term keeps its own rows, whatever the address says.
  const filled = from && !stored ? await fillFromPlan(c, term, Number(from)) : undefined;
  return termForm(c, term, stored, undefined, filled);
});

const readPost = async (c: Context<Env>) =>
  FORM.test(c.req.header("content-type") ?? "") ? parsePost(await c.req.parseBody()) : null;

/** The form again as it was posted, to be sent once its account is signed in. */
const keepTyped = (c: Context<Env>, term: string, status: 401 | 403, post: Post) => {
  const stored = post.base ? { term, updatedAt: post.base, entries: [] } : undefined;
  return termForm(c, term, stored, { status, rows: post.rows, owner: post.user });
};

const requireUserKeepTyped = guard(async (c) => {
  const term = c.req.param("term") ?? "";
  if (!canRecord(term)) return c.notFound();
  const post = await readPost(c);
  if (!post) return refuse(c, 401, "Nothing was saved", "Sign in, open the term again and retry.");
  return keepTyped(c, term, 401, post);
});

records.post(
  "/:term",
  bodyLimit({
    maxSize: MAX_BODY,
    onError: (c) => refuse(c, 413, "Too much text", "Nothing was saved. Shorten the titles."),
  }),
  requireUserKeepTyped,
  async (c) => {
    const user = c.get("user");
    const term = c.req.param("term");
    if (!canRecord(term)) return c.notFound();
    const post = await readPost(c);
    if (!post) return refuse(c, 400, "Nothing was saved", "Open the term again and retry.");
    // The page says whose it is: after another account signs in, an open page must not write to it.
    if (post.user !== String(user.id)) return keepTyped(c, term, 403, post);

    const find = async () => (await listRecords(c.env.DB, user.id)).find((t) => t.term === term);
    const changed = (now: TermRecord | undefined) => {
      const message = "Changed in another tab or device. Saving again replaces it.";
      return termForm(c, term, now, { status: 409, rows: post.rows, message });
    };
    const stored = await find();
    if (post.base !== (stored?.updatedAt ?? "")) return changed(stored);

    const checked =
      post.intent === "save" ? checkRows(post.rows) : { ok: true as const, entries: [] };
    if (!checked.ok) {
      return termForm(c, term, stored, { status: 422, rows: post.rows, errors: checked.errors });
    }
    if (post.intent === "save" && !stored && checked.entries.length === 0) {
      const message = "Nothing was saved. Enter at least one course.";
      return termForm(c, term, stored, { status: 422, rows: post.rows, message });
    }
    const entries = byCode(checked.entries);
    const unchanged = stored && JSON.stringify(entries) === JSON.stringify(stored.entries);
    const done =
      entries.length === 0
        ? !stored || (await deleteTerm(c.env.DB, user.id, term, post.base))
        : unchanged || (await saveTerm(c.env.DB, user.id, term, entries, post.base));
    if (!done) {
      const now = await find();
      if (post.base || now) return changed(now);
      const message = `Nothing was saved. You can record up to ${MAX_TERMS} terms.`;
      return termForm(c, term, now, { status: 422, rows: post.rows, message });
    }
    return c.redirect(`/records?saved=${term}`, 303);
  },
);
