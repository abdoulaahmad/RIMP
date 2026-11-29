// Bundles the server into one file that needs only Node (and FFmpeg at run time).
import { chmodSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const out = fileURLToPath(new URL("../dist/rimp-mcp.mjs", import.meta.url));
await build({
  entryPoints: [fileURLToPath(new URL("../src/main.ts", import.meta.url))],
  outfile: out,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  // Some dependencies still call require(); an ES module has none unless given one.
  banner: { js: 'import { createRequire as __rimpRequire } from "node:module"; const require = __rimpRequire(import.meta.url);' },
  logLevel: "warning",
});
chmodSync(out, 0o755);
console.log(out);
