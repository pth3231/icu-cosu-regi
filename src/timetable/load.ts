import { type Catalog, validateCatalog } from "./catalog";

export type Loaded =
  { ok: true; catalog: Catalog } | { ok: false; reason: "unknown_term" | "catalog_unavailable" };

/** Reads and checks one term's catalog, a static file. `url` is any address of this site. */
export async function loadCatalog(assets: Fetcher, url: string, term: string): Promise<Loaded> {
  if (!assets) {
    throw new Error(
      "ASSETS binding is missing: restart the dev server and check the assets block in wrangler.jsonc",
    );
  }
  const file = await assets.fetch(new URL(`/catalog/${term}.json`, url));
  if (!file.ok) return { ok: false, reason: "unknown_term" };
  const checked = validateCatalog(await file.json().catch(() => null));
  if (checked.ok) return checked;
  console.error(`catalog ${term} cannot be used: ${checked.errors[0]}`);
  return { ok: false, reason: "catalog_unavailable" };
}
