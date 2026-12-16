import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Integration tests: real route handlers against a real MongoDB TEST database.
//   MONGODB_URI_TEST="mongodb+srv://.../swalab_test?..." npm run test:integration
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["tests/integration/**/*.test.ts"],
    setupFiles: ["./tests/integration/setup.ts"],
    fileParallelism: false, // one database: files run one after another
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
