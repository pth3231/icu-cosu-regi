// The real app behind a counter, for registration-hour.ts. Never deployed.
import type { Bindings } from "../../src/env";
import app from "../../src/index";
import { countRows, type Use } from "./rows";

const use: Use = { requests: 0, read: 0, written: 0 };

// Stands in for Google's token answer: the made-up sign-in code holds the claims.
globalThis.fetch = async (_url, init) => {
  const claims = new URLSearchParams(String(init?.body)).get("code");
  return Response.json({ id_token: `e30.${claims}.sig` });
};

export default {
  fetch(request: Request, env: Bindings, ctx: ExecutionContext) {
    if (new URL(request.url).pathname === "/used") return Response.json(use);
    use.requests++;
    return app.fetch(request, { ...env, DB: countRows(env.DB, use) }, ctx);
  },
};
