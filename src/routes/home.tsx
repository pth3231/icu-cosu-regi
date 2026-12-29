import { Hono } from "hono";
import catalog from "../../public/catalog/index.json";
import { requireUserPage } from "../auth/session";
import type { Env } from "../env";
import { WeekPreview } from "../views/icons";
import { Layout } from "../views/layout";

export const home = new Hono<Env>();
export const account = new Hono<Env>();

// The day the course list last changed, as the weekly update wrote it. Built in, so it costs no read.
const updated =
  catalog.terms
    .map((t) => t.updated)
    .sort()
    .at(-1) ?? "";

const Updated = () => (
  <>
    Course list updated{" "}
    <time datetime={updated}>
      {new Date(updated).toLocaleDateString("en-GB", { dateStyle: "long", timeZone: "UTC" })}
    </time>
    .
  </>
);

home.get("/", (c) => {
  const session = c.get("session");
  const user = session && { role: session.role };
  return c.html(
    <Layout title="ICU Course Registration" user={user} tab="home">
      {user ? (
        <div class="grid gap-6 md:grid-cols-[1.4fr_1fr]">
          <section class="panel self-start">
            <h1 class="text-2xl font-bold tracking-tight">Your timetable</h1>
            <p class="mt-2 max-w-prose text-ink-soft">
              Search courses and build a weekly plan. Your plans are saved to your account.
            </p>
            <div class="mt-5 flex flex-col md:flex-row">
              <a href="/timetable" class="btn btn-primary">
                Open the timetable
              </a>
            </div>
            <p class="mt-3 text-sm text-ink-soft">
              <Updated />
            </p>
          </section>
          <section class="flex flex-col gap-3">
            <a href="/records" class="btn btn-quiet justify-start">
              Records: the courses you have taken
            </a>
            <a href="/graduation" class="btn btn-quiet justify-start">
              Graduation check: what you have and what is left
            </a>
            {user.role === "student" && (
              <a href="/professor" class="btn btn-quiet justify-start">
                Teach at ICU? Request the professor role
              </a>
            )}
            {user.role === "admin" && (
              <>
                <a href="/admin/requests" class="btn btn-quiet justify-start">
                  Review professor requests
                </a>
                <a href="/admin/rules" class="btn btn-quiet justify-start">
                  Edit graduation rules
                </a>
              </>
            )}
          </section>
        </div>
      ) : (
        <section class="grid items-center gap-6 md:grid-cols-[1.4fr_1fr] md:py-10">
          <div>
            <h1 class="text-3xl font-bold leading-tight tracking-tight md:text-5xl">
              Plan your ICU term without the scramble.
            </h1>
            <p class="mt-3 max-w-prose text-ink-soft">
              Search ICU courses, build your week and catch clashes before you register. No sign-in
              needed to try it.
            </p>
            <div class="mt-5 flex flex-col gap-3 md:flex-row">
              <a href="/timetable" class="btn btn-primary">
                Try the timetable
              </a>
              <a href="/auth/login" class="btn btn-quiet">
                Sign in with Google
              </a>
              <a
                href="/privacy"
                class="flex min-h-11 items-center justify-center text-sm text-ink-soft underline underline-offset-4"
              >
                Privacy
              </a>
            </div>
            <p class="mt-3 text-sm text-ink-soft">
              Sign in to keep your plans on all your devices. Only ICU accounts can sign in. We
              store your email and what you save here, never your name or photo.
            </p>
          </div>
          <figure>
            <WeekPreview />
            <figcaption class="mt-2 text-sm text-ink-soft">
              An example week. <Updated />
            </figcaption>
          </figure>
        </section>
      )}
    </Layout>,
  );
});

// The profile page: the phone's account tab and the header's Account link lead here.
account.get("/", requireUserPage, (c) => {
  const user = c.get("user");
  return c.html(
    <Layout title="Account" user={user} tab="account">
      <h1 class="text-2xl font-bold tracking-tight">Account</h1>
      <div class="panel mt-4 max-w-md">
        <p class="text-sm text-ink-soft">Signed in as</p>
        <p class="break-all font-semibold">{user.email}</p>
        <p class="mt-1 text-sm text-ink-soft">Role: {user.role}</p>
        <div class="mt-5 flex flex-col gap-3">
          <form method="post" action="/auth/switch">
            <button type="submit" class="btn btn-quiet w-full">
              Switch account
            </button>
          </form>
          <form method="post" action="/auth/logout">
            <button type="submit" class="btn btn-primary w-full">
              Sign out
            </button>
          </form>
        </div>
        <p class="mt-2 flex items-center justify-between gap-4 text-sm text-ink-soft">
          <span>ICU Course Registration</span>
          <a href="/privacy" class="flex min-h-11 items-center underline underline-offset-4">
            Privacy
          </a>
        </p>
      </div>
    </Layout>,
  );
});
