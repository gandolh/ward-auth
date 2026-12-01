import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  workers: 2,
  reporter: "line",
  use: {
    locale: "en-GB",
    timezoneId: "UTC",
    baseURL: "http://localhost:5198",
  },
  webServer: {
    command: "npx vite --port 5198 --strictPort --host localhost",
    url: "http://localhost:5198/login",
    reuseExistingServer: false,
  },
});
