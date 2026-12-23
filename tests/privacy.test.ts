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

  it("lists saved timetables and records as stored today", async () => {
    const html = await (await app.request("/privacy", {}, env)).text();
    expect(html).toContain(
      "The courses you record as taken: term, code, title, credits, and passed or not passed. No grades.",
    );
    expect(html).toContain("Your saved timetables.");
    expect(html).toContain("Later: your course ratings.");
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

  it("says the choices of the graduation check stay in the browser", async () => {
    const html = await (await app.request("/privacy", {}, env)).text();
    expect(html).toContain("Your choices on the graduation check stay in your browser.");
    // The same rule as the timetable's copy, which also covers a shared computer.
    expect(html.replace(/\s+/g, " ")).toContain(
      "Your timetable is also kept in the browser, and so are your choices on the graduation check. After you press Sign out in this browser, those copies go",
    );
  });

  it("is not contradicted by the home page", async () => {
    const html = await (await app.request("/", {}, env)).text();
    expect(html).not.toContain("nothing else");
    expect(html).toContain("what you save here");
  });

  it("is linked from the home page", async () => {
    const html = await (await app.request("/", {}, env)).text();
    expect(html).toContain('href="/privacy"');
  });
});
