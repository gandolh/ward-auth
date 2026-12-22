import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["api/**/*.test.ts", "ui/**/*.test.ts", "ui/**/*.test.tsx", "shared-library/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**", "shared-library/.scratch/**"],
    pool: "forks",
    execArgv: ["--no-experimental-webstorage"],
    // Argon2 and the page's renders pass the 5 s default on a busy machine.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
