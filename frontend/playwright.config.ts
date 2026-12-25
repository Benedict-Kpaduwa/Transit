import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;
const launchOptions = {
  // Software WebGL, so the map draws on machines without a GPU.
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
  executablePath: process.env.CHROMIUM_PATH || undefined,
};

/** Runs against the production build, with the API and map tiles faked. */
export default defineConfig({
  testDir: "e2e",
  outputDir: "node_modules/.tmp/playwright",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    serviceWorkers: "block",
    trace: "retain-on-failure",
    timezoneId: "America/Edmonton",
    locale: "en-CA",
  },
  projects: [
    { name: "logic", testMatch: /logic\.spec\.ts/ },
    {
      name: "desktop",
      testIgnore: /(logic|mobile)\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, launchOptions },
    },
    {
      name: "mobile",
      testMatch: /(mobile|accessibility)\.spec\.ts/,
      use: { ...devices["Pixel 7"], launchOptions },
    },
  ],
  webServer: {
    command: `pnpm exec vite build && pnpm exec vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    env: { VITE_API_BASE_URL: "/api", VITE_MAPBOX_ACCESS_TOKEN: "pk.test" },
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
