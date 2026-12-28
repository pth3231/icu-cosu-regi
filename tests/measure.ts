// Reports what the app costs, on a local copy with made-up accounts. Run it with `npm run measure`.
// The limits are in limits.test.ts, which runs the same measurement.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { buildInto, measureActions, weigh } from "./helpers/usage";

const { actions, pages } = await measureActions();
console.log("\nWorker requests and D1 rows per action and per journey");
console.table(actions);

const dir = mkdtempSync(join(tmpdir(), "measure-"));
try {
  buildInto(dir);
  console.log("\nGzip bytes per page");
  console.table(
    Object.fromEntries(Object.entries(pages).map(([path, html]) => [path, weigh(html, dir)])),
  );
} finally {
  rmSync(dir, { recursive: true });
}

console.log("\nCatalog files, bytes");
console.table(
  Object.fromEntries(
    readdirSync("public/catalog").map((file) => {
      const data = readFileSync(`public/catalog/${file}`);
      return [file, { raw: data.length, gzip: gzipSync(data).length }];
    }),
  ),
);
