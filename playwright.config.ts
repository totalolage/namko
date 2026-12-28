import process from "node:process";
import { defineConfig, type PlaywrightTestConfig } from "@playwright/test";
import { assertLoopbackOrigin } from "./e2e/origin";

const rawOrigin = process.env["NAMKO_ORIGIN"];
const origin =
  rawOrigin !== undefined && rawOrigin !== "" ? assertLoopbackOrigin(rawOrigin) : undefined;

const use: NonNullable<PlaywrightTestConfig["use"]> = {
  actionTimeout: 15_000,
  navigationTimeout: 15_000,
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
};
if (origin !== undefined) {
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
