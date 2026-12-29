// Reports what the app costs, on a local copy with made-up accounts. Run it with `npm run measure`.
// The limits are in limits.test.ts, which runs the same measurement.
import { readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { measureActions, weigh } from "./helpers/usage";

const { actions, pages } = await measureActions();
console.log("\nWorker requests and D1 rows per action and per journey");
console.table(actions);

console.log("\nGzip bytes per page");
console.table(Object.fromEntries(Object.entries(pages).map(([path, html]) => [path, weigh(html)])));

console.log("\nCatalog files, bytes");
console.table(
  Object.fromEntries(
    readdirSync("public/catalog").map((file) => {
      const data = readFileSync(`public/catalog/${file}`);
      return [file, { raw: data.length, gzip: gzipSync(data).length }];
    }),
  ),
);
