import { defineConfig, devices } from "@playwright/test";

// End-to-end seam: drives the running app (with mock drones) for the Cesium-rendering and
// interaction behavior that cannot be unit-tested. Run with `npm run e2e`.
// Requires browsers: `npx playwright install chromium`.
export default defineConfig({
  testDir: "./e2e",
  use: { baseURL: "http://localhost:3000", ...devices["Desktop Chrome"] },
  webServer: {
    command: "npm run dev",
    url: "http://localhost:3000",
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
