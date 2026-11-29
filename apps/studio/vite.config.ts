import { defineConfig } from "vite";

export default defineConfig({
  server: { port: 5174, strictPort: true },
  // Vue's feature flags, set so the build carries no template compiler and no development tools.
  define: { __VUE_OPTIONS_API__: "false", __VUE_PROD_DEVTOOLS__: "false", __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false" },
});
