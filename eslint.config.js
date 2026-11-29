import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/dist/**", "**/node_modules/**", "spike/**", "**/test-results/**", "**/playwright-report/**", "**/.vercel/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["tools/**/*.mjs", "services/**/*.mjs", "apps/**/*.mjs", "packages/**/*.mjs"],
    languageOptions: { globals: { console: "readonly", URL: "readonly", Buffer: "readonly", crypto: "readonly", process: "readonly", performance: "readonly", fetch: "readonly", document: "readonly" } },
  },
);
