import { describe, expect, it } from "vitest";
import type { Bindings } from "../src/env";
import app from "../src/index";

const env = { SESSION_SECRET: "test-secret-test-secret-test-secret" } as Bindings;

describe("page basics", () => {
  it("starts every page with a doctype so browsers avoid quirks mode", async () => {
    for (const path of ["/", "/privacy", "/nope"]) {
      expect((await app.request(path, {}, env)).status).toBeGreaterThan(0);
      const html = await (await app.request(path, {}, env)).text();
      expect(html.startsWith("<!DOCTYPE html>"), path).toBe(true);
      expect(html).toContain('name="description"');
    }
  });

  it("answers an unknown page with a styled 404", async () => {
    const res = await app.request("/nope", {}, env);
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("Page not found");
  });
});
