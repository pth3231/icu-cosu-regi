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

  it("keeps to the type sizes and corner radii", () => {
    const css = read("src/client/styles.css");
    const values = (property: string) =>
      [...css.matchAll(new RegExp(`${property}: ([^;]+);`, "g"))].flatMap((m) =>
        String(m[1]).split(" "),
      );
    const scale = [
      "1.5rem",
      "1.125rem",
      "0.9375rem",
      "0.875rem",
      "0.8125rem",
      "0.75rem",
      "0.6875rem",
    ];
    // Inside the grid and on a tag a size may go down to 0.5625rem.
    const cell = (size: string) => parseFloat(size) >= 0.5625 && parseFloat(size) <= 0.625;
    expect(values("font-size").filter((v) => !scale.includes(v) && !cell(v))).toEqual([]);
    const radii = ["999px", "1.25rem", "1rem", "0.75rem", "0.6rem", "0.5rem", "6px", "0"];
    expect(values("radius").filter((v) => !radii.includes(v))).toEqual([]);
    const off = /\btext-base\b/;
    expect(sources.filter((file) => off.test(read(file)))).toEqual([]);
  });

  it("keeps spacing to steps of 0.25rem", () => {
    const css = read("src/client/styles.css");
    const spacing = css.match(/\b(?:padding|margin|gap|column-gap|row-gap)[a-z-]*: [^;]+;/g) ?? [];
    expect(spacing.length).toBeGreaterThan(50);
    const off = (rule: string) =>
      [...rule.matchAll(/([\d.]+)rem/g)].some(([, size]) => !Number.isInteger(Number(size) * 4));
    expect(spacing.filter(off)).toEqual([]);
    const half = /(?<![\w-])-?(?:p|m|gap|space)[a-z]?(?:-[xy])?-\d*\.5\b/g;
    expect(sources.flatMap((file) => read(file).match(half) ?? [])).toEqual([]);
  });

  const markup = sources.flatMap((file) => read(file).match(/<[a-z][a-z0-9]*\b[^<]*?>/g) ?? []);
  const tags = (test: RegExp) => markup.filter((tag) => test.test(tag));

  it("keeps the page title size to page titles", () => {
    const larger = tags(/text-(?:2xl|3xl|4xl|5xl)/);
    const title = /^<h1 class="text-2xl font-bold tracking-tight(?: wrap-anywhere)?">$/;
    // Only the headline a guest sees on the home page is larger.
    const other = larger.filter((tag) => !title.test(tag));
    expect(other).toEqual([expect.stringMatching(/^<h1 class="text-3xl .*md:text-5xl">$/)]);
    expect(larger.length).toBeGreaterThan(10);
    expect(tags(/text-lg(?! font-bold)/)).toEqual([]);
  });

  it("gives buttons and chips one size each", () => {
    expect(tags(/"btn [^"]*\btext-/)).toEqual([]);
    const css = read("src/client/styles.css");
    const sizes = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)].flatMap(([, selector, body]) => {
      const size = /font-size: ([^;]+);/.exec(body ?? "")?.[1];
      const last = String(selector).split("*/").at(-1)?.trim() ?? "";
      if (!size) return [];
      if (/\.btn$|#tt-save-now|\.tt-switch button$/.test(last)) return [`button ${size}`];
      return /#tt-plans > button$|\.tt-chips button$/.test(last) ? [`chip ${size}`] : [];
    });
    expect([...new Set(sizes)].sort()).toEqual(["button 0.8125rem", "chip 0.75rem"]);
  });

  it("builds every card, message and checkbox from the shared parts", () => {
    expect(tags(/rounded-\[1\.25rem\]/)).toEqual([]);
    const css = read("src/client/styles.css");
    // A course card is packed on a phone and roomy from a tablet up.
    expect(css).toMatch(/\.tt-card \{[^}]*padding: 0\.75rem;/);
    expect(css).toMatch(/@media \(min-width: 768px\) \{\s*\.tt-card \{\s*padding: 1\.25rem;/);
    const errors = tags(/role="alert"/);
    expect(errors.length).toBeGreaterThan(2);
    expect(errors.filter((tag) => !tag.includes('"tt-error"'))).toEqual([]);
    const strips = tags(/role="status"/).filter((tag) => !/tt-/.test(tag));
    expect(strips.length).toBeGreaterThan(1);
    expect(strips.filter((tag) => !tag.includes("rounded-2xl bg-sunken px-4 py-3"))).toEqual([]);
    const boxes = tags(/type="checkbox"/);
    expect(boxes.length).toBeGreaterThan(1);
    expect(boxes.filter((tag) => !tag.includes("accent-ink"))).toEqual([]);
  });

  it("gives each dialog one main action", () => {
    const dialogs = read("src/views/timetable.tsx").match(/<dialog[\s\S]*?<\/dialog>/g) ?? [];
    expect(dialogs.length).toBeGreaterThan(5);
    expect(dialogs.map((html) => html.match(/btn-primary/g)?.length)).toEqual(dialogs.map(() => 1));
  });
});
