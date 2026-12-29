import { Hono } from "hono";
import type { Env } from "../env";
import { Layout } from "../views/layout";

export const privacy = new Hono<Env>();

privacy.get("/", (c) =>
  c.html(
    <Layout
      title="Privacy"
      user={c.get("session") && { role: c.get("session")?.role ?? "student" }}
    >
      <article class="max-w-prose">
        <h1 class="text-2xl font-bold tracking-tight">Privacy</h1>
        <h2 class="mt-8 text-lg font-bold">What we store</h2>
        <ul class="mt-2 list-disc pl-5 leading-relaxed">
          <li>Your ICU email address and your Google account id, to recognise you.</li>
          <li>Your role (student, professor or admin) and when you joined.</li>
          <li>A professor request and its note, if you send one.</li>
          <li>Your saved timetables.</li>
          <li>
            The courses you record as taken: term, code, title, credits, and passed or not passed.
            No grades.
          </li>
          <li>Your course ratings: the course, the professor and your scores.</li>
          <li>The comments and replies you write, and when you sent them.</li>
          <li>The comments and replies you report, and the reason.</li>
          <li>The course changes you report: the course, the term and what you wrote.</li>
          <li>For a professor: their name in the course list, if the admin links it.</li>
        </ul>
        <h2 class="mt-8 text-lg font-bold">What we do not store</h2>
        <p class="mt-2 leading-relaxed">
          We do not store the name in your Google account, your photo, Google tokens or your IP
          address. Sign-in asks Google only for your email.
        </p>
        <h2 class="mt-8 text-lg font-bold">Ratings and comments are anonymous</h2>
        <p class="mt-2 leading-relaxed">
          No page shows who wrote a rating, a comment or a reply. Comments and replies show only the
          month, and a reply by a professor shows a Professor badge. Only the site admin can find
          out who wrote something, to deal with abuse. The admin page shows the email address of a
          writer only when a post is reported or hidden. It shows how often and why a post was
          reported, not who reported it.
        </p>
        <p class="mt-2 leading-relaxed">
          The one exception is a professor who chooses to show their name on a reply. The admin
          links the account to a name in the course list first. When the admin removes the link, the
          name goes from every reply.
        </p>
        <p class="mt-2 leading-relaxed">
          Some things can still give a writer away: the way you write, and details in the text.
          Someone who reloads a page over time can see when a comment appears or a score moves, and
          a score where everyone agrees tells what each of them gave.
        </p>
        <p class="mt-2 leading-relaxed">
          You can delete your own comments and replies. Their text is then gone from the site. The
          replies of others stay.
        </p>
        <h2 class="mt-8 text-lg font-bold">Where it lives</h2>
        <p class="mt-2 leading-relaxed">
          Sign-in goes through Google. The site and its database run on Cloudflare.
        </p>
        <h2 class="mt-8 text-lg font-bold">In your browser</h2>
        <p class="mt-2 leading-relaxed">
          One cookie keeps you signed in: for 7 days after you last used the site, and for 30 days
          at most. A second one, kept for 30 days, tells an open page which account is signed in. A
          third exists for up to 10 minutes while you sign in. Signing out ends your sign-in on
          every device.
        </p>
        <p class="mt-2 leading-relaxed">
          Your timetable is also kept in the browser. After you press Sign out in this browser, that
          copy goes the next time the timetable is opened here with nobody signed in. On your other
          devices the copy can stay for up to 30 days after you signed in there, and then goes in
          the same way. Changes not yet saved to your account and your list of terms stay, so that
          you do not lose them. On a shared computer, clear the site data to remove everything.
        </p>
        <h2 class="mt-8 text-lg font-bold">No advertising, no selling</h2>
        <p class="mt-2 leading-relaxed">
          We show no advertisements and never sell or share your data.
        </p>
        <h2 class="mt-8 text-lg font-bold">Deleting your data</h2>
        <p class="mt-2 leading-relaxed">
          You can delete your account on your account page. Your email address, timetables, records,
          ratings, requests and reports are deleted at once. Your comments and replies become blank
          and are no longer linked to you. The replies of others stay. If you sign in again, you
          start with an empty account.
        </p>
        <a href="/account" class="flex min-h-11 w-fit items-center underline underline-offset-4">
          Open your account page
        </a>
        <p class="mt-2 leading-relaxed">
          A backup made before that still holds your data until the backup is deleted. Your browsers
          are not cleared: the timetables in them stay or go as after a sign-out, see "In your
          browser" above.
        </p>
        <p class="mt-2 leading-relaxed">
          The admin account cannot be deleted this way. For anything else about your data, contact
          the admin through the project's GitHub repository.
        </p>
      </article>
    </Layout>,
  ),
);
