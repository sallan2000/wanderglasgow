import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The spec owns an ephemeral-port HTTP server; each invocation owns its output.
export default defineConfig({
  testDir: './tests/attraction-image',
  testMatch: 'csp.spec.mjs',
  workers: 1,
  retries: 0,
  reporter: 'list',
  outputDir: join(tmpdir(), `glasgow-csp-playwright-${process.pid}`),
  use: { launchOptions: { args: ['--no-sandbox'] } },
});
