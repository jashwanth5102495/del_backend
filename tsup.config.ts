import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/server.ts"],
  format: ["cjs"],
  outDir: "dist",
  clean: true,
  sourcemap: true,
  // Bundle the vendored shared contracts; they are TypeScript source, not built packages.
  noExternal: ["@flp/shared-types", "@flp/shared-constants", "@flp/shared-validation"],
});
