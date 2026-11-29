// Bundles the registry and the workspace packages it uses into one plain
// JavaScript file, so the hosting platform has nothing to compile or resolve.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const result = await build({
  entryPoints: [here("../src/vercel.ts")],
  outfile: here("../dist/registry.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  // Optional native bindings that node-postgres looks for and does not need.
  external: ["pg-native"],
  // Some dependencies still use require(); give the bundle one.
  banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
  metafile: true,
  logLevel: "warning",
});
const bytes = Object.values(result.metafile.outputs)[0].bytes;
console.log(`dist/registry.mjs ${(bytes / 1024).toFixed(0)} KB`);
