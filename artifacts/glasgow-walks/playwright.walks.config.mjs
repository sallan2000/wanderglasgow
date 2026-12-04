import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

export default defineConfig({
  testDir: './tests/walk-browser',
  testMatch: '**/*.spec.mjs',
  // GPS fixtures use the separate email-backed server and run in test:gps:browser.
  testIgnore: ['**/admin-walks.spec.mjs', '**/gps-accuracy.spec.mjs'],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30000,
  expect: { timeout: 5000 },
  outputDir: './test-results/walk-browser',
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4179',
    viewport: { width: 1280, height: 900 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    launchOptions: {
      executablePath: process.env.WALK_TEST_CHROMIUM
        || (existsSync('/repl/tools/bin/chromium') ? '/repl/tools/bin/chromium' : undefined),
      args: ['--no-sandbox'],
    },
  },
  webServer: {
    command: 'node scripts/walk-browser-server.mjs',
    url: 'http://127.0.0.1:4179/tests/walk-browser/index.html',
    reuseExistingServer: false,
    timeout: 30000,
  },
});