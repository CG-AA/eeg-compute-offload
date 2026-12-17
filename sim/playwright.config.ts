// playwright.config.ts
import { defineConfig } from "@playwright/test";

const PORT = Number(process.env.SIM_PORT ?? 4173);
const DEV = process.env.SIM_DEV === "1";

export default defineConfig({
  outputDir: "e2e/.results",
  timeout: 120_000,
  workers: 1,
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1440, height: 900 },
    launchOptions: { args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"] },
  },
  projects: [
    { name: "acceptance", testDir: "tests/acceptance/viewer", testMatch: "**/*.spec.ts" },
    { name: "e2e", testDir: "e2e", testMatch: "**/*.spec.ts" },
  ],
  webServer: {
    command: DEV ? `npx vite --port ${PORT} --strictPort` : `npm run build && npm run preview -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
