import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import type { Role } from "../db/users";
import { built } from "./files";
import {
  CalendarIcon,
  CapIcon,
  favicon,
  HomeIcon,
  Logo,
  RecordsIcon,
  ShieldIcon,
  UserIcon,
} from "./icons";

export type Viewer = { role: Role } | null;
export type Tab = "home" | "timetable" | "records" | "role" | "account";

/** What a link of the header (`nav-link`) or the tab bar (`tab`) needs to show whether it is the open page. */
const link = (look: "nav-link" | "tab", open: boolean) => ({
  class: open ? `${look} ${look}-on` : look,
  "aria-current": open ? ("page" as const) : undefined,
});

const roleLink = (user: Viewer) =>
  user?.role === "admin"
    ? { label: "Requests", href: "/admin/requests" }
    : { label: "Professor", href: "/professor" };

// A sign-in from the timetable returns there: its script sends the plans that wait in the browser.
const signInHref = (tab?: Tab) =>
  tab === "timetable" ? "/auth/login?from=timetable" : "/auth/login";

type Nav = { user: Viewer; tab?: Tab };

export const Header = ({ user, tab, fixed }: Nav & { fixed: boolean }) => (
  <header class="sticky top-0 z-10 border-b border-line bg-surface/95 backdrop-blur">
    <div
      class={`mx-auto flex items-center justify-between gap-4 px-4 py-2 md:px-6 ${fixed ? "max-w-[96rem]" : "max-w-6xl"}`}
    >
      <a href="/" class="flex min-h-11 items-center gap-2 font-bold tracking-tight">
        <Logo />
        <span class={user ? "md:max-xl:sr-only" : undefined}>ICU Course Registration</span>
      </a>
      <nav class="hidden items-center gap-3 md:flex" aria-label="Main">
        <div class="nav-tray">
          {user && (
            <a href="/" {...link("nav-link", tab === "home")}>
              Home
            </a>
          )}
          <a href="/timetable" {...link("nav-link", tab === "timetable")}>
            Timetable
          </a>
          {user && (
            <a href="/records" {...link("nav-link", tab === "records")}>
              Records
            </a>
          )}
          {user && user.role !== "professor" && (
            <a href={roleLink(user).href} {...link("nav-link", tab === "role")}>
              {roleLink(user).label}
            </a>
          )}
          {user && (
            <a href="/account" {...link("nav-link", tab === "account")}>
              Account
            </a>
          )}
          {user && (
            <form method="post" action="/auth/switch" class="max-lg:hidden">
              <button type="submit" class="nav-link">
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
          <a href={signInHref(tab)} class="btn btn-primary">
            Sign in with Google
          </a>
        )}
      </nav>
    </div>
  </header>
);

export const TabBar = ({ user, tab }: Nav) => (
  <nav class="tabbar md:hidden" aria-label="Main">
    <a href="/" {...link("tab", tab === "home")}>
      <span class="tab-ico">
        <HomeIcon />
      </span>
      Home
    </a>
    <a href="/timetable" {...link("tab", tab === "timetable")}>
      <span class="tab-ico">
        <CalendarIcon />
      </span>
      Timetable
    </a>
    {user && (
      <a href="/records" {...link("tab", tab === "records")}>
        <span class="tab-ico">
          <RecordsIcon />
        </span>
        Records
      </a>
    )}
    {user && user.role !== "professor" && (
      <a href={roleLink(user).href} {...link("tab", tab === "role")}>
        <span class="tab-ico">{user.role === "admin" ? <ShieldIcon /> : <CapIcon />}</span>
        {roleLink(user).label}
      </a>
    )}
    <a href={user ? "/account" : signInHref(tab)} {...link("tab", tab === "account")}>
      <span class="tab-ico">
        <UserIcon />
      </span>
      {user ? "Account" : "Sign in"}
    </a>
  </nav>
);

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
  /** The source file of the script of a page that needs one. */
  script?: string;
  /** App-like page: the frame fills the window and the page itself never scrolls. */
  fixed?: boolean;
  children?: Child;
}) => {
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
            content="Plan your ICU term: build a weekly timetable without clashes and record the courses you have taken."
          />
          <link rel="icon" href={favicon} />
          <link rel="stylesheet" href={built(".build/app.css")} />
          {script && <script type="module" src={built(script)}></script>}
        </head>
        <body
          class={`flex flex-col bg-paper text-ink antialiased md:pb-0 ${
            fixed ? "h-dvh overflow-hidden pb-[4.5rem]" : "min-h-screen pb-[5.5rem]"
          }`}
        >
          <Header user={user} tab={tab} fixed={fixed} />
          <main
            class={`mx-auto w-full flex-1 px-4 md:px-6 ${
              fixed
                ? "max-w-[96rem] min-h-0 overflow-hidden py-2 md:py-4"
                : "max-w-6xl py-6 md:py-10"
            }`}
          >
            {children}
          </main>
          <TabBar user={user} tab={tab} />
        </body>
      </html>
    </>
  );
};
