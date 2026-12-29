import { type BrowserContext, test as base, expect } from "@playwright/test";

export * from "@playwright/test";

const BLOCKED = /Content Security Policy|requires 'Trusted|Permissions[- ]Policy/i;

/** Every test fails if the browser blocks something because of our security headers. */
export const test = base.extend<{ noPolicyViolations: undefined }>({
  noPolicyViolations: [
    async ({ browser }, use) => {
      const violations: string[] = [];
      const watch = (context: BrowserContext) =>
        context.on("console", (m) => {
          if (BLOCKED.test(m.text())) violations.push(m.text());
        });
      browser.on("context", watch);
      await use(undefined);
      browser.off("context", watch);
      expect(violations).toEqual([]);
    },
    { auto: true },
  ],
});

/** The tests use 2026A, so it has to stay the current term: every answer the page takes the date from says so. */
export const setTestDay = (context: BrowserContext) =>
  context.addInitScript(() => {
    const real = window.fetch;
    window.fetch = async (...args) => {
      const res = await real(...args);
      if (args[0] === "/api/me" && res.ok)
        return Response.json({ ...(await res.json()), today: "2026-10-01" });
      if (args[0] !== "/catalog/index.json") return res;
      const headers = new Headers(res.headers);
      headers.set("date", "Thu, 01 Oct 2026 03:00:00 GMT");
      return new Response(res.body, { status: res.status, headers });
    };
  });
