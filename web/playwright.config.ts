import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "music/tests/browser",
  outputDir: "../node_modules/.cache/browser-results",
  timeout: 30_000,
  forbidOnly: process.env["CI"] !== undefined,
  retries: 0,
  reporter: "list",
  projects: [
    { name: "chromium", use: { browserName: "chromium", launchOptions: { args: ["--mute-audio"] } } },
    { name: "firefox", use: { browserName: "firefox", launchOptions: { firefoxUserPrefs: { "media.volume_scale": "0.0" } } } },
  ],
});
