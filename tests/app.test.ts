import { describe, expect, it } from "vitest";
import app from "../src/index";

describe("app", () => {
  it("answers the health check", async () => {
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("renders the home page with the shared layout", async () => {
    const res = await app.request("/");
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("<title>ICU Course Registration</title>");
    expect(html).toContain('<link rel="stylesheet" href="/app.css"');
  });

  it("returns 404 for unknown routes", async () => {
    const res = await app.request("/nope");
    expect(res.status).toBe(404);
  });
});
