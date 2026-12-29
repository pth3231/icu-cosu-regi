import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, freemem } from "node:os";
import { defineConfig } from "@playwright/test";

// One browser run at a time on this machine, from any checkout or agent: runs that pile up exhaust
// memory and the kernel then kills whatever is largest.
const LOCK = "/tmp/icu-cosu-regi-e2e.lock";

function alive(pid: number) {
  try {
    return pid > 0 && process.kill(pid, 0);
  } catch {
    return false;
  }
}

// shortcut: two runs taking over a dead run's lock at the same instant both pass; use flock if seen.
function takeLock() {
  try {
    writeFileSync(LOCK, String(process.pid), { flag: "wx" });
  } catch {
    const owner = Number(readFileSync(LOCK, "utf8"));
    if (owner === process.pid) return;
    if (alive(owner))
      throw new Error(
        `Another browser test run is in progress (process ${owner}). Wait for it to finish.`,
      );
    writeFileSync(LOCK, String(process.pid));
  }
  process.on("exit", () => rmSync(LOCK, { force: true }));
}

// Workers load this file too; only the run itself takes the lock.
if (process.env.TEST_WORKER_INDEX === undefined) takeLock();

// Measured: the server, build and runner take about 1.3 GB and each worker 0.4 GB (2.5 GB at 3).
// Keep about 1 GB spare. More than 3 saves under a minute and makes layout tests fail under load.
const workers =
  Number(process.env.E2E_WORKERS) ||
  Math.max(
    1,
    Math.min(
      3,
      Math.floor(availableParallelism() / 2),
      Math.floor((freemem() / 1024 ** 3 - 2.3) / 0.4),
    ),
  );

const PORT = 8790;
const origin = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "e2e",
  testMatch: "*.e2e.ts",
  outputDir: ".wrangler/e2e-results",
  fullyParallel: true,
  workers,
  reporter: "dot",
  use: {
    baseURL: origin,
    trace: "retain-on-failure",
    // No real network: outside names do not resolve.
    launchOptions: { args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost"] },
  },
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
  // A private database and fake settings, so nothing here touches .dev.vars or real data. It starts
  // empty, as in CI: comments left by earlier runs push new ones off the first page.
  webServer: {
    command: [
      "rm -rf .wrangler/e2e",
      "npx wrangler d1 migrations apply DB --local --persist-to .wrangler/e2e",
      "npm run build",
      `npx wrangler dev --port ${PORT} --inspector-port 9330 --persist-to .wrangler/e2e --var ENVIRONMENT:dev --var SESSION_SECRET:e2e-secret-e2e-secret-e2e-secret --var GOOGLE_CLIENT_ID:e2e --var GOOGLE_CLIENT_SECRET:e2e --var ADMIN_EMAIL:`,
    ].join(" && "),
    url: `${origin}/health`,
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
