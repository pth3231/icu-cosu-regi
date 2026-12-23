import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const dir = ".github/workflows";
const files = readdirSync(dir).filter((f) => f.endsWith(".yml"));
const source = (f: string) => readFileSync(`${dir}/${f}`, "utf8");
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

  it("opens pull requests into main unless the owner sets another branch", () => {
    expect(text).toMatch(/TARGET:\s*\$\{\{\s*vars\.CATALOG_TARGET_BRANCH \|\| 'main'\s*\}\}/);
  });

  it("auto-merges only a publish run into main, through the required checks", () => {
    expect(prScript).toMatch(/\[ "\$VERDICT" = "publish" \] && \[ "\$TARGET" = "main" \]/);
    expect(prScript).toMatch(/gh pr merge[^\n]*--auto --merge/);
    expect(prScript).not.toMatch(/--admin/);
  });

  it("does not leave the workflow token in git, and uses the repository token only to open the pull request", () => {
    expect(text).toMatch(/persist-credentials:\s*false/);
    const lines = text.split("\n").filter((l) => l.includes("CATALOG_BOT_TOKEN"));
    expect(lines).toHaveLength(1);
    expect(text.indexOf("CATALOG_BOT_TOKEN")).toBeGreaterThan(text.indexOf("Open pull request"));
    expect(text.indexOf("ICU_USER")).toBeLessThan(text.indexOf("Open pull request"));
  });

  it("opens the pull request without force, without touching main or develop directly", () => {
    expect(prScript).not.toMatch(/--force|push -f|--force-with-lease|set -x/);
    expect(prScript).not.toMatch(/push[^\n]*\b(main|develop)\b/);
    expect(prScript).toMatch(/gh pr create[^\n]*--base "\$TARGET"/);
    expect(prScript).toMatch(/git add public\/catalog\b/);
    expect(prScript).not.toMatch(/git add (-A|\.)/);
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

  it("opens a pull request that never merges itself", () => {
    expect(text).toMatch(/run: \.github\/scripts\/open-catalog-pr\.sh/);
    expect(text).toMatch(/^\s+VERDICT: review$/m);
    expect(text).not.toMatch(/merge|contents: write|pull-requests/);
  });

  it("keeps the two tokens apart, like the weekly update", () => {
    expect(text).toMatch(/persist-credentials:\s*false/);
    expect(text.match(/CATALOG_BOT_TOKEN/g)).toHaveLength(1);
    expect(text.indexOf("CATALOG_BOT_TOKEN")).toBeGreaterThan(text.indexOf("Open pull request"));
    expect(text.lastIndexOf("ICU_PASS")).toBeLessThan(text.indexOf("Open pull request"));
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
