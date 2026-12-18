import { defineConfig, type PlaywrightTestConfig } from "@playwright/test";

const origin = process.env["NAMKO_ORIGIN"];
if (origin !== undefined && origin !== "") {
  const parsed = new URL(origin);
  if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
    throw new Error(`Expected disposable loopback deployment in NAMKO_ORIGIN, got ${origin}`);
  }
}

const use: NonNullable<PlaywrightTestConfig["use"]> = {
  actionTimeout: 15_000,
  navigationTimeout: 15_000,
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
};
if (origin !== undefined && origin !== "") {
  use.baseURL = origin;
}

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: process.env["CI"] !== undefined && process.env["CI"] !== "",
  retries: 0,
  workers: 2,
  timeout: 45_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [["list"]],
  globalSetup: "./e2e/global-setup.ts",
  use,
});
