import path from "node:path";
import { defineConfig } from "vitest/config";

// Only used by `npm run snapshot`: reuses the app's module aliases to run scripts/make-snapshot.script.ts.
export default defineConfig({
  root: path.resolve(__dirname, ".."),
  test: { environment: "node", include: ["scripts/make-snapshot.script.ts"], testTimeout: 600_000 },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "../src"),
      "server-only": path.resolve(__dirname, "../src/test/server-only-stub.ts"),
    },
  },
});
