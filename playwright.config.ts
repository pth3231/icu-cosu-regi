import { defineConfig } from "@playwright/test";

const PORT = 8790;
const origin = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "e2e",
  testMatch: "*.e2e.ts",
  outputDir: ".wrangler/e2e-results",
  fullyParallel: false,
  workers: 1,
  reporter: "dot",
  use: { baseURL: origin, trace: "retain-on-failure" },
  projects: [
    { name: "laptop", use: { browserName: "chromium", viewport: { width: 1280, height: 800 } } },
    {
      name: "phone",
      use: {
        browserName: "chromium",
        viewport: { width: 375, height: 812 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  // A private database and fake settings, so nothing here touches .dev.vars or real data.
  webServer: {
    command: [
      "npx wrangler d1 migrations apply DB --local --persist-to .wrangler/e2e",
      "npm run build",
      `npx wrangler dev --port ${PORT} --inspector-port 9330 --persist-to .wrangler/e2e --var ENVIRONMENT:dev --var SESSION_SECRET:e2e-secret-e2e-secret-e2e-secret --var GOOGLE_CLIENT_ID:e2e --var GOOGLE_CLIENT_SECRET:e2e --var ADMIN_EMAIL:`,
    ].join(" && "),
    url: `${origin}/health`,
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
