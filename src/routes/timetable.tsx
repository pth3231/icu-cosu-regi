import { Hono } from "hono";
import type { Env } from "../env";
import { Layout } from "../views/layout";

export const timetable = new Hono<Env>();

// Open to everyone. Saving to an account is the only part that needs sign-in (see /api/plans).
timetable.get("/", (c) => {
  const session = c.get("session");
  const user = session && { role: session.role };
  return c.html(
    <Layout title="Timetable" user={user} tab="timetable" script="/timetable.js">
      <div id="timetable" data-signed-in={user ? "true" : "false"} data-view="courses">
        <h1 class="sr-only">Timetable</h1>
        <fieldset class="tt-switch tt-fieldset md:hidden">
          <legend class="sr-only">View</legend>
          <button type="button" data-view-button="courses" aria-pressed="true">
            Courses
          </button>
          <button type="button" data-view-button="plan" aria-pressed="false">
            Timetable
          </button>
        </fieldset>
        <fieldset id="tt-terms" class="tt-terms tt-fieldset">
          <legend class="sr-only">Term</legend>
        </fieldset>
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
              <p id="tt-count" class="text-sm text-ink-soft" />
            </div>
            <ul id="tt-list" class="tt-list" />
            <button type="button" id="tt-more" class="btn btn-quiet mt-3 w-full" hidden>
              Show more
            </button>
          </section>
          <section class="tt-plan" aria-label="Timetable" id="tt-plan">
            <p class="tt-empty">Your plan will appear here.</p>
            {!user && (
              <p class="mt-3 text-sm text-ink-soft">
                Sign in to keep this plan on all your devices. Until then it stays on this browser.
              </p>
            )}
          </section>
        </div>
        <p id="tt-status" class="sr-only" role="status" aria-live="polite" />
        <p id="tt-error" class="tt-error" role="alert" hidden />
      </div>
    </Layout>,
  );
});
