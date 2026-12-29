import { Hono } from "hono";
import { raw } from "hono/html";
import { requireUserPage } from "../auth/session";
import { listRules } from "../db/grad-rules";
import { listRecords } from "../db/records";
import type { Env } from "../env";
import type { Completed } from "../grad/check";
import { currentTerm, jstDate } from "../timetable/terms";
import { Layout } from "../views/layout";

const OFFICIAL_PAGE = "https://www.icu.ac.jp/en/academics/undergraduate/requirements/";
const FIRST_YEAR = 2008; // the oldest year a rule can have

export const graduation = new Hono<Env>();

// The check itself runs in the browser (src/client/graduation.ts), so a choice costs no request.
graduation.get("/", requireUserPage, async (c) => {
  const user = c.get("user");
  const [rules, terms] = await Promise.all([listRules(c.env.DB), listRecords(c.env.DB, user.id)]);
  const passed: Completed[] = terms.flatMap(({ term, entries }) =>
    entries
      .filter((e) => e.result === "passed")
      .map((e) => ({
        code: e.code,
        title: e.title,
        term,
        credits: e.credits,
        counted: e.creditsCounted,
      })),
  );
  const nextYear = Number(currentTerm(jstDate(Date.now())).slice(0, 4)) + 1;
  const lastYear = Math.max(nextYear, ...rules.map((r) => r.entryYear));
  const years = Array.from({ length: lastYear - FIRST_YEAR + 1 }, (_, i) => lastYear - i);
  // Course titles are typed by people: without "<" none of them can close the script block.
  const data = JSON.stringify({ rules, passed }).replaceAll("<", "\\u003c");
  return c.html(
    <Layout title="Graduation check" user={user} tab="records" script="src/client/graduation.ts">
      <h1 class="text-2xl font-bold tracking-tight">Graduation check</h1>
      <p class="mt-1 font-medium">
        Not an official check. Confirm with ICU before you rely on it.{" "}
        <a
          id="grad-source"
          href={OFFICIAL_PAGE}
          class="-my-3 inline-flex min-h-11 items-center underline underline-offset-4"
        >
          ICU graduation requirements
        </a>
      </p>
      <noscript>
        <p class="mt-4 rounded-2xl bg-sunken px-4 py-3 font-medium">
          Turn on JavaScript to use this page.
        </p>
      </noscript>
      <div
        id="graduation"
        data-user={String(user.id)}
        hidden
        class="mt-6 grid items-start gap-6 lg:grid-cols-[1fr_1.6fr]"
      >
        <form id="grad-choices" autocomplete="off" class="panel flex min-w-0 flex-col gap-4">
          <h2 class="text-lg font-bold">Your choices</h2>
          <label class="font-medium">
            Entry year
            <select
              id="grad-entryYear"
              name="entryYear"
              aria-describedby="grad-year-hint"
              class="field mt-1 font-normal"
            >
              <option value="">Choose a year</option>
              {years.map((y) => (
                <option value={String(y)}>{y}</option>
              ))}
            </select>
          </label>
          <p id="grad-year-hint" class="-mt-3 text-sm text-ink-soft">
            The academic year you entered ICU. January to March belong to the year before.
          </p>
          <div id="grad-more" hidden class="flex flex-col gap-4">
            <label class="font-medium">
              Language program
              <select id="grad-track" name="track" class="field mt-1 font-normal" />
            </label>
            <fieldset>
              <legend class="font-medium">Majors</legend>
              {[
                ["single", "One major"],
                ["majorMinor", "Major and minor"],
                ["double", "Double major"],
              ].map(([value, text]) => (
                <label class="flex min-h-11 items-center gap-2">
                  <input type="radio" name="pattern" value={value} class="size-5 accent-ink" />
                  {text}
                </label>
              ))}
            </fieldset>
            <label class="font-medium">
              <span id="grad-first">Major</span>
              <select id="grad-major0" name="major0" class="field mt-1 font-normal" />
            </label>
            <label class="font-medium">
              <span id="grad-second">Minor</span>
              <select id="grad-major1" name="major1" class="field mt-1 font-normal" />
            </label>
          </div>
          <p id="grad-storage" hidden class="text-sm text-ink-soft">
            This browser will not remember your choices.
          </p>
        </form>
        <section class="flex min-w-0 flex-col gap-4">
          <h2 class="text-lg font-bold">Your recorded courses</h2>
          <p id="grad-status" role="status" class="rounded-2xl bg-sunken px-4 py-3 font-medium" />
          <div id="grad-result" hidden class="flex flex-col gap-4">
            <ul id="grad-notes" class="flex flex-col gap-2 text-ink-soft empty:hidden" />
            <ul id="grad-lines" class="panel py-2" />
            <p class="text-sm text-ink-soft">
              Never checked here: GPA, years enrolled, how General Education credits are spread over
              areas, and any other conditions of a major.
            </p>
          </div>
        </section>
      </div>
      <script type="application/json" id="grad-data">
        {raw(data)}
      </script>
    </Layout>,
  );
});
