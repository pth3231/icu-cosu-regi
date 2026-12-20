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
