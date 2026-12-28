import { Hono } from "hono";
import { requireUserPage } from "../auth/session";
import type { Env } from "../env";
import { Layout } from "../views/layout";

export const home = new Hono<Env>();
export const account = new Hono<Env>();

const Soon = ({ title, text }: { title: string; text: string }) => (
  <div class="rounded-2xl border border-dashed border-line px-4 py-3">
    <p class="font-semibold">
      {title} <span class="ml-1 rounded-full bg-sunken px-2 py-0.5 text-xs font-medium">Soon</span>
    </p>
    <p class="text-sm text-ink-soft">{text}</p>
  </div>
);

home.get("/", (c) => {
  const session = c.get("session");
  const user = session && { role: session.role };
  return c.html(
    <Layout title="ICU Course Registration" user={user} tab="home">
      {user ? (
        <div class="grid gap-6 md:grid-cols-[1.4fr_1fr]">
          <section class="panel self-start bg-amber/25">
            <h1 class="text-2xl font-bold tracking-tight md:text-3xl">Your timetable</h1>
            <p class="mt-2 max-w-prose text-ink-soft">
              Search courses and build a weekly plan. It stays on your device while you edit.
            </p>
            <a href="/timetable" class="btn btn-primary mt-4">
              Open the timetable
            </a>
          </section>
          <section class="flex flex-col gap-3">
            <a href="/records" class="btn btn-quiet justify-start">
              Records: the courses you have taken
            </a>
            <h2 class="font-semibold">Also on the way</h2>
            <Soon title="Graduation check" text="Credits and requirements by major." />
            <Soon title="Course ratings" text="Anonymous, one per student and course." />
            {user.role === "student" && (
              <a href="/professor" class="btn btn-quiet justify-start">
                Teach at ICU? Request the professor role
              </a>
            )}
            {user.role === "admin" && (
              <a href="/admin/requests" class="btn btn-quiet justify-start">
                Review professor requests
              </a>
            )}
          </section>
        </div>
      ) : (
        <section class="mx-auto max-w-xl py-6 md:py-16">
          <h1 class="text-3xl font-bold leading-tight tracking-tight md:text-5xl">
            Plan your ICU term without the scramble.
          </h1>
          <p class="mt-4 text-lg text-ink-soft">
            Build your timetable, check your credits and read honest course ratings. Sign in with
            your ICU Google account.
          </p>
          <div class="mt-8 flex flex-col gap-3 md:flex-row">
            <a href="/auth/login" class="btn btn-primary text-lg">
              Sign in with Google
            </a>
            <a href="/timetable" class="btn btn-quiet text-lg">
              Try the timetable
            </a>
            <a
              href="/privacy"
              class="flex min-h-11 items-center justify-center text-sm text-ink-soft underline underline-offset-4"
            >
              Privacy
            </a>
          </div>
          <p class="mt-3 text-sm text-ink-soft">
            Only ICU accounts can sign in. We store your email and what you save here, never your
            name or photo.
          </p>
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
