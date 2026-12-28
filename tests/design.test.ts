// The design rules in DESIGN.md that code can check.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Bindings } from "../src/env";
import app from "../src/index";
import * as icons from "../src/views/icons";

const env = { SESSION_SECRET: "test-secret-test-secret-test-secret" } as Bindings;
const read = (file: string) => readFileSync(file, "utf8");
const sources = readdirSync("src", { recursive: true, encoding: "utf8" })
  .filter((file) => /\.tsx?$/.test(file))
  .map((file) => `src/${file}`);

describe("one icon set", () => {
  const set = Object.entries(icons).filter(([name]) => name.endsWith("Icon"));

  it.each(set)("%s has the shared grid, line and solid block", (_, Icon) => {
    const svg = String((Icon as () => unknown)());
    expect(svg).toContain('viewBox="0 0 24 24"');
    expect(svg.match(/stroke-width="[^"]*"/g)).toEqual(['stroke-width="2"']);
    expect(svg).toContain('aria-hidden="true"');
    expect(svg).toContain('fill="currentColor"');
  });

  it("draws every icon in one file", () => {
    expect(sources.filter((file) => read(file).includes("<svg"))).toEqual(["src/views/icons.tsx"]);
  });

  it("uses the logo as the tab icon, in the page itself", async () => {
    const html = await (await app.request("/", {}, env)).text();
    const icon = /<link rel="icon" href="data:image\/svg\+xml,([^"]+)"/.exec(html)?.[1] ?? "";
    const logo = /<a href="\/"[^>]*><svg[^>]*>(.*?)<\/svg>/s.exec(html)?.[1];
    expect(logo).toContain("<rect");
    expect(decodeURIComponent(icon)).toBe(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${logo}</svg>`,
    );
  });
});

describe("design rules", () => {
  it("lists every colour of the styles and the logo", () => {
    const rules = read("DESIGN.md").toLowerCase();
    const used = `${read("src/client/styles.css")}${read("src/views/icons.tsx")}`;
    const colours = new Set(used.toLowerCase().match(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/g));
    expect([...colours].filter((colour) => !rules.includes(colour))).toEqual([]);
  });

  it("styles every section heading the same way", () => {
    const headings = sources.flatMap((file) => read(file).match(/<h2\b[^>]*>/g) ?? []);
    expect(headings.length).toBeGreaterThan(10);
    expect(headings.filter((tag) => !tag.includes("text-lg font-bold"))).toEqual([]);
  });
});
