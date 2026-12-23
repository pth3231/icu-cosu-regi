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
        <h2 class="mt-8 text-lg font-semibold">What we store</h2>
        <ul class="mt-2 list-disc pl-5 leading-relaxed">
          <li>Your ICU email address and your Google account id, to recognise you.</li>
          <li>Your role (student, professor or admin) and when you joined.</li>
          <li>A professor request and its note, if you send one.</li>
          <li>Your saved timetables.</li>
          <li>
            The courses you record as taken: term, code, title, credits, and passed or not passed.
            No grades.
          </li>
          <li>Later: your course ratings.</li>
        </ul>
        <h2 class="mt-8 text-lg font-semibold">What we do not store</h2>
        <p class="mt-2 leading-relaxed">
          We do not store your name, your photo, Google tokens or your IP address. Sign-in asks
          Google only for your email.
        </p>
        <p class="mt-2 leading-relaxed">
          Your choices on the graduation check stay in your browser. We never receive them.
        </p>
        <h2 class="mt-8 text-lg font-semibold">Ratings are anonymous</h2>
        <p class="mt-2 leading-relaxed">
          Nobody sees who wrote a rating except the site admin, who can see it to deal with abuse.
        </p>
        <h2 class="mt-8 text-lg font-semibold">Where it lives</h2>
        <p class="mt-2 leading-relaxed">
          Sign-in goes through Google. The site and its database run on Cloudflare.
        </p>
        <h2 class="mt-8 text-lg font-semibold">In your browser</h2>
        <p class="mt-2 leading-relaxed">
          One cookie keeps you signed in: for 7 days after you last used the site, and for 30 days
          at most. A second one, kept for 30 days, tells an open page which account is signed in. A
          third exists for up to 10 minutes while you sign in. Signing out ends your sign-in on
          every device.
        </p>
        <p class="mt-2 leading-relaxed">
          Your timetable is also kept in the browser, and so are your choices on the graduation
          check. After you press Sign out in this browser, those copies go the next time the
          timetable is opened here with nobody signed in. On your other devices they can stay for up
          to 30 days after you signed in there, and then go in the same way. Changes not yet saved
          to your account and your list of terms stay, so that you do not lose them. On a shared
          computer, clear the site data to remove everything.
        </p>
        <h2 class="mt-8 text-lg font-semibold">No advertising, no selling</h2>
        <p class="mt-2 leading-relaxed">
          We show no advertisements and never sell or share your data.
        </p>
        <h2 class="mt-8 text-lg font-semibold">Deleting your data</h2>
        <p class="mt-2 leading-relaxed">
          To delete your account and its data, contact the admin through the project's GitHub
          repository.
        </p>
      </article>
    </Layout>,
  ),
);
