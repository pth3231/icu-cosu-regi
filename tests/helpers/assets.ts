import { existsSync, readFileSync } from "node:fs";

/** A stand-in for the static assets binding. Serves `/catalog/<term>.json` from a folder, 404 otherwise. */
export const fixtureAssets = (dir: string): Fetcher =>
  ({
    fetch: async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
      const m = /^\/catalog\/(\d{4}[SAW])\.json$/.exec(url.pathname);
      const file = m && `${dir}/${m[1]}.json`;
      return file && existsSync(file)
        ? new Response(readFileSync(file), { headers: { "content-type": "application/json" } })
        : new Response("not found", { status: 404 });
    },
  }) as unknown as Fetcher;

export const noAssets = fixtureAssets("tests/fixtures/none");
