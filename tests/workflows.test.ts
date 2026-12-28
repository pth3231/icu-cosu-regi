import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const dir = ".github/workflows";
const files = readdirSync(dir).filter((f) => f.endsWith(".yml"));
const source = (f: string) => readFileSync(`${dir}/${f}`, "utf8");
/** The text of each job in a workflow, by job name. */
const jobsOf = (text: string) =>
  new Map(
    text
      .slice(text.indexOf("\njobs:\n") + 7)
      .split(/^ {2}(?=[\w-]+:$)/m)
      .slice(1)
      .map((job) => [job.slice(0, job.indexOf(":")), job]),
  );
const usesLogin = files.filter((f) => /secrets\.ICU_(USER|PASS)/.test(source(f)));

describe("workflows that hold the ICU login", () => {
  it("exist (the login check at least)", () => {
    expect(usesLogin).toContain("login-check.yml");
  });

  describe.each(usesLogin)("%s", (f) => {
    const text = source(f);
    const triggers = text.slice(text.indexOf("\non:"), text.indexOf("\njobs:"));

    it("runs only on a schedule or by hand", () => {
      expect(triggers).not.toMatch(/pull_request|push|issue|workflow_run|release/);
      expect(triggers).toMatch(/workflow_dispatch|schedule/);
    });

    it("keeps the login in the catalog environment", () => {
      expect(text).toMatch(/environment:\s*catalog/);
    });

    it("installs and runs no packages, and restores no package cache", () => {
      expect(text).not.toMatch(/\bnpm (ci|install|i|exec)\b|\bnpx\b|cache:/);
    });

    it("has read-only permissions by default", () => {
      expect(text).toMatch(/permissions:\s*\n\s+contents:\s*read/);
    });

    it("never echoes or traces", () => {
      expect(text).not.toMatch(/echo[^\n]*(secrets|ICU_)/i);
      expect(text).not.toMatch(/set -x|xtrace|--debug|ACTIONS_STEP_DEBUG/);
    });

    it("only passes the login to a step as environment variables", () => {
      const lines = text.split("\n").filter((l) => l.includes("secrets.ICU_"));
      expect(lines.length).toBeGreaterThan(0);
      for (const l of lines)
        expect(l).toMatch(/^\s+ICU_(USER|PASS): \$\{\{ secrets\.ICU_(USER|PASS) \}\}\s*$/);
    });
  });
});

describe("the scripts that get the ICU login", () => {
  let dir = "";
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "catalog-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const jobs = ["catalog:update", "catalog:login-check", "catalog:majors"];
  it.each(jobs)("%s runs without any package", (name) => {
    // A copy outside the repository, so no node_modules folder can be found.
    for (const p of ["package.json", "scripts", "src"])
      cpSync(p, join(dir, p), { recursive: true });
    // With no login it stops before it contacts anything, but only after every import has loaded.
    const command = JSON.parse(readFileSync("package.json", "utf8")).scripts[name];
    const env = { PATH: dirname(process.execPath) };
    const r = spawnSync("/bin/sh", ["-c", command], { cwd: dir, env, encoding: "utf8" });
    expect(r.stderr).toBe("ICU_USER and ICU_PASS must be set\n");
  });
});

