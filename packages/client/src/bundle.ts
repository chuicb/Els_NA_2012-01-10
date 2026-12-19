/**
 * The client bundle entry point.
 *
 *   bun run packages/client/src/bundle.ts
 *
 * Bundles the client into `packages/client/public/client.js` so the server
 * can serve it as a static file.  The name is fixed because `index.html`
 * refers to `/client.js`.
 */
import { build } from "bun";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const outdir = join(root, "public");

await build({
  entrypoints: [join(root, "src", "main.ts")],
  outdir,
  naming: "client.js",
  target: "browser",
  minify: false,
  sourcemap: "none",
});

console.log(`[client] bundled into ${outdir}`);
