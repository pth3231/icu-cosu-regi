import { Hono } from "hono";
import type { Env } from "../env";
import { Layout } from "../views/layout";

export const privacy = new Hono<Env>();

privacy.get("/", (c) =>
  c.html(
    <Layout title="Privacy" signedIn={c.get("session") !== null}>
      <article class="max-w-prose">
        <h1 class="text-2xl font-semibold">Privacy</h1>
        <h2 class="mt-6 font-semibold">What we store</h2>
        <ul class="mt-1 list-disc pl-5">
          <li>Your ICU email address and your Google account id, to recognise you.</li>
          <li>Your role (student, professor or admin) and when you joined.</li>
          <li>A professor request and its note, if you send one.</li>
          <li>Later: your saved timetables and your course ratings.</li>
        </ul>
        <h2 class="mt-6 font-semibold">What we do not store</h2>
        <p class="mt-1">
          We do not store your name, your photo, Google tokens or your IP address. Sign-in asks
          Google only for your email.
        </p>
        <h2 class="mt-6 font-semibold">Ratings are anonymous</h2>
        <p class="mt-1">
          Nobody sees who wrote a rating except the site admin, who can see it to deal with abuse.
        </p>
        <h2 class="mt-6 font-semibold">Where it lives</h2>
        <p class="mt-1">
          Sign-in goes through Google. The site and its database run on Cloudflare. The site sets
          one cookie, to keep you signed in for 30 days.
        </p>
        <h2 class="mt-6 font-semibold">No advertising, no selling</h2>
        <p class="mt-1">We show no advertisements and never sell or share your data.</p>
        <h2 class="mt-6 font-semibold">Deleting your data</h2>
        <p class="mt-1">
          To delete your account and its data, contact the admin through the project's GitHub
          repository.
        </p>
      </article>
    </Layout>,
  ),
);
