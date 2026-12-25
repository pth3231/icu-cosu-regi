import { describe, expect, it } from "vitest";
import type { Bindings } from "../src/env";
import app from "../src/index";

const env = { SESSION_SECRET: "test-secret-test-secret-test-secret" } as Bindings;

describe("app", () => {
  it("answers the health check", async () => {
    const res = await app.request("/health", {}, env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("renders the home page with the shared layout", async () => {
    const res = await app.request("/", {}, env);
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("<title>ICU Course Registration</title>");
    expect(html).toMatch(/<link rel="stylesheet" href="\/assets\/app-[A-Z0-9]{8}\.css"/);
  });

  it("returns 404 for unknown routes", async () => {
    const res = await app.request("/nope", {}, env);
    expect(res.status).toBe(404);
  });
});
