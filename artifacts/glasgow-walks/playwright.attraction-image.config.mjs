import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: './tests/attraction-image', testMatch: '**/*.spec.mjs', workers: 1, retries: 0, timeout: 30000, reporter: 'list',
  outputDir: process.env.TMPDIR + '/attraction-image-ui-results',
  use: { baseURL: 'http://127.0.0.1:4196', launchOptions: { args: ['--no-sandbox'] } },
  webServer: { command: 'node scripts/attraction-image-browser-server.mjs', url: 'http://127.0.0.1:4196/tests/attraction-image/index.html', reuseExistingServer: false, timeout: 30000 } });
