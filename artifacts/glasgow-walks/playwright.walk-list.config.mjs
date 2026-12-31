import { defineConfig } from '@playwright/test';
import { chromiumLaunchOptions } from './playwright.base.mjs';

export default defineConfig({
  testDir: './tests/walk-browser',
  testMatch: '**/admin-walks.spec.mjs',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30000,
  expect: { timeout: 5000 },
  outputDir: './test-results/walk-list-browser',
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4180',
    viewport: { width: 1280, height: 900 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    launchOptions: chromiumLaunchOptions,
  },
  webServer: {
    command: 'node scripts/walk-list-browser-server.mjs',
    url: 'http://127.0.0.1:4180/tests/walk-browser/admin-walks.html',
    reuseExistingServer: false,
    timeout: 30000,
  },
});