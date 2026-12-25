import { defineConfig } from "@playwright/test";
import { availableParallelism } from "node:os";

const interactive = process.env.BSB_E2E_HEADED === "1" || Boolean(process.env.PWDEBUG);
const localWorkers = Math.max(1, Math.min(8, Math.floor(availableParallelism() / 2)));

export default defineConfig({
    testDir: "./e2e",
    timeout: 60_000,
    expect: {
        timeout: 10_000,
    },
    fullyParallel: false,
    forbidOnly: Boolean(process.env.CI),
    workers: interactive ? 1 : process.env.CI ? 3 : localWorkers,
    reporter: [["list"]],
    use: {
        screenshot: "only-on-failure",
        trace: "retain-on-failure",
        video: process.env.CI ? "retain-on-failure" : "off",
    },
});
