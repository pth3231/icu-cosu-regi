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
