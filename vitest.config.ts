import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  // One test plans a full year of sample days, which is slow on small CI machines.
  test: { include: ["tests/**/*.test.ts"], testTimeout: 30_000 },
});
