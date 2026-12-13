// End-to-end smoke tests (#123): the real server with a fake model, on desktop and phone viewports.
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/server.ts",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: { trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    // iPhone 13 size, touch and user agent, run in Chromium so CI installs one browser.
    { name: "iphone", use: { ...devices["iPhone 13"], browserName: "chromium" } },
  ],
});
