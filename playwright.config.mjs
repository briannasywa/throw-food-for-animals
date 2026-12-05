// End-to-end smoke tests (npm run test:e2e). They drive the Vite dev server, because window.__zt (world, state)
// only exists in dev builds. Locally the installed Chrome is used; CI uses Playwright's bundled Chromium.
// WebGL runs on SwiftShader (software) in headless browsers, so scene load and throws are slow: timeouts are generous.
import { defineConfig, devices } from '@playwright/test';

const CI = Boolean(process.env.CI);
const PORT = 5197;

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.spec.mjs',
  // Loads the game once so Vite finishes optimizing dependencies before the tests run (see the file)
  globalSetup: './tests/e2e/global-setup.mjs',
  // test-results/ is in Vite's default watch ignore list, so traces/screenshots never trigger a dev-server reload
  outputDir: './tests/e2e/test-results',
  timeout: 180_000,
  expect: { timeout: 30_000 },
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  // SwiftShader is CPU-bound: keep parallel WebGL pages low
  workers: CI ? 2 : 3,
  reporter: CI
    ? [['list'], ['github'], ['html', { outputFolder: './tests/e2e/playwright-report', open: 'never' }]]
    : [['list'], ['html', { outputFolder: './tests/e2e/playwright-report', open: 'never' }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 20_000,
    navigationTimeout: 90_000,
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        channel: CI ? undefined : 'chrome',
        launchOptions: {
          args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
        },
      },
    },
  ],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !CI,
    timeout: 120_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
