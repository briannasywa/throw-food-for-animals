// End-to-end smoke tests (npm run test:e2e). They drive the Vite dev server, because window.__zt (world, state)
// only exists in dev builds. Locally the installed Chrome is used; CI uses Playwright's bundled Chromium.
// WebGL runs on SwiftShader (software) in headless browsers, so scene load and throws are slow: timeouts are generous.
import { defineConfig, devices } from '@playwright/test';

const CI = Boolean(process.env.CI);
const PORT = 5197;
// Second dev server for online mode: game server (api/game.js) with an in-memory store & test accounts
const SERVER_PORT = 5198;
const chrome = {
  ...devices['Desktop Chrome'],
  channel: CI ? undefined : 'chrome',
  launchOptions: {
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  },
};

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
    // Local mode (no Supabase): progress in localStorage
    { name: 'chromium', testIgnore: ['**/server.spec.mjs', '**/battle.spec.mjs', '**/rooms.spec.mjs'], use: chrome },
    // Online mode: every action goes to the game server
    { name: 'server', testMatch: ['**/server.spec.mjs', '**/battle.spec.mjs', '**/rooms.spec.mjs'], use: { ...chrome, baseURL: `http://localhost:${SERVER_PORT}` } },
  ],
  webServer: [
    {
      command: `npx vite --port ${PORT} --strictPort`,
      url: `http://localhost:${PORT}`,
      reuseExistingServer: !CI,
      timeout: 120_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      command: `npx vite --port ${SERVER_PORT} --strictPort`,
      url: `http://localhost:${SERVER_PORT}`,
      // GAME_TEST_SLOW_ROOMS: friend battle clocks (30 s per turn, 45 s away) are stretched to 10 minutes, so slow
      // machines (software WebGL, two browsers per test) cannot run into them. The real limits have unit tests.
      env: { VITE_GAME_TEST_AUTH: '1', GAME_TEST_SLOW_ROOMS: '1' },
      reuseExistingServer: !CI,
      timeout: 120_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
  ],
});
