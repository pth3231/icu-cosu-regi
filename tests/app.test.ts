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

  it.each([
    ["PUT", "/api/plans/2026A/1"],
    ["POST", "/records/2020S"],
    ["POST", "/professor/request"],
    ["POST", "/admin/times"],
    ["POST", "/admin/times/reset"],
    ["POST", "/admin/requests/1/approve"],
    ["POST", "/admin/professors/1/name"],
    ["POST", "/admin/posts/1/hide"],
    ["POST", "/auth/logout"],
    ["POST", "/nope"],
  ])("refuses a body over 64 KB without reading it whole: %s %s", async (method, path) => {
    let read = 0;
    const body = new ReadableStream({
      pull(stream) {
        read++;
        if (read > 1000) stream.close();
        else stream.enqueue(new Uint8Array(1024));
      },
    });
    const headers = { origin: "http://localhost", "content-type": "application/json" };
    const init = { method, headers, body, duplex: "half" } as RequestInit;
    const res = await app.request(path, init, env);
    expect(res.status).toBe(413);
    expect(read).toBeLessThan(100);
    if (path.startsWith("/api/")) expect(await res.json()).toEqual({ error: "too_large" });
  });

  it("returns 404 for unknown routes", async () => {
    const res = await app.request("/nope", {}, env);
    expect(res.status).toBe(404);
  });
});