describe("the script that opens the catalog pull request", () => {
  const script = resolve(".github/scripts/open-catalog-pr.sh");
  let dir = "";
  const put = (path: string, content: string) => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), content, { mode: 0o755 });
  };
  const run = (env: Record<string, string> = {}) =>
    spawnSync(script, {
      cwd: dir,
      encoding: "utf8",
      env: {
        PATH: `${join(dir, "stub")}:${process.env.PATH}`,
        GH_TOKEN: "fake-token",
        TARGET: "main",
        ISSUE: "89",
        VERDICT: "publish",
        REPO: "o/r",
        ...env,
      },
    });
  const calls = () =>
    existsSync(join(dir, "calls")) ? readFileSync(join(dir, "calls"), "utf8") : "";

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "catalog-"));
    for (const tool of ["git", "gh"])
      put(`stub/${tool}`, `#!/bin/sh\necho "${tool} $*" >> calls\n`);
    put("public/catalog/2026A.json", "old");
    put("package.json", "old");
    put(".build/update/.build/catalog-report.md", "the report\n");
    put(".build/update/public/catalog/2026A.json", "new");
    put(".build/update/public/catalog/index.json", "new index");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("takes the catalog files and the report, and nothing else", () => {
    put(".build/update/package.json", "new");
    expect(run().status).toBe(0);
    expect(readFileSync(join(dir, "public/catalog/2026A.json"), "utf8")).toBe("new");
    expect(readFileSync(join(dir, "public/catalog/index.json"), "utf8")).toBe("new index");
    expect(readFileSync(join(dir, "package.json"), "utf8")).toBe("old");
    expect(readFileSync(join(dir, ".build/pr-body.md"), "utf8")).toBe("the report\n\nRefs #89\n");
    expect(calls()).toMatch(/gh pr merge .*--auto --merge/);
  });

  it("takes the major list too, and leaves the pull request of a review run open", () => {
    put(".build/update/public/catalog/majors.json", "new majors");
    expect(run({ VERDICT: "review" }).status).toBe(0);
    expect(readFileSync(join(dir, "public/catalog/majors.json"), "utf8")).toBe("new majors");
    expect(calls()).toMatch(/gh pr create/);
    expect(calls()).not.toMatch(/gh pr merge/);
  });

  it.each(["other.json", "majors.json.js", "2026X.json", "2026A.json.js", "a 2026A.json"])(
    "stops before it touches git when the update holds %s",
    (name) => {
      put(`.build/update/public/catalog/${name}`, "x");
      expect(run().status).not.toBe(0);
      expect(calls()).toBe("");
    },
  );

  it("stops when the update holds no catalog files", () => {
    rmSync(join(dir, ".build/update/public"), { recursive: true });
    expect(run().status).not.toBe(0);
    expect(calls()).toBe("");
  });
});

describe("the catalog update workflow", () => {
  const text = source("catalog-update.yml");
  const prScript = readFileSync(".github/scripts/open-catalog-pr.sh", "utf8");

  it("is a dry run by default when started by hand", () => {
    expect(text).toMatch(/dry_run:[\s\S]*?default:\s*true/);
  });

  it("runs on a schedule only once the owner switches it on", () => {
    expect(text).toMatch(/cron:\s*"30 20 \* \* 1"/);
    expect(text).toMatch(
      /if:\s*github\.event_name == 'workflow_dispatch' \|\| vars\.CATALOG_ENABLED == 'true'/,
    );
  });

  it("never runs two updates at once", () => {
    expect(text).toMatch(
      /concurrency:\s*\n\s+group:\s*catalog-update\s*\n\s+cancel-in-progress:\s*false/,
    );
  });

  // The catalog is read from main, so a pull request into another branch would undo that branch's data.
  it("opens pull requests into main", () => {
    expect(text).toMatch(/TARGET: main\n/);
  });

  it("auto-merges only a publish run into main, through the required checks", () => {
    expect(prScript).toMatch(/\[ "\$VERDICT" = "publish" \] && \[ "\$TARGET" = "main" \]/);
    expect(prScript).toMatch(/gh pr merge[^\n]*--auto --merge/);
    expect(prScript).not.toMatch(/--admin/);
  });

  it("opens the pull request without force, without touching main or develop directly", () => {
    expect(prScript).not.toMatch(/--force|push -f|--force-with-lease|set -x/);
    expect(prScript).not.toMatch(/push[^\n]*\b(main|develop)\b/);
    expect(prScript).toMatch(/gh pr create[^\n]*--base "\$TARGET"/);
    expect(prScript).toMatch(/git add public\/catalog\b/);
    expect(prScript).not.toMatch(/git add (-A|\.)/);
  });
});

