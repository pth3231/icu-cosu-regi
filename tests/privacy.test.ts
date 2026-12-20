import { describe, expect, it } from "vitest";
import type { Bindings } from "../src/env";
import app from "../src/index";

const env = { SESSION_SECRET: "test-secret-test-secret-test-secret" } as Bindings;

describe("/privacy", () => {
  it("is public and says what is stored and what is not", async () => {
    const res = await app.request("/privacy", {}, env);
    expect(res.status).toBe(200);
    const html = await res.text();
    for (const word of [
      "Google",
      "Cloudflare",
      "email",
      "not store",
      "anonymous",
      "advertis",
      "delete",
    ]) {
      expect(html.toLowerCase()).toContain(word.toLowerCase());
    }
  });

  it("is linked from the home page", async () => {
    const html = await (await app.request("/", {}, env)).text();
    expect(html).toContain('href="/privacy"');
  });
});
