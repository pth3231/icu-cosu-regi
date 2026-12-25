import { Hono } from "hono";
import { readTimeRows } from "../db/period-times";
import type { Env } from "../env";
import { timesFrom } from "../timetable/schedule";
import { jstDate } from "../timetable/terms";
import { DotsIcon } from "../views/icons";
import { Layout } from "../views/layout";

export const timetable = new Hono<Env>();

/** The period times as JSON. Empty when they cannot be read: the page then uses the official table. */
async function timesJson(db: D1Database) {
  try {
    return JSON.stringify(timesFrom(await readTimeRows(db)));
  } catch (err) {
    const cause = err instanceof Error ? err.message : String(err);
    console.error(`GET /timetable: period times not read: ${cause.slice(0, 300)}`);
    return "";
  }
}

// Open to everyone. Saving to an account is the only part that needs sign-in (see /api/plans).
timetable.get("/", async (c) => {
  const session = c.get("session");
  const user = session && { role: session.role };
  const times = await timesJson(c.env.DB);
  return c.html(
    <Layout title="Timetable" user={user} tab="timetable" script="/timetable.js" fixed>
      <div
        id="timetable"
        class="tt-frame"
        data-signed-in={user ? "true" : "false"}
        data-user={user ? String(session?.id) : undefined}
        data-today={jstDate(Date.now())}
        data-times={times}
        data-view="courses"
      >
        <h1 class="sr-only">Timetable</h1>
        <fieldset class="tt-switch tt-fieldset lg:hidden">
          <legend class="sr-only">View</legend>
          <button type="button" data-view-button="courses" aria-pressed="true">
            Courses
          </button>
          <button type="button" data-view-button="plan" aria-pressed="false">
            Timetable
          </button>
        </fieldset>
        <div class="tt-toprow">
          <div class="tt-termrow">
            <fieldset id="tt-terms" class="tt-terms tt-fieldset">
              <legend class="sr-only">Term</legend>
            </fieldset>
            <button type="button" id="tt-edit-terms" class="btn btn-quiet" aria-label="Edit terms">
              Terms
            </button>
          </div>
          <fieldset id="tt-plans" class="tt-terms tt-fieldset">
            <legend class="sr-only">Plan</legend>
            <button type="button" id="tt-open-menu" class="tt-more-btn" hidden>
              <span class="tt-laptop-only">Options</span>
              <DotsIcon />
            </button>
          </fieldset>
        </div>
        <div id="tt-notice" class="tt-notice" role="status" />
        <div class="tt-layout">
          <section class="tt-courses" aria-label="Courses">
            <div class="tt-search">
              <label class="sr-only" for="tt-text">
                Search courses
              </label>
              <input
                id="tt-text"
                class="field"
                type="search"
                placeholder="Search by title, code or instructor"
                autocomplete="off"
                enterkeyhint="search"
              />
              <div class="tt-filterrow">
                <fieldset id="tt-lang" class="tt-chips tt-fieldset">
                  <legend class="sr-only">Language</legend>
                  <button type="button" data-lang="" aria-pressed="true">
                    All
                  </button>
                  <button type="button" data-lang="E" aria-pressed="false">
                    English
                  </button>
                  <button type="button" data-lang="J" aria-pressed="false">
                    Japanese
                  </button>
                </fieldset>
                <p id="tt-count" class="tt-count" />
              </div>
            </div>
            <div class="tt-scroll">
              <ul id="tt-list" class="tt-list" />
              <button type="button" id="tt-more" class="btn btn-quiet mt-3 w-full" hidden>
                Show more
              </button>
            </div>
          </section>
          <section class="tt-plan" aria-label="Timetable" id="tt-plan">
            <div id="tt-gridwrap" class="tt-gridwrap" />
            <section id="tt-sheet" class="tt-regsheet" aria-label="Registration sheet" hidden>
              <div class="tt-regsheet-bar">
                <h2 id="tt-sheet-title" class="text-lg font-bold" tabindex={-1}>
                  Registration sheet
                </h2>
                <button type="button" id="tt-sheet-print" class="btn btn-primary">
                  Print
                </button>
                <button type="button" id="tt-sheet-back" class="btn btn-quiet">
                  Back
                </button>
              </div>
              <table class="tt-regtable" aria-labelledby="tt-sheet-title">
                <thead>
                  <tr>
                    <th scope="col">Course no.</th>
                    <th scope="col">Course</th>
                    <th scope="col">Title</th>
                    <th scope="col">Periods</th>
                    <th scope="col">Credits</th>
                  </tr>
                </thead>
                <tbody id="tt-sheet-rows" />
              </table>
              <p id="tt-sheet-total" class="tt-regsheet-total font-bold" />
            </section>
            <div class="tt-bar">
              <p id="tt-summary" class="tt-summary" />
              <p id="tt-save" class="tt-save" role="status" aria-live="polite" />
              <button type="button" id="tt-save-now" class="btn btn-quiet" hidden>
                Save now
              </button>
              {/* The chooser: this browser may be signed in to another account by now. */}
              <a
                id="tt-sign-in"
                href="/auth/login?from=timetable&prompt=select_account"
                class="btn btn-quiet"
                hidden
              >
                Sign in again
              </a>
              <button
                type="button"
                id="tt-open-calendar"
                class="btn btn-quiet tt-laptop-only"
                disabled
              >
                Calendar
              </button>
              <button
                type="button"
                id="tt-open-sheet"
                class="btn btn-quiet tt-laptop-only"
                disabled
              >
                Sheet
              </button>
              {!user && (
                <>
                  <p id="tt-signin-note" class="tt-note tt-laptop-only">
                    Sign in to keep this plan on all your devices.
                  </p>
                  {/* A warning, so a phone shows it in the row too. */}
                  <p id="tt-waiting" class="tt-note" hidden>
                    This device holds unsaved changes to an account. Sign in again to save them.
                  </p>
                </>
              )}
              <div id="tt-trash" class="tt-trash" hidden>
                Drop here to remove
              </div>
            </div>
          </section>
        </div>
        <dialog id="tt-calendar" class="tt-dialog" aria-labelledby="tt-calendar-title">
          <h2 id="tt-calendar-title" class="text-lg font-bold">
            Calendar file
          </h2>
          <p id="tt-cal-dates" class="mt-2 text-sm" />
          <p id="tt-cal-blocked" class="mt-2 text-sm" hidden />
          <ul id="tt-cal-left" class="mt-2 space-y-2 text-sm" />
          <div id="tt-cal-help" class="mt-3 space-y-2 text-sm text-ink-soft">
            <p>
              The file does not update itself. Holidays follow ICU's calendar; check any course that
              does not run all term.
            </p>
            <p>
              To import on a computer, use Google Calendar, Settings, Import and export. Import it
              into a new calendar so it can be removed in one step.
            </p>
          </div>
          <div class="mt-5 flex gap-3">
            <button type="button" id="tt-cal-download" class="btn btn-primary flex-1">
              Download file
            </button>
            <button type="button" id="tt-cal-close" class="btn btn-quiet">
              Close
            </button>
          </div>
        </dialog>
        <dialog id="tt-changes" class="tt-dialog" aria-labelledby="tt-changes-title">
          <h2 id="tt-changes-title" class="text-lg font-bold" tabindex={-1} autofocus>
            Course changes
          </h2>
          <p class="mt-2 text-sm text-ink-soft">
            Changes since you last looked at this term's plans. Dismiss clears them until the next
            change.
          </p>
          <ul id="tt-changes-list" class="mt-3 space-y-3 text-sm" />
          <div class="mt-5 flex gap-3">
            <button type="button" id="tt-changes-dismiss" class="btn btn-primary flex-1">
              Dismiss
            </button>
            <button type="button" id="tt-changes-close" class="btn btn-quiet">
              Close
            </button>
          </div>
        </dialog>
        <p id="tt-toast" class="tt-toast" role="status" aria-live="polite" hidden />
        <p id="tt-error" class="tt-error" role="alert" hidden />
        <dialog id="tt-menu" class="tt-dialog" aria-labelledby="tt-menu-title">
          <h2 id="tt-menu-title" class="text-lg font-bold">
            Plan options
          </h2>
          <button
            type="button"
            id="tt-menu-calendar"
            class="btn btn-quiet mt-3 w-full tt-phone-only"
            disabled
          >
            Calendar file
          </button>
          <button
            type="button"
            id="tt-menu-sheet"
            class="btn btn-quiet mt-3 w-full tt-phone-only"
            disabled
          >
            Registration sheet
          </button>
          <label for="tt-name" class="mt-3 block text-sm text-ink-soft">
            Plan name
          </label>
          <input id="tt-name" class="field mt-1" maxlength={24} autocomplete="off" />
          <div class="mt-4 flex gap-3">
            <button type="button" id="tt-name-save" class="btn btn-primary flex-1">
              Save name
            </button>
            <button type="button" id="tt-menu-close" class="btn btn-quiet tt-laptop-only">
              Close
            </button>
          </div>
          <button type="button" id="tt-earlier" class="btn btn-quiet mt-3 w-full">
            Move earlier
          </button>
          <button type="button" id="tt-later" class="btn btn-quiet mt-3 w-full">
            Move later
          </button>
          <hr class="tt-menu-rule tt-phone-only" />
          <button type="button" id="tt-clear" class="btn btn-quiet mt-3 w-full">
            Clear this plan
          </button>
          <button type="button" id="tt-delete" class="btn btn-quiet mt-3 w-full">
            Delete this plan
          </button>
          {!user && (
            <p class="tt-note mt-3 tt-phone-only">Sign in to keep this plan on all your devices.</p>
          )}
          <button
            type="button"
            id="tt-menu-close-end"
            class="btn btn-quiet mt-3 w-full tt-phone-only"
          >
            Close
          </button>
        </dialog>
        <dialog id="tt-conflict" class="tt-dialog" aria-labelledby="tt-conflict-title">
          <h2 id="tt-conflict-title" class="text-lg font-bold">
            Two versions of this plan
          </h2>
          <p id="tt-conflict-text" class="mt-2 text-sm text-ink-soft" />
          <div class="mt-5 flex flex-col gap-3">
            <button type="button" id="tt-keep-mine" class="btn btn-primary">
              Keep this device's version
            </button>
            <button type="button" id="tt-use-saved" class="btn btn-quiet">
              Use the saved version
            </button>
          </div>
        </dialog>
        <dialog id="tt-detail" class="tt-dialog" aria-labelledby="tt-detail-title">
          <h2 id="tt-detail-title" class="text-lg font-bold">
            Course details
          </h2>
          <dl id="tt-detail-body" class="tt-facts" />
          <div class="mt-5 flex gap-3">
            <button type="button" id="tt-detail-remove" class="btn btn-primary flex-1">
              Remove from plan
            </button>
            <button type="button" id="tt-detail-close" class="btn btn-quiet">
              Close
            </button>
          </div>
        </dialog>
        <dialog id="tt-terms-dialog" class="tt-dialog" aria-labelledby="tt-terms-title">
          <h2 id="tt-terms-title" class="text-lg font-bold">
            Terms
          </h2>
          <h3 class="mt-4 text-base font-semibold">Add a term</h3>
          <div class="mt-2 flex gap-3">
            <div class="flex-1">
              <label for="tt-add-year" class="block text-sm text-ink-soft">
                Year
              </label>
              <input
                id="tt-add-year"
                class="field mt-1"
                type="number"
                inputmode="numeric"
                min={2000}
                max={2100}
                placeholder="2026"
              />
            </div>
            <div class="flex-1">
              <label for="tt-add-season" class="block text-sm text-ink-soft">
                Season
              </label>
              <select id="tt-add-season" class="field mt-1">
                <option value="S">Spring</option>
                <option value="A">Autumn</option>
                <option value="W">Winter</option>
              </select>
            </div>
          </div>
          <button type="button" id="tt-add-go" class="btn btn-primary mt-3 w-full">
            Add term
          </button>
          <p
            id="tt-terms-msg"
            class="mt-2 text-sm text-ink-soft"
            role="status"
            aria-live="polite"
          />
          <h3 class="mt-4 text-base font-semibold">Remove this term</h3>
          <p id="tt-remove-text" class="mt-1 text-sm text-ink-soft" />
          <button type="button" id="tt-remove" class="btn btn-quiet mt-3 w-full">
            Remove this term
          </button>
          <h3 class="mt-4 text-base font-semibold">I enrolled in</h3>
          <p id="tt-enrolled-text" class="mt-1 text-sm text-ink-soft" />
          <div class="mt-2 flex gap-3">
            <div class="flex-1">
              <label for="tt-enroll-year" class="block text-sm text-ink-soft">
                Year
              </label>
              <input
                id="tt-enroll-year"
                class="field mt-1"
                type="number"
                inputmode="numeric"
                min={2000}
                max={2100}
                placeholder="2026"
              />
            </div>
            <div class="flex-1">
              <label for="tt-enroll-season" class="block text-sm text-ink-soft">
                Month
              </label>
              <select id="tt-enroll-season" class="field mt-1">
                <option value="S">April</option>
                <option value="A">September</option>
              </select>
            </div>
          </div>
          <div class="mt-3 flex gap-3">
            <button type="button" id="tt-enroll-go" class="btn btn-primary flex-1">
              Set enrolled term
            </button>
            <button type="button" id="tt-enroll-clear" class="btn btn-quiet">
              Clear
            </button>
          </div>
          <button type="button" id="tt-terms-close" class="btn btn-quiet mt-5 w-full">
            Close
          </button>
        </dialog>
      </div>
    </Layout>,
  );
});
