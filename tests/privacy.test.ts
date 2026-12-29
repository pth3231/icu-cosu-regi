import { describe, expect, it } from "vitest";
import type { Bindings } from "../src/env";
import app from "../src/index";

const env = { SESSION_SECRET: "test-secret-test-secret-test-secret" } as Bindings;

describe("/privacy", () => {
  it("is public and says what is stored and what is not", async () => {
    const res = await app.request("/privacy", {}, env);
    expect(res.status).toBe(200);
    const html = await res.text();
    for (const word of [
      "Google",
      "Cloudflare",
      "email",
      "not store",
      "anonymous",
      "advertis",
      "delete",
    ]) {
      expect(html.toLowerCase()).toContain(word.toLowerCase());
    }
  });

  it("lists saved timetables, records, ratings and posts as stored today", async () => {
    const html = await (await app.request("/privacy", {}, env)).text();
    expect(html).toContain(
      "The courses you record as taken: term, code, title, credits, and passed or not passed. No grades.",
    );
    expect(html).toContain("Your saved timetables.");
    expect(html).toContain("Your course ratings: the course, the professor and your scores.");
    expect(html).not.toContain("Later:");
    expect(html).toContain("The comments and replies you write, and when you sent them.");
    expect(html).toContain("The comments and replies you report, and the reason.");
    expect(html).toContain(
      "For a professor: their name in the course list, if the admin links it.",
    );
    expect(html).toContain(
      "The course changes you report: the course, the term and what you wrote.",
    );
  });

  it("says who can learn the writer of a rating or a post, and what gives a writer away", async () => {
    const html = (await (await app.request("/privacy", {}, env)).text()).replace(/\s+/g, " ");
    expect(html).toContain("No page shows who wrote a rating, a comment or a reply.");
    expect(html).toContain("a professor who chooses to show their name on a reply");
    expect(html).toContain("the name goes from every reply");
    expect(html).toContain("only the month");
    expect(html).toContain("when a comment appears or a score moves");
    expect(html).toContain("a score where everyone agrees tells what each of them gave");
    expect(html).toContain("The replies of others stay");
    expect(html).toContain(
      "shows the email address of a writer only when a post is reported or hidden",
    );
    expect(html).toContain("not who reported it");
  });

  it("says how to delete an account, what goes and what stays", async () => {
    const html = (await (await app.request("/privacy", {}, env)).text()).replace(/\s+/g, " ");
    expect(html).toMatch(/You can delete your account .* href="\/account"/);
    expect(html).toContain("timetables, records, ratings, requests and reports");
    expect(html).toContain("Your comments and replies become blank");
    expect(html).toContain("Your browsers are not cleared");
    expect(html).toContain("A backup made before that still holds your data");
    expect(html).not.toContain("To delete your account and its data, contact the admin");
  });

  it("says how long a sign-in lasts and what stays in the browser", async () => {
    const html = (await (await app.request("/privacy", {}, env)).text()).replace(/\s+/g, " ");
    expect(html).toContain("7 days");
    expect(html).toContain("30 days");
    expect(html).toContain("on every device");
    expect(html).toContain("In your browser");
    // Only the browser where the button was pressed knows about the sign-out.
    expect(html).toContain("After you press Sign out in this browser");
    expect(html).toMatch(/other devices .* up to 30 days/);
  });

  it("is not contradicted by the home page", async () => {
    const html = await (await app.request("/", {}, env)).text();
    expect(html).not.toContain("nothing else");
    expect(html).toContain("what you save here");
  });

  it("is linked beside the sign-in button on the home page", async () => {
    const html = await (await app.request("/", {}, env)).text();
    expect(html).toMatch(/href="\/auth\/login"(?:(?!<\/div>).)*href="\/privacy"/s);
  });
});
