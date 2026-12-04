import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/walk-browser',
  testMatch: 'gps-accuracy.spec.mjs',
  outputDir: './test-results/gps-accuracy',
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:4387', launchOptions: { args: ['--no-sandbox'] } },
  webServer: {
    command: 'PORT=4387 node scripts/email-browser-server.mjs',
    url: 'http://127.0.0.1:4387/tests/walk-browser/gps-accuracy-fixture.html',
    reuseExistingServer: false,
    timeout: 30000,
  },
});
