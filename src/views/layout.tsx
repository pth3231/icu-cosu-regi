import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import type { Role } from "../db/users";
import { CalendarIcon, CapIcon, HomeIcon, Logo, RecordsIcon, ShieldIcon, UserIcon } from "./icons";

type Viewer = { role: Role } | null;
type Tab = "home" | "timetable" | "records" | "role" | "account";

const navLink = (active: boolean) => `nav-link${active ? " nav-link-on" : ""}`;

const tabLink = (active: boolean) => `tab${active ? " tab-on" : ""}`;

export const Layout = ({
  title,
  user = null,
  tab,
  script,
  fixed = false,
  children,
}: {
  title: string;
  user?: Viewer;
  tab?: Tab;
  /** The script of a page that needs one. */
  script?: string;
  /** App-like page: the frame fills the window and the page itself never scrolls. */
  fixed?: boolean;
  children?: Child;
}) => {
  const roleLabel = user?.role === "admin" ? "Requests" : "Professor";
  const roleHref = user?.role === "admin" ? "/admin/requests" : "/professor";
  // A sign-in from the timetable returns there: its script sends the plans that wait in the browser.
  const signInHref = tab === "timetable" ? "/auth/login?from=timetable" : "/auth/login";
  return (
    <>
      {raw("<!DOCTYPE html>")}
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
          <meta name="theme-color" content="#faf4e8" />
          <title>{title}</title>
          <meta
            name="description"
            content="Plan your ICU term: timetable, credit check and course ratings for ICU students."
          />
          <link
            rel="icon"
            href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='9' fill='%232b1d12'/%3E%3Cpath d='M8 12h16M8 17h16M8 22h10' stroke='%23e9b44c' stroke-width='2.6' stroke-linecap='round'/%3E%3C/svg%3E"
          />
          <link rel="stylesheet" href="/app.css" />
          {script && <script src={script} defer></script>}
        </head>
        <body
          class={`flex flex-col bg-paper text-ink antialiased ${
            fixed ? "h-dvh overflow-hidden pb-[4.5rem]" : "min-h-screen"
          } ${fixed ? "md:pb-0" : ""}`}
        >
          <header class="sticky top-0 z-10 border-b border-line bg-surface/95 backdrop-blur">
            <div
              class={`mx-auto flex items-center justify-between gap-4 px-4 py-2 md:px-6 ${fixed ? "max-w-[96rem]" : "max-w-6xl"}`}
            >
              <a href="/" class="flex min-h-11 items-center gap-2 font-bold tracking-tight">
                <Logo />
                <span class={user ? "md:max-lg:sr-only" : undefined}>ICU Course Registration</span>
              </a>
              <nav class="hidden items-center gap-3 md:flex" aria-label="Main">
                <div class="nav-tray">
                  {user && (
                    <a
                      href="/"
                      class={navLink(tab === "home")}
                      aria-current={tab === "home" ? "page" : undefined}
                    >
                      Home
                    </a>
                  )}
                  <a
                    href="/timetable"
                    class={navLink(tab === "timetable")}
                    aria-current={tab === "timetable" ? "page" : undefined}
                  >
                    Timetable
                  </a>
                  {user && (
                    <a
                      href="/records"
                      class={navLink(tab === "records")}
                      aria-current={tab === "records" ? "page" : undefined}
                    >
                      Records
                    </a>
                  )}
                  {user && user.role !== "professor" && (
                    <a href={roleHref} class={navLink(tab === "role")}>
                      {roleLabel}
                    </a>
                  )}
                  {user && (
                    <form method="post" action="/auth/switch">
                      <button type="submit" class={navLink(false)}>
                        Switch account
                      </button>
                    </form>
                  )}
                </div>
                {user ? (
                  <form method="post" action="/auth/logout">
                    <button type="submit" class="btn btn-quiet">
                      Sign out
                    </button>
                  </form>
                ) : (
                  <a href={signInHref} class="btn btn-primary">
                    Sign in with Google
                  </a>
                )}
              </nav>
            </div>
          </header>
          <main
            class={`mx-auto w-full flex-1 px-4 md:px-6 ${
              fixed
                ? "max-w-[96rem] min-h-0 overflow-hidden py-2 md:py-4"
                : "max-w-6xl py-6 md:py-10"
            }`}
          >
            {children}
          </main>
          {!fixed && (
            <footer class="site-footer mt-8 pb-[5.5rem] md:pb-0">
              <div class="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-4 py-5 text-sm text-ink-soft md:px-6">
                <span>ICU Course Registration</span>
                <a class="underline underline-offset-4" href="/privacy">
                  Privacy
                </a>
              </div>
            </footer>
          )}
          <nav class="tabbar md:hidden" aria-label="Main">
            <a
              href="/"
              class={tabLink(tab === "home")}
              aria-current={tab === "home" ? "page" : undefined}
            >
              <span class="tab-ico">
                <HomeIcon />
              </span>
              Home
            </a>
            <a
              href="/timetable"
              class={tabLink(tab === "timetable")}
              aria-current={tab === "timetable" ? "page" : undefined}
            >
              <span class="tab-ico">
                <CalendarIcon />
              </span>
              Timetable
            </a>
            {user && (
              <a
                href="/records"
                class={tabLink(tab === "records")}
                aria-current={tab === "records" ? "page" : undefined}
              >
                <span class="tab-ico">
                  <RecordsIcon />
                </span>
                Records
              </a>
            )}
            {user && user.role !== "professor" && (
              <a href={roleHref} class={tabLink(tab === "role")}>
                <span class="tab-ico">{user.role === "admin" ? <ShieldIcon /> : <CapIcon />}</span>
                {roleLabel}
              </a>
            )}
            <a href={user ? "/account" : signInHref} class={tabLink(tab === "account")}>
              <span class="tab-ico">
                <UserIcon />
              </span>
              {user ? "Account" : "Sign in"}
            </a>
          </nav>
        </body>
      </html>
    </>
  );
};
