import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Child } from "hono/jsx";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { guard, requireUserPage } from "../auth/session";
import { addReport, hasOpenReport, REPORT_KINDS, type ReportKind } from "../db/course-reports";
import type { User } from "../db/users";
import type { Env } from "../env";
import { cleanBody } from "../ratings/rules";
import type { Course } from "../timetable/catalog";
import { loadCatalog } from "../timetable/load";
import { TERM, termLabel } from "../timetable/terms";
import { Layout } from "../views/layout";
import { MessagePage } from "../views/message";
import { SignInAgain } from "../views/sign-in-again";
import { formFields } from "./ratings";

const MAX_BODY = 16 * 1024;
const MAX_DETAIL = 500;
const BACK = { href: "/timetable", text: "Back to the timetable" };
const FIELDS = ["term", "id", "kind", "detail"];

export const reports = new Hono<Env>();

const refuse = (c: Context<Env>, status: ContentfulStatusCode, title: string, text: string) =>
  c.html(<MessagePage title={title} text={text} user={c.get("user")} link={BACK} />, status);

const badRequest = (c: Context<Env>) =>
  refuse(c, 400, "That did not work", "Open the page again and retry.");

type Target = { term: string; id: string };
const parseTarget = ({ term, id }: Record<string, unknown>): Target | null =>
  typeof term === "string" && TERM.test(term) && typeof id === "string" && /^.{1,32}$/.test(id)
    ? { term, id }
    : null;

const formUrl = (target: Target) => `/reports/new?${new URLSearchParams(target)}`;

/** The course of the catalog, else the refusal. */
async function findCourse(c: Context<Env>, { term, id }: Target): Promise<Course | Response> {
  const loaded = await loadCatalog(c.env.ASSETS, c.req.url, term);
  if (!loaded.ok && loaded.reason === "catalog_unavailable") {
    return refuse(c, 503, "Not available", "The course list cannot be read. Try again later.");
  }
  const course = loaded.ok && loaded.catalog.courses.find((each) => each.id === id);
  return course || refuse(c, 404, "Not found", "This course is not in the course list.");
}

type Typed = Target & { kind: string; detail: string };
const ReportForm = ({ term, id, kind, detail }: Typed) => (
  <form method="post" action="/reports" class="grid gap-4">
    <input type="hidden" name="term" value={term} />
    <input type="hidden" name="id" value={id} />
    <label class="font-medium">
      What is wrong or has changed
      <select name="kind" required class="field mt-1 font-normal">
        <option value="">Choose one</option>
        {Object.entries(REPORT_KINDS).map(([value, text]) => (
          <option value={value} selected={value === kind}>
            {text}
          </option>
        ))}
      </select>
    </label>
    <p id="report-note" class="text-sm text-ink-soft">
      Only the admin can read your report, and the admin page does not show who sent it. Do not
      include details about yourself.
    </p>
    <label class="font-medium">
      Details
      <textarea
        name="detail"
        required
        maxlength={MAX_DETAIL}
        rows={4}
        aria-describedby="report-note"
        class="field mt-1 font-normal"
      >
        {detail}
      </textarea>
    </label>
    <button type="submit" class="btn btn-primary">
      Send report
    </button>
  </form>
);

const page = (
  c: Context<Env>,
  status: ContentfulStatusCode,
  title: string,
  children: Child,
  user: User | null = c.get("user"),
) =>
  c.html(
    <Layout title={title} user={user} tab="timetable">
      <h1 class="text-2xl font-bold tracking-tight">{title}</h1>
      <div class="mt-2 grid max-w-prose gap-4">{children}</div>
    </Layout>,
    status,
  );

/** A report that was not saved: why, and the form again with the typed text. */
const keepTyped = (c: Context<Env>, status: ContentfulStatusCode, why: Child, typed: Typed) =>
  page(
    c,
    status,
    "Nothing was saved",
    <>
      {why}
      <ReportForm {...typed} />
    </>,
  );

const PROFESSOR = "Only students can report a course change.";

reports.get("/new", requireUserPage, async (c) => {
  if (c.get("user").role === "professor") return refuse(c, 403, "Students only", PROFESSOR);
  const target = parseTarget(c.req.query());
  if (!target) return badRequest(c);
  const course = await findCourse(c, target);
  if (course instanceof Response) return course;
  const waiting = await hasOpenReport(c.env.DB, c.get("user").id, target.term, target.id);
  return page(
    c,
    200,
    "Report a change",
    <>
      <p class="font-medium wrap-anywhere">
        {[course.code, course.section, course.title].filter(Boolean).join(" ")},{" "}
        {termLabel(target.term)} ({target.term})
      </p>
      {waiting ? (
        <p class="panel">Your report of this course is waiting for the admin.</p>
      ) : (
        <ReportForm {...target} kind="" detail="" />
      )}
      <a href={BACK.href} class="btn btn-quiet">
        {BACK.text}
      </a>
    </>,
  );
});

async function reportFields(c: Context<Env>): Promise<Typed | null> {
  const fields = await formFields(c, FIELDS);
  const target = fields && parseTarget(fields);
  const { kind, detail } = fields ?? {};
  if (!target || typeof kind !== "string" || typeof detail !== "string") return null;
  return Object.hasOwn(REPORT_KINDS, kind) ? { ...target, kind, detail } : null;
}

const requireUserReport = guard(async (c) => {
  const typed = await reportFields(c);
  if (!typed) return c.text("Sign in required", 401);
  return page(
    c,
    401,
    "Nothing was saved",
    <>
      <SignInAgain />
      <ReportForm {...typed} />
    </>,
    null, // signed out
  );
});

const limitBody = bodyLimit({
  maxSize: MAX_BODY,
  onError: (c) => refuse(c, 413, "Too much text", "Nothing was saved."),
});

reports.post("/", limitBody, requireUserReport, async (c) => {
  const user = c.get("user");
  if (user.role === "professor") return refuse(c, 403, "Nothing was saved", PROFESSOR);
  const typed = await reportFields(c);
  if (!typed) return badRequest(c);
  const detail = cleanBody(typed.detail, MAX_DETAIL);
  if (detail === null) {
    const why = <p>Write 1 to {MAX_DETAIL} characters, without control characters.</p>;
    return keepTyped(c, 400, why, typed);
  }
  const course = await findCourse(c, typed);
  if (course instanceof Response) {
    const why = (
      <p>This course is not listed, or the course list cannot be read. Try again later.</p>
    );
    return keepTyped(c, course.status as ContentfulStatusCode, why, typed);
  }
  const target = { term: typed.term, id: typed.id };
  const done = await addReport(
    c.env.DB,
    user.id,
    { ...target, code: course.code },
    typed.kind as ReportKind,
    detail,
  );
  if (done === "open") {
    const why = <p>Your earlier report of this course is still waiting for the admin.</p>;
    return keepTyped(c, 409, why, typed);
  }
  if (done === "limit") {
    const why = <p>You have reached the daily limit for reports. Copy your text for tomorrow.</p>;
    return keepTyped(c, 429, why, typed);
  }
  return c.redirect(formUrl(target), 303);
});