describe.each(["catalog-update.yml", "catalog-majors.yml"])("the two jobs of %s", (f) => {
  const text = source(f);
  const jobs = jobsOf(text);

  it("does not leave the workflow token in git, and uses the repository token only to open the pull request", () => {
    expect(text).toMatch(/persist-credentials:\s*false/);
    const lines = text.split("\n").filter((l) => l.includes("CATALOG_BOT_TOKEN"));
    expect(lines).toHaveLength(1);
    expect(text.indexOf("CATALOG_BOT_TOKEN")).toBeGreaterThan(text.indexOf("Open pull request"));
  });

  it("reads the pages in one job and publishes in a fresh one that never sees the login", () => {
    expect([...jobs.keys()]).toEqual(["scrape", "publish"]);
    const scrape = jobs.get("scrape") ?? "";
    const publish = jobs.get("publish") ?? "";
    expect(scrape).toMatch(/secrets\.ICU_USER/);
    expect(scrape).not.toMatch(/CATALOG_BOT_TOKEN|open-catalog-pr/);
    expect(publish).toMatch(/secrets\.CATALOG_BOT_TOKEN/);
    expect(publish).not.toMatch(/ICU_|npm|node/);
    expect(publish).toMatch(/needs: scrape\n\s+if: needs\.scrape\.outputs\.changed == 'true'/);
    for (const job of jobs.values()) {
      expect(job).toMatch(/environment: catalog/);
      expect(job).toMatch(/persist-credentials: false/);
    }
  });

  it("hands over only the catalog files and the report", () => {
    expect(jobs.get("scrape")).toMatch(
      /path: \|\n\s+public\/catalog\/\*\.json\n\s+\.build\/catalog-report\.md\n/,
    );
    expect(jobs.get("publish")).toMatch(/path: \.build\/update\n/);
  });
});

describe("the major import workflow", () => {
  const text = source("catalog-majors.yml");

  it("starts by hand only, as a dry run by default", () => {
    const triggers = text.slice(text.indexOf("\non:"), text.indexOf("\npermissions:"));
    expect(triggers.match(/^ {2}\w+:/gm)).toEqual(["  workflow_dispatch:"]);
    expect(triggers).toMatch(/dry_run:[\s\S]*?default:\s*true/);
    expect(text).toMatch(/DRY_RUN:\s*\$\{\{ inputs\.dry_run \}\}/);
  });

  it("never runs beside the weekly update, and stops after 30 minutes", () => {
    expect(text).toMatch(
      /concurrency:\s*\n\s+group:\s*catalog-update\s*\n\s+cancel-in-progress:\s*false/,
    );
    expect(text).toMatch(/timeout-minutes:\s*30\n/);
  });

  // The catalog is read from main, so a pull request into another branch would undo that branch's data.
  it("opens its pull request into main", () => {
    expect(text).toMatch(/TARGET: main\n/);
  });

  it("opens a pull request that never merges itself", () => {
    expect(text).toMatch(/run: \.github\/scripts\/open-catalog-pr\.sh/);
    expect(text).toMatch(/^\s+VERDICT: review$/m);
    expect(text).not.toMatch(/merge|contents: write|pull-requests/);
  });
});

describe("CI", () => {
  // CI does not run again on develop, so these rules are what guarantees merged code was tested.
  it("tests every pull request before it can merge and does not repeat it on develop", () => {
    const text = source("ci.yml");
    const triggers = text.slice(text.indexOf("\non:"), text.indexOf("\njobs:"));
    expect(triggers).toMatch(/^ {2}pull_request:$/m);
    expect(triggers).toMatch(/^ {4}branches: \[main\]$/m);
    for (const step of ["lint", "typecheck", "build", "test:e2e"])
      expect(text).toContain(`- run: npm run ${step}\n`);
    expect(text).toContain("- run: npm test\n");

    const rules = JSON.parse(readFileSync(".github/rulesets/require-checks.json", "utf8"));
    expect(rules.enforcement).toBe("active");
    expect(rules.bypass_actors).toEqual([]);
    expect(rules.conditions.ref_name.include).toEqual(["refs/heads/main", "refs/heads/develop"]);
    const { parameters } = rules.rules[0];
    expect(parameters.strict_required_status_checks_policy).toBe(true);
    expect(parameters.required_status_checks.map((c: { context: string }) => c.context)).toContain(
      "check",
    );
  });
});
