import { Hono } from "hono";
import type { Env } from "../env";
import { Layout } from "../views/layout";

export const timetable = new Hono<Env>();

// Open to everyone. Saving to an account is the only part that needs sign-in (see /api/plans).
timetable.get("/", (c) => {
  const session = c.get("session");
  const user = session && { role: session.role };
  return c.html(
    <Layout title="Timetable" user={user} tab="timetable" script="/timetable.js" fixed>
      <div
        id="timetable"
        class="tt-frame"
        data-signed-in={user ? "true" : "false"}
        data-user={user ? String(session?.id) : undefined}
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
          <fieldset id="tt-terms" class="tt-terms tt-fieldset">
            <legend class="sr-only">Term</legend>
          </fieldset>
          <fieldset id="tt-plans" class="tt-terms tt-fieldset">
            <legend class="sr-only">Plan</legend>
          </fieldset>
        </div>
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
            <div class="tt-bar">
              <p id="tt-summary" class="tt-summary" />
              <p id="tt-save" class="tt-save" role="status" aria-live="polite" />
              <button type="button" id="tt-save-now" class="btn btn-quiet" hidden>
                Save now
              </button>
              {!user && <p class="tt-note">Sign in to keep this plan on all your devices.</p>}
              <div id="tt-trash" class="tt-trash" hidden>
                Drop here to remove
              </div>
            </div>
          </section>
        </div>
        <p id="tt-toast" class="tt-toast" role="status" aria-live="polite" hidden />
        <p id="tt-error" class="tt-error" role="alert" hidden />
        <dialog id="tt-menu" class="tt-dialog" aria-labelledby="tt-menu-title">
          <h2 id="tt-menu-title" class="text-lg font-bold">
            Plan options
          </h2>
          <label for="tt-name" class="mt-3 block text-sm text-ink-soft">
            Plan name
          </label>
          <input id="tt-name" class="field mt-1" maxlength={24} autocomplete="off" />
          <div class="mt-4 flex gap-3">
            <button type="button" id="tt-name-save" class="btn btn-primary flex-1">
              Save name
            </button>
            <button type="button" id="tt-menu-close" class="btn btn-quiet">
              Close
            </button>
          </div>
          <button type="button" id="tt-earlier" class="btn btn-quiet mt-3 w-full">
            Move earlier
          </button>
          <button type="button" id="tt-later" class="btn btn-quiet mt-3 w-full">
            Move later
          </button>
          <button type="button" id="tt-clear" class="btn btn-quiet mt-3 w-full">
            Clear this plan
          </button>
          <button type="button" id="tt-delete" class="btn btn-quiet mt-3 w-full">
            Delete this plan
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
      </div>
    </Layout>,
  );
});
